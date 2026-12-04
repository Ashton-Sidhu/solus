import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { writeFile } from 'fs/promises'
import { resolve } from 'path'
import type { SessionRuntime } from '../../execution/session-runtime'
import type { IpcContext, GitCheckoutBranchResult } from '@solus/contracts/types'
import { fetchBranchRefs, readBranchPage } from '../../git/branch-page'
import { DIFF_STATS_BATCH_LIMIT, gitBranchPageInputSchema } from '@solus/contracts/git-types'
import { cachedExistingPR, discardChanges, syncWithOrigin, listBranches, listBranchRefs, listProjectWorktrees, getWorkingBranch, getDefaultBranch, buildCommitMessagePrompt, COMMIT_MESSAGE_SYSTEM_PROMPT } from '../../git/worktree-manager'
import { runGitAction } from '../../git/git-action-manager'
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
import { pullRequestForHead, pushHeadFor, type CodeHost } from '../../prs/code-host'
import type { HandlerCtx, SolusServer } from '../server'
import { attributionOf, type Actor } from '../../admission/actor'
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
import { listProjects } from '../../project-config/projects-manifest'
import { projectsVisibleTo } from './setup-handlers'
import { getSessionRecords } from '../../data/sessions/session-records'
import { recordScopeOf } from '../../admission/principal'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { codebasesFor } from '../../data/codebases/codebases'
import { membersOf } from '../../files/codebase-members'
import { getInstallationId } from '../../admission/auth'

const log = createLogger('main', 'worktree-handlers')

export interface WorktreeDeps {
  sessionRuntime: SessionRuntime
  events: HostEventPublisher
  worktreeMover: WorktreeMover
  worktreeOffers: WorktreeOffers
  prSync: Pick<PrSync, 'apply'>
}

/**
 * A context that names only its session — Insights opening a turn's change —
 * gets the session's checkout from its lineage. Snapshots are stored under the
 * session id, so every turn of the session is reachable, whatever its provider.
 */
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

/** The session's checkout. It needs no git spawn: only a client's `gitContext`
 *  names a worktree, and a branch read from the folder would not. Diff requests
 *  come once per file. */
export function workTreeForCtx(ctx: IpcContext): string | null {
  return ctx.session.gitContext?.worktreePath || ctx.session.workingDirectory || null
}

