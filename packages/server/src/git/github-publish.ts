import { z } from 'zod'
import type {
  GithubPublishPushStep,
  GithubPublishRemoteStep,
  GithubPublishRepositoryRequest,
  GithubPublishRepositoryResult,
  GithubPublishRepositoryStep,
} from '@solus/contracts/types'
import type { GitHubClient } from '../providers/github/octokit'
import { githubApiErrorMessage } from '../providers/github/provider'
import { applyCloneProtocol } from '../transport/handlers/setup-commands'
import { runAsync } from './exec'
import { gitCommandAuth } from './git-auth-env'
import { parseRemoteUrl } from './git-helpers'
import { hasAnyCommit } from './git-init'

const githubStatusErrorSchema = z.object({ status: z.number().optional() })

function githubStatus<T>(err: T): number | undefined {
  const parsed = githubStatusErrorSchema.safeParse(err)
  return parsed.data?.status
}

async function ensureGithubRepository(
  client: GitHubClient,
  owner: string | undefined,
  name: string,
  isPrivate: boolean,
): Promise<GithubPublishRepositoryStep> {
  try {
    const { data: viewer } = await client.rest.users.getAuthenticated()
    const targetOwner = owner ?? viewer.login
    try {
      const { data: existing } = await client.rest.repos.get({ owner: targetOwner, repo: name })
      return { status: 'found', url: existing.clone_url, fullName: existing.full_name }
    } catch (err) {
      if (githubStatus(err) !== 404) throw err
    }
    const response = viewer.login.toLowerCase() === targetOwner.toLowerCase()
      ? await client.rest.repos.createForAuthenticatedUser({ name, private: isPrivate })
      : await client.rest.repos.createInOrg({ org: targetOwner, name, private: isPrivate })
    return { status: 'created', url: response.data.clone_url, fullName: response.data.full_name }
  } catch (err) {
    if (githubStatus(err) === 401) {
      return { status: 'failed', reason: 'auth-required', error: 'GitHub rejected the credential. Connect GitHub again.' }
    }
    return { status: 'failed', error: githubApiErrorMessage(err, 'Could not create the GitHub repository') }
  }
}

async function ensureGitRemote(
  cwd: string,
  remoteName: string,
  targetUrl: string,
  expectedFullName: string,
): Promise<GithubPublishRemoteStep> {
  const existingUrl = await runAsync('git', ['remote', 'get-url', remoteName], cwd).catch(() => null)
  if (existingUrl) {
    const parsed = parseRemoteUrl(existingUrl)
    const matches = !!parsed
      && parsed.host.toLowerCase() === 'github.com'
      && `${parsed.owner}/${parsed.repo}`.toLowerCase() === expectedFullName.toLowerCase()
    if (!matches) {
      return { status: 'failed', error: `Remote "${remoteName}" already points to ${existingUrl}, not ${expectedFullName}.` }
    }
    return { status: 'existing', name: remoteName, url: existingUrl }
  }
  try {
    await runAsync('git', ['remote', 'add', remoteName, targetUrl], cwd)
    return { status: 'added', name: remoteName, url: targetUrl }
  } catch (err) {
    return { status: 'failed', error: err instanceof Error ? err.message : String(err) }
  }
}

async function pushInitialCommits(
  cwd: string,
  remoteName: string,
  branch: string,
  protocol: 'https' | 'ssh',
  token: string | null,
): Promise<GithubPublishPushStep> {
  if (!await hasAnyCommit(cwd)) return { status: 'skipped_no_commits' }

  const { args, env } = gitCommandAuth({ isHttps: protocol === 'https', token })
  try {
    await runAsync('git', [...args, 'push', '-u', remoteName, branch], cwd, { env })
    return { status: 'pushed', branch }
  } catch (err) {
    return { status: 'failed', error: err instanceof Error ? err.message : String(err) }
  }
}

export interface PublishRepositoryToGithubOptions extends GithubPublishRepositoryRequest {
  client: GitHubClient
  cwd: string
  token: string | null
}

export async function publishRepositoryToGithub(
  options: PublishRepositoryToGithubOptions,
): Promise<GithubPublishRepositoryResult> {
  const remoteName = options.remoteName?.trim() || 'origin'
  const repository = await ensureGithubRepository(options.client, options.owner, options.name, options.private)
  if (repository.status === 'failed') {
    return { success: false, repository, remote: { status: 'skipped' }, push: { status: 'skipped' } }
  }

  const remoteUrl = applyCloneProtocol(repository.url, options.protocol)
  const remote = await ensureGitRemote(options.cwd, remoteName, remoteUrl, repository.fullName)
  if (remote.status === 'failed') {
    return { success: false, repository, remote, push: { status: 'skipped' } }
  }

  const branch = await runAsync('git', ['symbolic-ref', '--short', 'HEAD'], options.cwd).catch(() => null)
  if (!branch) {
    return {
      success: false,
      repository,
      remote,
      push: { status: 'failed', error: 'This checkout has no branch to publish (detached HEAD).' },
    }
  }

  const push = await pushInitialCommits(options.cwd, remoteName, branch, options.protocol, options.token)
  return { success: push.status !== 'failed', repository, remote, push }
}
