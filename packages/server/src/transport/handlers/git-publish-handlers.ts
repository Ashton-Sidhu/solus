import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { checkoutStatus } from '@solus/contracts/git-types'
import { computeGitState } from '../../git/git-helpers'
import { cachedExistingPR } from '../../git/worktree-manager'
import { z } from 'zod'
import { projectScopeOf, type GitInitRepositoryResult, type GithubPublishRepositoryResult, type GitRepositoryStatus } from '@solus/contracts/types'
import type { SolusServer } from '../server'
import type { SessionFolders } from '../../execution/sessions/session-folders'
import { createLogger } from '../../logger'
import { computeGitRepositoryStatus, initRepository } from '../../git/git-init'
import { publishRepositoryToGithub } from '../../git/github-publish'
import { clientFor } from '../../providers/github/octokit'
import { githubCredentials } from '../../providers/github/credentials'

const log = createLogger('main', 'git-publish-handlers')

const githubPublishRequestSchema = z.object({
  owner: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  private: z.boolean(),
  remoteName: z.string().trim().min(1).optional(),
  protocol: z.enum(['https', 'ssh']),
}).strict()

export function registerGitPublishHandlers(server: SolusServer, deps: { sessionFolders: Pick<SessionFolders, 'folderChanged'> }): void {
  server.register('gitRepositoryStatus', async (args, handlerCtx): Promise<GitRepositoryStatus> => {
    const [cwd, options] = args
    assertPathInScope('gitRepositoryStatus', handlerCtx.principal, cwd)
    if (!options?.checkout) return computeGitRepositoryStatus(cwd)
    const includeDetails = options.checkout === 'full'
    for (let attempt = 0; attempt < 2; attempt++) {
      const [repo, state] = await Promise.all([computeGitRepositoryStatus(cwd), computeGitState(cwd, { includeDetails })])
      if (state && repo.branch !== state.branch) continue
      const prUrl = !includeDetails && state?.branch ? cachedExistingPR(state.branch, cwd) : undefined
      return { ...repo, checkout: checkoutStatus(repo, state && prUrl ? { ...state, prUrl } : state) }
    }
    throw new Error('The checkout changed while reading Git status. Try again.')
  })

  server.register('gitInitRepository', async (args, handlerCtx): Promise<GitInitRepositoryResult> => {
    const [cwd] = args
    if (!cwd || cwd === '~') throw new Error('No folder is open for this session.')
    const status = await computeGitRepositoryStatus(cwd)
    if (status.isRepository) throw new Error('This folder is already a Git repository.')
    const result = await initRepository(cwd)
    log.info('git_repository_initialized', { cwd, defaultBranch: result.defaultBranch })
    await deps.sessionFolders.folderChanged(cwd, handlerCtx.actor)
    return result
  })

  server.register('githubPublishRepository', async (args): Promise<GithubPublishRepositoryResult> => {
    const [ctx, request] = args
    const { owner, name, private: isPrivate, remoteName, protocol } = githubPublishRequestSchema.parse(request)
    const cwd = projectScopeOf(ctx.session)
    if (!cwd || cwd === '~') throw new Error('No folder is open for this session.')
    const status = await computeGitRepositoryStatus(cwd)
    if (!status.isRepository) throw new Error('Initialize Git before publishing to GitHub.')

    const [credential] = await githubCredentials().chain('github.com', cwd, `${owner}/${name}`)
    if (!credential) {
      return {
        success: false,
        repository: { status: 'failed', reason: 'auth-required', error: 'Connect GitHub on this host before publishing.' },
        remote: { status: 'skipped' },
        push: { status: 'skipped' },
      }
    }

    const result = await publishRepositoryToGithub({
      client: await clientFor(credential),
      cwd,
      owner,
      name,
      private: isPrivate,
      remoteName,
      protocol,
      token: credential.token,
    })
    log.info('github_publish_repository_completed', { cwd, owner, name, success: result.success, credential: credential.source })
    return result
  })
}
