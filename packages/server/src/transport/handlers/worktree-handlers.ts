import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { writeFile } from 'fs/promises'
import { resolve } from 'path'
import type { SessionRuntime } from '../../execution/session-runtime'
import type { IpcContext, GitCheckoutBranchResult } from '@solus/contracts/types'
import { fetchBranchRefs, readBranchPage } from '../../git/branch-page'
import { DIFF_STATS_BATCH_LIMIT, diffFileContentsRequestSchema, diffRequestSchema, gitActionIdSchema, gitBranchPageInputSchema, type DiffRequest } from '@solus/contracts/git-types'
import { cachedExistingPR, discardChanges, syncWithOrigin, listBranches, listBranchRefs, listProjectWorktrees, getWorkingBranch, getDefaultBranch, buildCommitMessagePrompt, COMMIT_MESSAGE_SYSTEM_PROMPT } from '../../git/worktree-manager'
import { cancelGitAction, runGitAction } from '../../git/git-action-manager'
import { checkoutBranch } from '../../git/checkout-branch'
import { runAsync } from '../../git/exec'
import { computeGitIdentity, computeGitState, resolveRepoRef, resolveRepoRoot } from '../../git/git-helpers'
import { getDiff, getDiffFileContents, getDiffStats, listTurnSnapshots } from '../../git/session-snapshots'
import { TextGenerator } from '../../execution/agents/text-generator'
import { createLogger } from '../../logger'
import { linkSessionPullRequest } from '../../data/sessions/session-pull-requests'
import { workspaceToolContext } from '../../data/workspace/tool-context'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import { providerForRepo } from '../../providers/registry'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { prIndex } from '../../prs/pr-index'
import { resolvePullRequestCheckout } from '../../prs/pr-creation-checkout'
import { pullRequestForHead, pushHeadFor, type CodeHost } from '../../prs/code-host'
import type { HandlerCtx, SolusServer } from '../server'
import { attributionOf, type Actor } from '../../admission/actor'
import { RpcAccessError } from '../../admission/access-policy'
import { resolveHomePath } from '../../platform/paths'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { resolveSourceControlWritingPolicy } from '../../git/source-control-writing'
import { resolveSourceControlWriterModel, sourceControlWritingFor } from '../../host/settings'
import { actingPreferences } from '../../execution/person-settings'
import { writingBackendFor, type WritingBackend } from '../../execution/agents/writing-backend'
import type { WorktreeMover } from '../../execution/sessions/worktree-move'
import type { WorktreeOffers } from '../../execution/sessions/worktree-offers'
import type { PrSync } from '../../prs/pr-sync'
import { readDiskSpace } from '../../host/host-resources'
import { listManagedWorktrees, managedWorktreeSizes, removeManagedWorktree, type ManagedWorktreeHost } from '../../git/managed-worktrees'
import { findTaskFolderContaining, listTaskFolders } from '../../git/task-folder-store'
import { listFolders } from '../../project-config/projects-manifest'
import { projectsVisibleTo } from './setup-handlers'
import { readVisibleSessionRecords } from '../../data/sessions/session-records'
import { INTERNAL_PRINCIPAL, type Principal } from '../../admission/principal'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { projectsFor } from '../../data/projects/projects'
import { membersOf } from '../../files/project-members'
import { getHostId } from '../../admission/auth'

const log = createLogger('main', 'worktree-handlers')

export interface WorktreeDeps {
  sessionRuntime: SessionRuntime
  events: HostEventPublisher
  worktreeMover: WorktreeMover
  worktreeOffers: WorktreeOffers
  prSync: Pick<PrSync, 'apply'>
}

function withSessionCheckout(ctx: IpcContext): IpcContext {
  if (ctx.session.workingDirectory || !ctx.session.sessionId) return ctx
  const active = resolveSessionLineageById(ctx.session.sessionId)?.active
  if (!active) return ctx
  return { ...ctx, session: { ...ctx.session, workingDirectory: active.cwd } }
}

async function resolveGitCheckout(ctx: IpcContext) {
  let gitContext = ctx.session.gitContext ?? undefined
  if (!gitContext && ctx.session.workingDirectory && ctx.session.workingDirectory !== '~') {
    const branch = await getWorkingBranch(ctx.session.workingDirectory)
    const targetBranch = await getDefaultBranch(ctx.session.workingDirectory)
    if (branch) {
      gitContext = { branch, targetBranch }
    }
  }
  return gitContext
}