/** The repo root behind the session's *active checkout* — its worktree when it
 *  has one. Deliberately not `repoRootOrNull`, which starts from the project
 *  scope: a session working in a worktree must diff that worktree, not the
 *  project it branched from. */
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

  /**
   * The checkout a diff request reads: the session's own, or the one of the
   * repository the request names (docs/plans/codebases.md §8). A request names
   * a repository by the working directory of the session, by its repository
   * root, or by the `path` or `repositoryPath` of a `git` session folder. Any
   * other path is refused: the session id alone must not open a diff of an
   * arbitrary folder.
   */
  const diffCheckoutOf = async (ctx: IpcContext, repositoryPath: string | undefined, actor: Actor): Promise<{ workTree: string; repoRoot: string } | null> => {
    const own = workTreeForCtx(ctx)
    let workTree = own
    if (repositoryPath !== undefined) {
      const named = resolve(resolveHomePath(repositoryPath))
      const ownRepoRoot = own && own !== '~' ? await checkoutRepoRoot(ctx) : null
      const isOwn = (own && named === resolve(resolveHomePath(own))) || (ownRepoRoot && named === resolve(ownRepoRoot))
      if (!isOwn) {
        const folders = ctx.session.sessionId ? await sessionRuntime.sessionFolders.read(ctx.session.sessionId, actor) : []
        const folder = folders.find((each) => each.state === 'git' && (each.path === named || each.repositoryPath === named))
        if (!folder) throw new Error(`"${repositoryPath}" is not a repository of this session.`)
        workTree = folder.path
      }
    }
    if (!workTree || workTree === '~') return null
    const repoRoot = await resolveRepoRoot(workTree)
    return repoRoot ? { workTree, repoRoot } : null
  }

  /**
   * True when `cwd` is a session folder of the session and not its working
   * directory. A Git action there leaves the session bound to its working
   * directory: the folder's own `git_context` and `git_status` events carry
   * the change (docs/plans/codebases.md §8).
   */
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

  /** The host as one caller sees it: their sessions, and the task folders and codebases in their scope. */
  const managedWorktreeHost = (handlerCtx: HandlerCtx): ManagedWorktreeHost => ({
    boundDirectories: () => sessionRuntime.sessionCheckouts.sessionCheckoutPaths.entries(),
    isSessionBusy: (sessionId) => sessionRuntime.statuses.isSessionBusy(sessionId),
    sessionTitles: async (sessionIds) => {
      const records = await getSessionRecords(recordScopeOf(handlerCtx.principal), sessionIds)
      const titles = new Map<string, string>()
      for (const [sessionId, record] of records) {
        const title = record.customTitle || record.title
        if (title) titles.set(sessionId, title)
      }
      return titles
    },
    taskFolders: () => listTaskFolders()
      .filter((record) => projectsVisibleTo(handlerCtx.principal, [{ path: record.primaryRepositoryPath }]).length > 0),
    codebaseName: async (codebaseId) => (await codebasesFor(handlerCtx.actor).get(codebaseId))?.name ?? null,
  })

  /** Only a folder in the caller's projects folder: a task folder by its repository, a worktree by its project. */
  const assertManagedFolderInScope = (method: 'managedWorktreeRemove' | 'managedWorktreeSizes', folder: string, handlerCtx: HandlerCtx): void => {
    assertPathInScope(method, handlerCtx.principal, folder)
    const taskFolder = findTaskFolderContaining(folder)
    const owner = taskFolder ? taskFolder.primaryRepositoryPath : worktreeProjectRoot(folder)
    if (projectsVisibleTo(handlerCtx.principal, [{ path: owner }]).length === 0) {
      throw new Error('This worktree is outside your projects folder')
    }
  }

  // Every repository that the person sees on this host: each project, and each
  // Git member of a codebase here. A container root is never a project, so the
  // repositories inside it come only from its codebase. Task folders come
  // from the host's own record of them.
  server.register('managedWorktreesList', async (_args, handlerCtx) => {
    const installationId = getInstallationId()
    const codebases = await codebasesFor(handlerCtx.actor).list()
    const members = (await Promise.all(codebases.map((codebase) => membersOf(codebase, installationId)))).flat()
      .filter((member) => member.state === 'git' && !member.submodule)
    const repositories = projectsVisibleTo(handlerCtx.principal, [...await listProjects(), ...members])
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
    const request = args[1]
    log.info('rpc_diff', { sessionId: ctx.session.sessionId, scopeKind: request.scope.kind })
    const checkout = await diffCheckoutOf(ctx, request.repositoryPath, handlerCtx.actor)
    if (!checkout) return null
    const sid = ctx.session.sessionId ?? null
    return await getDiff(checkout.workTree, checkout.repoRoot, request.scope, sid)
  })

  server.register('diffFileContents', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const request = args[1]
    const checkout = await diffCheckoutOf(ctx, request.repositoryPath, handlerCtx.actor)
    if (!checkout) return null
    const sid = ctx.session.sessionId ?? null
    return getDiffFileContents(checkout.workTree, checkout.repoRoot, sid, request)
  })

  server.register('diffStats', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const request = args[1]
    const checkout = await diffCheckoutOf(ctx, request.repositoryPath, handlerCtx.actor)
    if (!checkout) return []
    const sid = ctx.session.sessionId ?? null
    return getDiffStats(checkout.workTree, checkout.repoRoot, request.scope, sid)
  })

  server.register('diffStatsBatch', async (args, handlerCtx) => {
    const ctx = withSessionCheckout(args[0])
    const requests = args[1]
    if (requests.length > DIFF_STATS_BATCH_LIMIT) throw new Error(`diffStatsBatch answers at most ${DIFF_STATS_BATCH_LIMIT} requests`)
    // One resolve for each repository the batch names; most batches name one.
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
    const gitContext = await resolveGitCheckout(ctx)
    if (!gitContext) throw new Error('No active git branch for this session.')
    const cwd = gitContext.worktreePath || ctx.session.workingDirectory
    // The caller's own writing preferences (plans/018 §3.3), on their own provider seat.
    const preferences = actingPreferences(ctx.session.organizationId)
    const policy = await resolveSourceControlWritingPolicy(cwd, sourceControlWritingFor(preferences))
    const writerBackend = await writingBackendFor(
      resolveSourceControlWriterModel(preferences),
      (provider) => sessionRuntime.seatForTurn(handlerCtx.actor, provider),
      ctx.session.organizationId ?? LOCAL_ORGANIZATION_ID,
    )
    const pullRequestRequested = request.action === 'create_pull_request'
      || request.action === 'commit_push_pull_request'
    const githubRepo = pullRequestRequested ? await resolveRepoRef(cwd) : null
    const githubProvider = githubRepo ? providerForRepo(githubRepo) : null
    const githubHost: CodeHost | null = githubRepo && githubProvider
      ? { repo: githubRepo, provider: githubProvider }
      : null
    const result = await runGitAction(request, gitContext, ctx.session.workingDirectory, {
      writer: {
        backend: writerBackend,
        textGenerator,
        instructions: policy.pullRequestInstructions,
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
            // The checkout's delegated credential leads, followed by the host
            // OAuth token and then the gh credential.
            credentialCwd: cwd,
          })
          prIndex.invalidate(githubHost.repo)
          // Open lists of the repository show it now, not at their next read.
          await deps.prSync.apply(githubHost, pullRequest)
          return pullRequest
        }
        : undefined,
      publish: (event) => {
        // With no caller to answer, the session's watchers see the progress, not every member (plan 004 item 5).
        deps.events.publish(handlerCtx.clientId ?? sessionRuntime.watchers.clientsWatching(ctx.session.sessionId), 'git.actionProgressed', event)
      },
    })
    if (result.branch.status === 'created') {
      if (await isSessionFolder(ctx.session.sessionId, cwd, handlerCtx.actor)) {
        // The session stays in its working directory. The read tells each session that has the folder.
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
      // Solus opened this pull request from the session, so the session owns
      // the link; its task, when it has one, reads it from there.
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
        // check-ref-format rejects a name git could not create, and one that
        // reads as an option.
        const valid = !!branch && !branch.startsWith('-') &&
          await runAsync('git', ['check-ref-format', '--branch', branch], cwd).then(() => true, () => false)
        if (!valid) return { success: false, error: `Not a valid branch name: ${branch}` }
        if (listBranches(cwd).includes(branch)) return { success: false, error: `Branch already exists: ${branch}` }
        await runAsync('git', ['checkout', '-b', branch], cwd)
      } else {
        const choice = await checkoutBranch(cwd, branch, { remoteOnly: options?.remoteOnly })
        if (choice.kind === 'refused') return { success: false, error: choice.error }
        workingDirectory = choice.workingDirectory
      }
      const gitContext = (await sessionRuntime.checkouts.refresh(workingDirectory)).checkout
      if (!gitContext) return { success: false, error: 'Checkout succeeded but branch status could not be resolved' }
      // A branch found in another worktree leaves the session where it is: the
      // caller moves its own run there. Binding the session to that worktree
      // would move a started conversation the caller did not choose. A checkout
      // in a session folder also leaves the session in its working directory:
      // the refresh above told each session that has the folder.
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

  // Create a fresh worktree for a live session so it can "continue" there. The
  // next turn forks the conversation into the worktree (`WorktreeMover`). Eager
  // creation (vs. the lazy worktree path) gives the branch name up front for
  // the UI and the git panel. Stop cancels the setup; moves of one session run
  // one after another.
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
    // Refs ride along with the status scan so a full environment refresh is
    // one round trip. They are the refs on disk: a fetch from a large remote
    // can take a minute, and status must not wait for it. The branch picker
    // fetches behind its list (`worktreeBranches`).
    const [state, worktrees, branches] = await Promise.all([
      computeGitState(cwd, options),
      Promise.resolve().then(() => listProjectWorktrees(cwd)),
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
    // A session folder is not the checkout of the session: it is watched by its own path.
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

/**
 * An organization session's home is its Solus API (docs/plans/session-archive.md):
 * the link Solus made on this machine is written there too, as the person the run
 * acts for. Any other session's home is this machine, which holds it already.
 */
async function linkOnHome(sessionId: string, url: string): Promise<void> {
  const home = await workspaceToolContext(sessionId).catch(() => null)
  const identity = pullRequestIdentityOf(url)
  if (!home?.remote || home.context.home.kind !== 'organization' || !identity) return
  await home.operations.putLink(home.context, { from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url: identity.url } })
}