export function workTreeForCtx(ctx: IpcContext): string | null {
  return ctx.session.gitContext?.worktreePath || ctx.session.workingDirectory || null
}

async function gitActionCheckout(ctx: IpcContext, pullRequestRequested: boolean, principal: Principal) {
  const callingCwd = workTreeForCtx(ctx)
  if (!callingCwd || (pullRequestRequested && callingCwd === '~')) {
    throw new Error('No active git branch for this session.')
  }
  const cwd = pullRequestRequested
    ? await resolvePullRequestCheckout(resolveHomePath(callingCwd), principal)
    : callingCwd
  const changedCheckout = cwd !== callingCwd
  const gitContext = await resolveGitCheckout(changedCheckout
    ? { ...ctx, session: { ...ctx.session, workingDirectory: cwd, gitContext: null } }
    : ctx)
  if (!gitContext) throw new Error('No active git branch for this session.')
  return { gitContext, cwd, changedCheckout }
}

async function checkoutRepoRoot(ctx: IpcContext): Promise<string | null> {
  const workTree = workTreeForCtx(ctx)
  if (!workTree || workTree === '~') return null
  return resolveRepoRoot(workTree)
}

export function registerWorktreeHandlers(server: SolusServer, deps: WorktreeDeps): void {
  const { sessionRuntime } = deps
  server.register('checkoutSnapshot', ([paths], handlerCtx) => {
    for (const path of paths) assertPathInScope('checkoutSnapshot', handlerCtx.principal, path)
    return sessionRuntime.checkouts.snapshot(paths)
  })
  const textGenerator = new TextGenerator(sessionRuntime)

  const diffCheckoutOf = async (ctx: IpcContext, repositoryPath: string | undefined, actor: Actor): Promise<{ workTree: string; repoRoot: string } | null> => {
    const own = workTreeForCtx(ctx)
    if (own && own !== '~') assertPathInScope('diff', actor.principal, own)
    let workTree = own
    if (repositoryPath !== undefined) {
      const named = resolve(resolveHomePath(repositoryPath))
      const ownRepoRoot = own && own !== '~' ? await checkoutRepoRoot(ctx) : null
      const isOwn = (own && named === resolve(resolveHomePath(own))) || (ownRepoRoot && named === resolve(ownRepoRoot))
      if (!isOwn) {
        const folders = ctx.session.sessionId ? await sessionRuntime.sessionFolders.read(ctx.session.sessionId, actor) : []
        const folder = folders.find((each) => each.state === 'git' && (each.path === named || each.repositoryPath === named))
        if (!folder) throw new Error(`"${repositoryPath}" is not a repository of this session.`)
        assertPathInScope('diff', actor.principal, folder.path)
        workTree = folder.path
      }
    }
    if (!workTree || workTree === '~') return null
    const repoRoot = await resolveRepoRoot(workTree)
    return repoRoot ? { workTree, repoRoot } : null
  }

  // A guest sees the changes of the shared session. A commit of their choice would show the rest of the history.
  const assertDiffScope = (method: 'diff' | 'diffFileContents' | 'diffStats' | 'diffStatsBatch', { scope }: DiffRequest, { principal }: HandlerCtx): void => {
    if (scope.kind === 'pr' && principal.kind === 'guest') throw new RpcAccessError(method, principal.kind, 'Pull request changes are not part of a shared session')
  }

  const isSessionFolder = async (sessionId: string, cwd: string | undefined, actor: Actor): Promise<boolean> => {
    if (!sessionId || !cwd || cwd === '~') return false
    const path = resolve(resolveHomePath(cwd))
    const workingDirectory = sessionRuntime.sessionCheckouts.sessionCheckoutPaths.get(sessionId)
    if (workingDirectory && resolve(workingDirectory) === path) return false
    return (await sessionRuntime.sessionFolders.read(sessionId, actor)).some((folder) => folder.path === path)
  }

  const generateCommitSubject = async (
    cwd: string,
    writer: WritingBackend | null,
    instructions: string,
  ) => {
    if (!writer) throw new Error('No Claude or Codex login on this host can write the commit message. Connect one, or write the message yourself.')
    return textGenerator.generate({
      organizationId: writer.organizationId,
      provider: writer.provider,
      model: writer.model,
      seat: writer.seat,
      cwd,
      prompt: [
        await buildCommitMessagePrompt(cwd),
        '',
        'Writing policy:',
        instructions,
      ].join('\n'),
      systemPrompt: COMMIT_MESSAGE_SYSTEM_PROMPT,
      disableReasoning: true,
      maxTurns: 1,
      timeoutMs: 30_000,
    })
  }

  server.register('worktreeListProject', (args, handlerCtx) => {
    const [ctx] = args
    const dir = ctx.session.workingDirectory
    if (!dir || dir === '~') return []
    assertPathInScope('worktreeListProject', handlerCtx.principal, dir)
    return listProjectWorktrees(dir)
  })

  const managedWorktreeHost = (handlerCtx: HandlerCtx): ManagedWorktreeHost => ({
    boundDirectories: () => sessionRuntime.sessionCheckouts.sessionCheckoutPaths.entries(),
    isSessionBusy: (sessionId) => sessionRuntime.statuses.isSessionBusy(sessionId),
    sessionTitles: async (sessionIds) => {
      const records = await readVisibleSessionRecords(handlerCtx.actor, sessionIds)
      const titles = new Map<string, string>()
      for (const [sessionId, record] of records) {
        const title = record.customTitle || record.title
        if (title) titles.set(sessionId, title)
      }
      return titles
    },
    taskFolders: () => listTaskFolders()
      .filter((record) => projectsVisibleTo(handlerCtx.principal, [{ path: record.primaryRepositoryPath }]).length > 0),
    projectName: async (projectId) => (await projectsFor(handlerCtx.actor).get(projectId))?.name ?? null,
  })

  const assertManagedFolderInScope = (method: 'managedWorktreeRemove' | 'managedWorktreeSizes', folder: string, handlerCtx: HandlerCtx): void => {
    assertPathInScope(method, handlerCtx.principal, folder)
    const taskFolder = findTaskFolderContaining(folder)
    const owner = taskFolder ? taskFolder.primaryRepositoryPath : worktreeProjectRoot(folder)
    if (projectsVisibleTo(handlerCtx.principal, [{ path: owner }]).length === 0) {
      throw new Error('This worktree is outside your projects folder')
    }
  }

  server.register('managedWorktreesList', async (_args, handlerCtx) => {
    const hostId = getHostId()
    const projects = await projectsFor(handlerCtx.actor).list()
    const members = (await Promise.all(projects.map((project) => membersOf(project, hostId)))).flat()
      .filter((member) => member.state === 'git' && !member.submodule)
    const repositories = projectsVisibleTo(handlerCtx.principal, [...await listFolders(), ...members])
    return listManagedWorktrees(repositories.map((repository) => repository.path), managedWorktreeHost(handlerCtx))
  })

  server.register('managedWorktreeRemove', async ([worktreePath, options], handlerCtx) => {
    assertManagedFolderInScope('managedWorktreeRemove', worktreePath, handlerCtx)
    log.info('rpc_managed_worktree_remove', { worktreePath, force: options?.force === true })
    const result = await removeManagedWorktree(worktreePath, { force: options?.force === true }, managedWorktreeHost(handlerCtx))
    return result.status === 'removed' ? { ...result, disk: await readDiskSpace() } : result
  })

  server.register('managedWorktreeSizes', async ([worktreePaths], handlerCtx) => {
    for (const worktreePath of worktreePaths) assertManagedFolderInScope('managedWorktreeSizes', worktreePath, handlerCtx)
    return managedWorktreeSizes(worktreePaths, managedWorktreeHost(handlerCtx))
  })

  server.register('diff', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const request = diffRequestSchema.parse(args[1])
    assertDiffScope('diff', request, handlerCtx)
    log.info('rpc_diff', { sessionId: ctx.session.sessionId, scopeKind: request.scope.kind })
    const checkout = await diffCheckoutOf(ctx, request.repositoryPath, handlerCtx.actor)
    if (!checkout) return null
    const sid = ctx.session.sessionId ?? null
    return await getDiff(checkout.workTree, checkout.repoRoot, request.scope, sid)
  })

  server.register('diffFileContents', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const request = diffFileContentsRequestSchema.parse(args[1])
    assertDiffScope('diffFileContents', request, handlerCtx)
    const checkout = await diffCheckoutOf(ctx, request.repositoryPath, handlerCtx.actor)
    if (!checkout) return null
    const sid = ctx.session.sessionId ?? null
    return getDiffFileContents(checkout.workTree, checkout.repoRoot, sid, request)
  })

  server.register('diffStats', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const request = diffRequestSchema.parse(args[1])
    assertDiffScope('diffStats', request, handlerCtx)
    const checkout = await diffCheckoutOf(ctx, request.repositoryPath, handlerCtx.actor)
    if (!checkout) return []
    const sid = ctx.session.sessionId ?? null
    return getDiffStats(checkout.workTree, checkout.repoRoot, request.scope, sid)
  })

  server.register('diffStatsBatch', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const requests = diffRequestSchema.array().max(DIFF_STATS_BATCH_LIMIT, `diffStatsBatch answers at most ${DIFF_STATS_BATCH_LIMIT} requests`).parse(args[1])
    for (const request of requests) assertDiffScope('diffStatsBatch', request, handlerCtx)
    const checkouts = new Map<string | undefined, ReturnType<typeof diffCheckoutOf>>()
    const checkoutFor = (repositoryPath: string | undefined) => {
      let checkout = checkouts.get(repositoryPath)
      if (!checkout) checkouts.set(repositoryPath, checkout = diffCheckoutOf(ctx, repositoryPath, handlerCtx.actor))
      return checkout
    }
    const sid = ctx.session.sessionId ?? null
    return Promise.all(requests.map(async (request) => {
      const checkout = await checkoutFor(request.repositoryPath)
      return checkout ? getDiffStats(checkout.workTree, checkout.repoRoot, request.scope, sid) : []
    }))
  })

  server.register('listTurnSnapshots', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const sid = ctx.session.sessionId
    if (!sid) return []
    const checkout = await diffCheckoutOf(ctx, args[1], handlerCtx.actor)
    if (!checkout) return []
    return await listTurnSnapshots(checkout.repoRoot, sid)
  })

  server.register('gitRunAction', async (args, handlerCtx) => {
    const [ctx, request] = args
    log.info('rpc_git_run_action', { sessionId: ctx.session.sessionId, action: request.action })
    const pullRequestRequested = request.action === 'create_pull_request'
      || request.action === 'commit_push_pull_request'
    const { gitContext, cwd, changedCheckout } = await gitActionCheckout(ctx, pullRequestRequested, handlerCtx.principal)
    const preferences = actingPreferences(ctx.session.organizationId)
    const policy = await resolveSourceControlWritingPolicy(cwd, sourceControlWritingFor(preferences))
    const writerBackend = await writingBackendFor(
      resolveSourceControlWriterModel(preferences),
      (provider) => sessionRuntime.seatForTurn(handlerCtx.actor, provider),
      ctx.session.organizationId ?? LOCAL_ORGANIZATION_ID,
    )
    const githubRepo = pullRequestRequested ? await resolveRepoRef(cwd) : null
    const githubProvider = githubRepo ? providerForRepo(githubRepo) : null
    const githubHost: CodeHost | null = githubRepo && githubProvider
      ? { repo: githubRepo, provider: githubProvider }
      : null
    const result = await runGitAction(request, gitContext, cwd, {
      writer: {
        backend: writerBackend,
        textGenerator,
        instructions: policy.pullRequestInstructions,
        allowCustomBody: policy.allowCustomPullRequestBody,
        followPullRequestTemplate: policy.followPullRequestTemplate,
      },
      generateCommitSubject: (targetCwd) => generateCommitSubject(
        targetCwd,
        writerBackend,
        policy.commitInstructions,
      ),
      findPullRequest: githubHost
        ? async (branch) => await pullRequestForHead(githubHost, await pushHeadFor(githubHost, cwd, branch)) ?? null
        : undefined,
      createPullRequest: githubHost
        ? async (input) => {
          const pullRequest = await githubHost.provider.review.createPullRequest(githubHost.repo, {
            ...input,
            credentialCwd: cwd,
          })
          prIndex.invalidate(githubHost.repo)
          await deps.prSync.apply(githubHost, pullRequest)
          return pullRequest
        }
        : undefined,
      publish: (event) => {
        deps.events.publish(handlerCtx.clientId ?? sessionRuntime.watchers.clientsWatching(ctx.session.sessionId), 'git.actionProgressed', event)
      },
    })
    if (result.branch.status === 'created') {
      if (changedCheckout || await isSessionFolder(ctx.session.sessionId, cwd, handlerCtx.actor)) {
        await sessionRuntime.checkouts.refresh(cwd)
      } else {
        const nextGitContext = { ...gitContext, branch: result.branch.name }
        sessionRuntime.sessionCheckouts.setSessionGitEnvironment(
          ctx.session.sessionId,
          nextGitContext.worktreePath ?? ctx.session.workingDirectory,
          nextGitContext,
        )
      }
    }
    const pullRequest = result.pullRequest
    const sessionId = ctx.session.agentSessionId ? ctx.session.sessionId : null
    if (sessionId && pullRequest.status === 'created' && pullRequest.url) {
      const by = attributionOf(handlerCtx.actor, { sessionId, provider: ctx.session.provider ?? undefined })
      await linkSessionPullRequest(sessionId, { url: pullRequest.url, source: 'created', by })
        .then(() => linkOnHome(sessionId, pullRequest.url!))
        .catch((error) => {
        log.warn('session_pr_link_failed', {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
    return result
  })

  server.register('gitCancelAction', async (args) => {
    const actionId = gitActionIdSchema.parse(args[0])
    const cancelled = cancelGitAction(actionId)
    log.info('rpc_git_cancel_action', { actionId, cancelled })
    return cancelled
  })

  server.register('gitDiscard', async (args) => {
    const [ctx] = args
    log.info('rpc_git_discard', { sessionId: ctx.session.sessionId })
    const gitContext = await resolveGitCheckout(ctx)
    if (!gitContext) return { success: false, discarded: 0, error: 'No active git branch for this tab' }
    return discardChanges(gitContext, ctx.session.workingDirectory)
  })

  server.register('gitSync', async (args) => {
    const [ctx] = args
    log.info('rpc_git_sync', { sessionId: ctx.session.sessionId })
    const gitContext = await resolveGitCheckout(ctx)
    if (!gitContext) return { success: false, outcome: 'failed', error: 'No active git branch for this tab' }
    return syncWithOrigin(gitContext, ctx.session.workingDirectory)
  })

  server.register('gitCheckoutBranch', async (args, handlerCtx): Promise<GitCheckoutBranchResult> => {
    const [ctx, branch, options] = args
    log.info('rpc_git_checkout_branch', { sessionId: ctx.session.sessionId, branch, create: options?.create === true })
    try {
      const cwd = ctx.session.workingDirectory
      if (!cwd || cwd === '~') return { success: false, error: 'No active git repository for this tab' }
      let workingDirectory = cwd
      if (options?.create) {
        const valid = !!branch && !branch.startsWith('-') &&
          await runAsync('git', ['check-ref-format', '--branch', branch], cwd).then(() => true, () => false)
        if (!valid) return { success: false, error: `Not a valid branch name: ${branch}` }
        if ((await listBranches(cwd)).includes(branch)) return { success: false, error: `Branch already exists: ${branch}` }
        await runAsync('git', ['checkout', '-b', branch], cwd)
      } else {
        const choice = await checkoutBranch(cwd, branch, { remoteOnly: options?.remoteOnly })
        if (choice.kind === 'refused') return { success: false, error: choice.error }
        workingDirectory = choice.workingDirectory
      }
      const gitContext = (await sessionRuntime.checkouts.refresh(workingDirectory)).checkout
      if (!gitContext) return { success: false, error: 'Checkout succeeded but branch status could not be resolved' }
      if (workingDirectory === cwd && !await isSessionFolder(ctx.session.sessionId, cwd, handlerCtx.actor)) {
        sessionRuntime.sessionCheckouts.setSessionGitEnvironment(ctx.session.sessionId, cwd, gitContext)
      }
      return { success: true, gitContext, workingDirectory }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'Checkout failed' }
    }
  })

  server.register('worktreeBranches', async (args, handlerCtx) => {
    const [ctx, options] = args
    const cwd = ctx.session.workingDirectory
    if (!cwd || cwd === '~') return []
    assertPathInScope('worktreeBranches', handlerCtx.principal, cwd)
    if (!options?.skipFetch) await fetchBranchRefs(cwd)
    return listBranchRefs(cwd, { remoteOnly: options?.remoteOnly })
  })

  server.register('gitBranchPage', ([input], { principal }) => {
    const page = gitBranchPageInputSchema.parse(input)
    assertPathInScope('gitBranchPage', principal, page.cwd)
    return readBranchPage(page)
  })

  server.register('worktreeRestore', async (args) => {
    const [ctx, worktreePath] = args
    log.info('rpc_worktree_restore', { sessionId: ctx.session.sessionId })
    const state = await sessionRuntime.checkouts.refresh(worktreePath)
    if (state.checkout) sessionRuntime.sessionCheckouts.setSessionGitEnvironment(ctx.session.sessionId, worktreePath, state.checkout)
    return state.checkout
  })

  server.register('continueInWorktree', async (args, handlerCtx) => {
    const [ctx, namePrompt] = args
    log.info('rpc_continue_in_worktree', { sessionId: ctx.session.sessionId })
    if (ctx.session.gitContext?.worktreePath) return { success: false, error: 'Session is already in a worktree' }
    return deps.worktreeMover.move({
      sessionId: ctx.session.sessionId,
      cwd: ctx.session.workingDirectory,
      target: { kind: 'new', baseBranch: ctx.session.gitContext?.targetBranch, namePrompt: namePrompt || undefined },
      actor: handlerCtx.actor,
      preferences: actingPreferences(ctx.session.organizationId),
    })
  })

  server.register('decideWorktreeOffer', async (args, handlerCtx) => {
    const [ctx, offerId, decision] = args
    log.info('rpc_decide_worktree_offer', { sessionId: ctx.session.sessionId, offerId, decision })
    return deps.worktreeOffers.decide(ctx.session.sessionId, offerId, decision, handlerCtx.actor, {
      cwd: ctx.session.workingDirectory,
      preferences: actingPreferences(ctx.session.organizationId),
    })
  })

  server.register('gitRefreshState', async (args, handlerCtx) => {
    const [cwd, options] = args
    assertPathInScope('gitRefreshState', handlerCtx.principal, cwd)
    if (!options?.includeRefs) {
      const state = await computeGitState(cwd, options)
      const prUrl = !options?.includeDetails && state?.branch ? cachedExistingPR(state.branch, cwd) : undefined
      return state && prUrl ? { ...state, prUrl } : state
    }
    const [state, worktrees, branches] = await Promise.all([
      computeGitState(cwd, options),
      listProjectWorktrees(cwd),
      listBranchRefs(cwd),
    ])
    return state ? { ...state, refs: { worktrees, branches } } : null
  })

  server.register('gitIdentity', async ([cwd], handlerCtx) => {
    assertPathInScope('gitIdentity', handlerCtx.principal, cwd)
    return computeGitIdentity(cwd)
  })

  server.register('gitRegisterEnvironment', async (args, handlerCtx) => {
    const [ctx, cwd, gitContext] = args
    if (await isSessionFolder(ctx.session.sessionId, gitContext?.worktreePath ?? cwd, handlerCtx.actor)) return
    sessionRuntime.sessionCheckouts.setSessionGitEnvironment(ctx.session.sessionId, cwd, gitContext)
  })

  server.register('writePlanFile', async (args) => {
    const [filePath, content] = args
    try {
      await writeFile(filePath, content, 'utf-8')
      log.info('rpc_write_plan_file', { filePath, contentLength: content.length })
      return { ok: true }
    } catch (err) {
      log.error('rpc_write_plan_file_failed', { filePath, error: err instanceof Error ? err.message : String(err) })
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
}

async function linkOnHome(sessionId: string, url: string): Promise<void> {
  const home = await workspaceToolContext(sessionId, INTERNAL_PRINCIPAL).catch(() => null)
  const identity = pullRequestIdentityOf(url)
  if (!home?.remote || home.context.home.kind !== 'organization' || !identity) return
  await home.operations.createLink(home.context, { from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url: identity.url } })
}
