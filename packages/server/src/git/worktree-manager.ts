import { randomBytes } from 'crypto'
import { existsSync, realpathSync, statSync } from 'fs'
import { copyFile, mkdir, stat as fsStat } from 'fs/promises'
import path from 'path'
import { isTaskFolderPath } from '@solus/contracts/codebases'
import { isSolusWorktreePath, worktreeProjectRoot, type BranchRef, type GitCheckout, type GitDiscardResult, type GitSyncResult, type WorktreeEntry } from '@solus/contracts/types'
import { createLogger } from '../logger'
import { dispatchStep } from '../execution/observability/session-emitter'
import { git, gitCommitExists, gitOutputPath, runAsync, runStreamed } from './exec'
import { GitProcessError } from './git-process'
import { progressPercent } from '../execution/sessions/dispatch-repository'
import type { StatusCardStep, StatusCardStepStatus } from '@solus/contracts/types'
import type { WORKTREE_SETUP_STEPS } from '@solus/contracts/setup-card'
import { currentIdentity } from '../vault/acting-scope'
import { generatedWorktreeBranchName, initialWorktreeBranchName, temporaryWorktreeBranchId, type WorktreeBranchNaming } from '@solus/contracts/worktree-branch-naming'
import { captureWorktreeBranchNaming, capturedWorktreeBranchNamer, resolveWorktreeBranchNamer } from './worktree-branch-name'
import { worktreePathFor } from './worktree-path'
import { worktreeIncludedPaths } from './worktree-include'
import { findPublishedWorktreeRef } from './worktree-recovery'

const log = createLogger('WorktreeManager', 'worktree-manager.ts')

const MAX_COMMIT_DIFF_CHARS = 20_000
const MAX_CLEAN_PASSES = 4
/** Cap the raw diff spawn so a huge working tree can't blow up memory; we slice to
 *  MAX_COMMIT_DIFF_CHARS afterward anyway, and treat an oversized diff as empty. */
const MAX_COMMIT_DIFF_BYTES = 2_000_000

export const COMMIT_MESSAGE_SYSTEM_PROMPT = [
  'You write concise git commit messages.',
  'Return exactly one commit subject line and nothing else.',
  'Do not include any reasoning, preamble, explanation, or restatement of the task — output only the subject line.',
  'Use conventional commit style when the change clearly fits.',
  'Keep it under 72 characters.',
  'Do not wrap the response in quotes or markdown.',
].join('\n')

/** Async on purpose: the guide status probe runs once per restored tab at
 *  boot, and a synchronous spawn per probe stalls the event loop under the
 *  first transcript load. */
export function getHeadCommit(cwd: string): Promise<string | null> {
  return runAsync('git', ['rev-parse', 'HEAD'], cwd).then((sha) => sha, () => null)
}

// The default branch is fixed for a repo's lifetime, but resolving it can hit the
// network: a repo not created by `git clone` has no local `origin/HEAD`, so we fall
// back to `git ls-remote`. Cache per cwd — storing the in-flight promise dedupes
// concurrent callers and the resolved value is reused for the process lifetime — so
// the network probe happens at most once. Status summaries still need the target
// branch on every prompt dispatch / watcher fire, so hot callers then pay nothing.
const defaultBranchCache = new Map<string, string | Promise<string>>()

async function resolveDefaultBranch(cwd: string): Promise<string> {
  try {
    const ref = await runAsync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', '--short'], cwd)
    return ref.replace('origin/', '')
  } catch {}
  try {
    // Lighter than `git remote show origin`: a single symref round-trip.
    const symref = await runAsync('git', ['ls-remote', '--symref', 'origin', 'HEAD'], cwd)
    const match = symref.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m)
    if (match?.[1]) return match[1]
  } catch {}
  try {
    await runAsync('git', ['rev-parse', '--verify', 'main'], cwd)
    return 'main'
  } catch {
    return 'master'
  }
}

export function getDefaultBranch(cwd: string): Promise<string> {
  const cached = defaultBranchCache.get(cwd)
  if (cached) return Promise.resolve(cached)
  const pending = resolveDefaultBranch(cwd).then((branch) => {
    defaultBranchCache.set(cwd, branch)
    return branch
  })
  defaultBranchCache.set(cwd, pending)
  return pending
}

// A local fallback can change: `origin/HEAD` can appear (a clone or `git remote
// set-head` finishes) and `main` can be created or deleted. Neither is a ref the
// checkout watcher sees, so the fallback is kept for a short time only. That
// still spares the two serial spawns on each status refresh in a burst.
const LOCAL_FALLBACK_TTL_MS = 30_000
const localFallbackCache = new Map<string, { branch: string; expiresAt: number }>()

/** Local-only default-branch resolution for status refreshes. This deliberately
 * avoids `ls-remote` so opening a project never waits on the network. Local
 * fallbacks stay out of `defaultBranchCache` because a later remote-aware
 * lookup may discover a different default branch. */
export async function getDefaultBranchLocal(cwd: string): Promise<string> {
  const cached = defaultBranchCache.get(cwd)
  if (cached && !(cached instanceof Promise)) return cached
  const fallback = localFallbackCache.get(cwd)
  if (fallback && fallback.expiresAt > Date.now()) return fallback.branch
  try {
    const ref = await runAsync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', '--short'], cwd)
    const branch = ref.replace('origin/', '')
    defaultBranchCache.set(cwd, branch)
    localFallbackCache.delete(cwd)
    return branch
  } catch {}
  const branch = await runAsync('git', ['rev-parse', '--verify', 'main'], cwd).then(() => 'main', () => 'master')
  localFallbackCache.set(cwd, { branch, expiresAt: Date.now() + LOCAL_FALLBACK_TTL_MS })
  return branch
}

export function getWorkingBranch(cwd: string): Promise<string | null> {
  return runAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
    .then((branch) => (branch === 'HEAD' ? null : branch), () => null)
}

/** Changes compares the live checkout with the merge base of its target.
 * Use local refs so opening a diff never requires a remote connection. */
export async function getCheckoutComparisonBase(
  cwd: string,
  known?: { branch: string | null; targetBranch: string },
): Promise<string> {
  const [branch, targetBranch] = known
    ? [known.branch, known.targetBranch]
    : await Promise.all([getWorkingBranch(cwd), getDefaultBranchLocal(cwd)])
  if (!branch) return 'HEAD'

  const refs = [`refs/remotes/origin/${targetBranch}`]
  if (branch === targetBranch) {
    // A branch tracking a remote default can have local commits to review.
    const upstream = await runAsync('git', ['rev-parse', '--symbolic-full-name', '@{upstream}'], cwd).catch(() => '')
    if (upstream.startsWith('refs/remotes/')) refs.unshift(upstream)
  } else {
    refs.push(`refs/heads/${targetBranch}`)
  }
  for (const ref of new Set(refs)) {
    const base = await runAsync('git', ['merge-base', '--end-of-options', ref, 'HEAD'], cwd).catch(() => '')
    if (base) return base
  }
  return 'HEAD'
}

/** A step of a new worktree that `createWorktree` reports while it works. */
export type WorktreeSetupStage = (typeof WORKTREE_SETUP_STEPS)[number]['id']

export interface WorktreeStageUpdate extends Pick<StatusCardStep, 'percent' | 'detail'> {
  status: Exclude<StatusCardStepStatus, 'pending'>
}

/** Git shows checkout progress only after a delay, and never to a pipe without this. */
const GIT_PROGRESS_ENV: NodeJS.ProcessEnv = { GIT_PROGRESS_DELAY: '0' }
/** A submodule update clones; the default command timeout is too short for that. */
const SUBMODULE_TIMEOUT_MS = 10 * 60_000

export interface CreateWorktreeOptions {
  /** Cancels branch discovery and worktree creation with the owning setup. */
  signal?: AbortSignal
  /** Each change of a stage: it starts, reports progress, or ends. The fetch
   *  and the checkout can be active at the same time. */
  onStage?: (stage: WorktreeSetupStage, update: WorktreeStageUpdate) => void
  /** Semantic name produced by the configured text-generation model. Without
   *  one the worktree starts on a temporary branch that `renameWorktreeBranch`
   *  replaces later. */
  generatedName?: string | null
  /** The person's naming preference; the project's `.solus/config.json` still wins. */
  naming?: WorktreeBranchNaming
  /** A branch the caller names, used as it is: an existing branch to check
   *  out, or a new one made at the start point. Naming does not apply. */
  branch?: { name: string; exists: boolean }
  /** Where the worktree goes. Without one it goes to the repository's own
   *  place for Solus worktrees. A task folder names the place
   *  (docs/plans/codebases.md §7). */
  worktreePath?: string
}

/** The linked worktree that currently holds `branch`, excluding `projectPath`
 *  itself. A branch can be checked out in only one worktree, so every checkout
 *  that wants to own a branch consults this first — to reuse the holder, or to
 *  refuse because another worktree already has it. */
export function otherWorktreeHoldingBranch(projectPath: string, branch: string): WorktreeEntry | undefined {
  const projectRealPath = realpathSync(projectPath)
  return listProjectWorktrees(projectPath).find((worktree) => {
    if (worktree.branch !== branch) return false
    try {
      return realpathSync(worktree.path) !== projectRealPath
    } catch {
      return false
    }
  })
}

/** Make an isolated checkout for an imported session at its recorded tip. */
export async function createRestoredSessionWorktree(
  projectPath: string, sessionId: string, branch: string, headSha: string, occupiedPath?: string, signal?: AbortSignal,
): Promise<GitCheckout> {
  const mainBranch = await getWorkingBranch(projectPath)
  if (mainBranch === branch) branch = `solus/session-${sessionId}`
  const holder = otherWorktreeHoldingBranch(projectPath, branch)
  if (holder && (!occupiedPath || realpathSync(holder.path) !== realpathSync(occupiedPath))) throw new Error(`Branch ${branch} is in another worktree: ${holder.path}`)
  if (holder) {
    const parkedBranch = `solus/saved-${randomBytes(8).toString('hex')}`
    await runAsync('git', ['branch', '-m', branch, parkedBranch], holder.path, { signal })
  }
  const worktreePath = worktreePathFor(projectPath, `session-${sessionId}-${randomBytes(4).toString('hex')}`)
  try {
    const hasBranch = await gitCommitExists(projectPath, `refs/heads/${branch}`)
    if (hasBranch) {
      await runAsync('git', ['update-ref', `refs/heads/${branch}`, headSha], projectPath, { signal })
      await runAsync('git', ['worktree', 'add', worktreePath, branch], projectPath, { signal, timeout: 0 })
    } else {
      await runAsync('git', ['worktree', 'add', '-b', branch, worktreePath, headSha], projectPath, { signal, timeout: 0 })
    }
    return { repoRoot: projectPath, branch, targetBranch: branch, worktreePath }
  } catch (error) {
    if (existsSync(worktreePath)) await runAsync('git', ['worktree', 'remove', '--force', worktreePath], projectPath).catch(() => {})
    throw error
  }
}

/** The local branch a PR checks out onto. Same-repository PRs live on their real
 *  head branch so agent commits update the PR; fork PRs get a local
 *  `solus/pr-<n>` review branch the base repo can own. */
export function prCheckoutBranch(prNumber: number, source: PrCheckoutSource): string {
  return source.isFork ? `solus/pr-${prNumber}` : source.headRef
}

/** Resolve a PR's local branch name and fetch its head into the repository.
 *  Shared by the worktree checkout and the current-repository checkout. The
 *  host's pull ref survives branch deletion after merge, while the local branch
 *  still keeps the contributor branch name for same-repository pull requests. */
export async function fetchPrHead(
  projectPath: string,
  prNumber: number,
  source: PrCheckoutSource,
): Promise<{ branch: string; headSha: string }> {
  const fetchRef = `pull/${prNumber}/head`
  await runAsync('git', ['fetch', 'origin', fetchRef], projectPath)
  const headSha = await runAsync('git', ['rev-parse', 'FETCH_HEAD'], projectPath)
  return { branch: prCheckoutBranch(prNumber, source), headSha }
}

/** Materialize one origin branch for a dispatch. A checkout that already holds
 * the branch — a linked worktree or the dispatch checkout itself — is where the
 * session works; otherwise the branch gets its own worktree. Unlike
 * `createWorktree`, this does not invent a prompt-derived branch: the selected
 * branch is the environment the remote session requested. */
export async function ensureBranchWorktree(
  projectPath: string,
  branch: string,
): Promise<GitCheckout> {
  await runAsync('git', ['check-ref-format', '--branch', branch], projectPath)
  const existing = otherWorktreeHoldingBranch(projectPath, branch)
  if (existing) {
    return {
      repoRoot: projectPath,
      branch,
      targetBranch: branch,
      worktreePath: existing.path,
    }
  }

  // Sessions may work in the dispatch checkout itself, so it is never detached
  // from under them: the branch it holds is worked on there.
  if (await getWorkingBranch(projectPath) === branch) {
    return { repoRoot: projectPath, branch, targetBranch: branch }
  }

  const remoteRef = `origin/${branch}`
  await runAsync('git', ['fetch', 'origin', branch], projectPath)
  await runAsync('git', ['rev-parse', '--verify', remoteRef], projectPath)

  const worktreePath = worktreePathFor(projectPath, branch.replace(/\//g, '-'))
  const hasLocalBranch = await runAsync(
    'git',
    ['show-ref', '--verify', `refs/heads/${branch}`],
    projectPath,
  ).then(() => true, () => false)
  if (hasLocalBranch) {
    // No worktree owns this local branch (the reuse check above proved that),
    // so make the origin selection exact rather than starting from stale state.
    await runAsync('git', ['branch', '--force', branch, remoteRef], projectPath)
    await runAsync('git', ['worktree', 'add', worktreePath, branch], projectPath)
  } else {
    await runAsync('git', ['worktree', 'add', '--track', '-b', branch, worktreePath, remoteRef], projectPath)
  }
  await copyIncludedWorktreeFiles(projectPath, worktreePath)
  log.info('dispatch_branch_worktree_ready', { branch, worktreePath, remoteRef })
  return { repoRoot: projectPath, branch, targetBranch: branch, worktreePath }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  throw signal.reason instanceof Error ? signal.reason : new Error('Interrupted')
}

interface WorktreeStartPoint {
  startPoint: string
  /** A fetch of the base that runs beside the checkout. True when the fetch succeeded. */
  refresh?: Promise<boolean>
}

/** A full SHA-1 or SHA-256 object name. A child session's worktree starts from its parent's commit. */
export const COMMIT_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

/**
 * A commit is its own start point: it has no `origin/<commit>`, and it is
 * fetched only when this host does not have it. A local `origin/<base>` is
 * used at once, and its fetch runs beside the checkout. Without a local copy,
 * the fetch comes first.
 */
async function resolveWorktreeStartPoint(
  projectPath: string,
  targetBranch: string,
  options: Pick<CreateWorktreeOptions, 'signal' | 'onStage'>,
): Promise<WorktreeStartPoint> {
  const { signal, onStage } = options
  if (COMMIT_HASH.test(targetBranch)) {
    if (await gitCommitExists(projectPath, targetBranch)) {
      onStage?.('fetch', { status: 'skipped' })
      return { startPoint: targetBranch }
    }
    onStage?.('fetch', { status: 'active' })
    try {
      await runAsync('git', ['fetch', '--no-tags', 'origin', targetBranch], projectPath, { signal })
      onStage?.('fetch', { status: 'done' })
    } catch (e) {
      throwIfAborted(signal)
      log.warn('worktree_start_commit_fetch_failed', { targetBranch, error: e instanceof Error ? e.message : String(e) })
      onStage?.('fetch', { status: 'warning', detail: `Fetch of ${targetBranch.slice(0, 12)} failed` })
    }
    return { startPoint: targetBranch }
  }
  const remoteRef = `origin/${targetBranch}`
  const [hasOrigin, hasLocalRef] = await Promise.all([
    runAsync('git', ['remote', 'get-url', 'origin'], projectPath, { signal }).then(() => true, () => false),
    gitCommitExists(projectPath, remoteRef),
  ])
  throwIfAborted(signal)
  // A repository with no origin has nothing to fetch.
  if (!hasOrigin) {
    onStage?.('fetch', { status: 'skipped' })
    return { startPoint: hasLocalRef ? remoteRef : targetBranch }
  }
  onStage?.('fetch', { status: 'active' })
  const fetchBase = () => runAsync('git', ['fetch', '--no-tags', 'origin', targetBranch], projectPath, { signal })
  if (hasLocalRef) {
    const refresh = fetchBase().then(() => {
      onStage?.('fetch', { status: 'done' })
      return true
    }, (e: unknown) => {
      if (signal?.aborted) return false
      log.warn('worktree_start_point_refresh_failed', { targetBranch, error: e instanceof Error ? e.message : String(e) })
      onStage?.('fetch', { status: 'warning', detail: `Used local ${remoteRef}; fetch failed` })
      return false
    })
    return { startPoint: remoteRef, refresh }
  }
  try {
    await fetchBase()
    await runAsync('git', ['rev-parse', '--verify', remoteRef], projectPath, { signal })
    onStage?.('fetch', { status: 'done' })
    return { startPoint: remoteRef }
  } catch (e) {
    throwIfAborted(signal)
    if (await isLocalOnlyBranch(projectPath, targetBranch, signal)) {
      log.info('worktree_start_point_local_branch', { targetBranch })
      onStage?.('fetch', { status: 'skipped', detail: 'Local branch; not on origin' })
      return { startPoint: targetBranch }
    }
    throwIfAborted(signal)
    log.warn('worktree_start_point_fallback_local', { targetBranch, error: e instanceof Error ? e.message : String(e) })
    onStage?.('fetch', { status: 'warning', detail: `Used local ${targetBranch}; fetch failed` })
    return { startPoint: targetBranch }
  }
}

/**
 * True when this host has the branch and origin answers that it does not: a
 * branch that was never pushed. Its local copy is the newest one. An origin
 * that cannot be reached gives false, because it may hold a newer copy.
 */
async function isLocalOnlyBranch(projectPath: string, branch: string, signal: AbortSignal | undefined): Promise<boolean> {
  if (!await gitCommitExists(projectPath, `refs/heads/${branch}`)) return false
  return runAsync('git', ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], projectPath, { signal })
    .then((heads) => heads === '', () => false)
}

/**
 * Loads the submodules of a new worktree. A failure leaves the worktree in
 * place and becomes a warning: the agent can work without them, or load them.
 */
async function initSubmodules(worktreePath: string, options: Pick<CreateWorktreeOptions, 'signal' | 'onStage'>): Promise<void> {
  const { signal, onStage } = options
  if (!existsSync(path.join(worktreePath, '.gitmodules'))) {
    onStage?.('submodules', { status: 'skipped' })
    return
  }
  onStage?.('submodules', { status: 'active' })
  try {
    await runAsync('git', ['submodule', 'update', '--init', '--recursive'], worktreePath, { signal, timeout: SUBMODULE_TIMEOUT_MS })
    onStage?.('submodules', { status: 'done' })
  } catch (e) {
    throwIfAborted(signal)
    const message = e instanceof Error ? e.message : String(e)
    log.warn('worktree_submodules_failed', { worktreePath, error: message })
    const reason = message.split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? 'git failed'
    onStage?.('submodules', { status: 'warning', detail: `Submodules not loaded: ${reason}`.slice(0, 200) })
  }
}

/** The checkout's own progress lines, `Updating files:  49% (1470/3000)`, as a stage update. */
function checkoutProgress(onStage: CreateWorktreeOptions['onStage']): (line: string) => void {
  return (line) => {
    const percent = progressPercent(line)
    if (percent !== null) onStage?.('checkout', { status: 'active', percent })
  }
}

export async function createWorktree(
  projectPath: string,
  baseBranch?: string,
  options: CreateWorktreeOptions = {},
): Promise<GitCheckout> {
  // The same four intervals this function has always timed for `dev.log`. When
  // it is called inside a turn's dispatch they are also spans, so a slow
  // dispatch names the git command that cost the time instead of one opaque
  // setup bar. Outside one, every call below is a pass-through.
  const startedAt = Date.now()
  throwIfAborted(options.signal)
  const targetBranchStartedAt = Date.now()
  const targetBranch = baseBranch || await dispatchStep<string>(
    'default_branch',
    { projectPath, fn: 'getDefaultBranch', file: 'worktree-manager.ts' },
    async (annotate) => {
      const resolved = await getDefaultBranch(projectPath)
      annotate({ defaultBranch: resolved })
      return resolved
    },
  )
  const targetBranchMs = Date.now() - targetBranchStartedAt
  throwIfAborted(options.signal)
  const startPointStartedAt = Date.now()
  const named = options.branch
  const { startPoint, refresh } = await worktreeStartPoint(projectPath, targetBranch, options)
  const startPointMs = Date.now() - startPointStartedAt
  options.onStage?.('checkout', { status: 'active' })
  let startCommit: string
  try {
    startCommit = await runAsync('git', ['rev-parse', '--verify', `${startPoint}^{commit}`], projectPath, { signal: options.signal })
  } catch (error) {
    throwIfAborted(options.signal)
    throw new Error(`Cannot create a worktree: ${startPoint} has no commit. Create an initial commit or select an existing branch.`, { cause: error })
  }
  // The project's naming, else the person's. A name that cannot be generated
  // keeps the temporary one, and any name gets a suffix when it is taken: a
  // static or custom template does not always hold a unique id.
  const [namer, checkoutConfig] = await Promise.all([
    resolveWorktreeBranchNamer(projectPath, options.naming),
    // Parallel checkout, one worker for each core, unless the person set their own.
    runAsync('git', ['config', '--get', 'checkout.workers'], projectPath).then(() => [], () => ['-c', 'checkout.workers=0']),
  ])
  const branch = await worktreeBranch(projectPath, options, namer)
  const worktreePath = options.worktreePath ?? worktreePathFor(projectPath, branch.replace(/\//g, '-'))

  log.info('worktree_creating', { branch, worktreePath, startPoint })
  const checkoutStartedAt = Date.now()
  // Reserving the branch is atomic: a collision fails before we own anything.
  throwIfAborted(options.signal)
  // Do not cancel the atomic reservation: observe its outcome before rollback.
  // A named new branch is reserved the same way, so a name that is taken fails here.
  if (!named?.exists) await runAsync('git', ['branch', branch, startCommit], projectPath)
  let branchCommit = startCommit
  try {
    // The rename from the title uses this naming, whatever either setting says by then.
    if (!named) {
      await captureWorktreeBranchNaming(projectPath, branch, namer.naming)
        .catch((error) => log.warn('worktree_naming_capture_failed', { branch, error: String(error) }))
    }
    throwIfAborted(options.signal)
    const checkoutArgs = [...checkoutConfig, 'worktree', 'add', worktreePath, branch]
    await dispatchStep<string>(
      'git_worktree_add',
      {
        argv: `git ${checkoutArgs.join(' ')}`,
        cwd: projectPath,
        branch,
        worktreePath,
        startPoint,
        fn: 'runAsync',
        file: 'worktree-manager.ts',
      },
      // No deadline: a large checkout or a slow post-checkout hook can take
      // minutes. Stop still cancels it through the signal.
      () => runStreamed(checkoutArgs, projectPath, {
        signal: options.signal,
        timeout: 0,
        env: GIT_PROGRESS_ENV,
        onStderrLine: checkoutProgress(options.onStage),
      }),
    )
    const checkoutMs = Date.now() - checkoutStartedAt
    // The base moved while the checkout ran. The new branch has no work yet,
    // so it moves too; only the changed files are written.
    const refreshStartedAt = Date.now()
    if (refresh && await refresh) {
      const latestCommit = await runAsync('git', ['rev-parse', '--verify', `${startPoint}^{commit}`], projectPath, { signal: options.signal })
      if (latestCommit !== startCommit) {
        await dispatchStep<string>(
          'start_point_refresh',
          { worktreePath, startPoint, fn: 'runAsync', file: 'worktree-manager.ts' },
          () => runStreamed([...checkoutConfig, 'reset', '--hard', latestCommit], worktreePath, {
            signal: options.signal,
            timeout: 0,
            env: GIT_PROGRESS_ENV,
            onStderrLine: checkoutProgress(options.onStage),
          }),
        )
        branchCommit = latestCommit
      }
    }
    const refreshMs = Date.now() - refreshStartedAt
    const copyStartedAt = Date.now()
    await dispatchStep<void>(
      'copy_included_files',
      { projectPath, worktreePath, fn: 'copyIncludedWorktreeFiles', file: 'worktree-manager.ts' },
      async (annotate) => {
        annotate({ copiedFileCount: await copyIncludedWorktreeFiles(projectPath, worktreePath, options.signal) })
      },
    )
    const copyMs = Date.now() - copyStartedAt
    throwIfAborted(options.signal)
    options.onStage?.('checkout', { status: 'done' })
    const submodulesStartedAt = Date.now()
    await dispatchStep<void>(
      'init_submodules',
      { worktreePath, fn: 'initSubmodules', file: 'worktree-manager.ts' },
      () => initSubmodules(worktreePath, options),
    )
    const submodulesMs = Date.now() - submodulesStartedAt

    log.info('worktree_create_completed', {
      branch,
      worktreePath,
      targetBranchMs,
      startPointMs,
      checkoutMs,
      refreshMs,
      copyMs,
      submodulesMs,
      totalMs: Date.now() - startedAt,
    })

    throwIfAborted(options.signal)
    return { branch, targetBranch, worktreePath, repoRoot: projectPath }
  } catch (error) {
    // This attempt owns the reserved branch. Never remove an unrelated path.
    try {
      const owned = listProjectWorktrees(projectPath).find((entry) =>
        entry.branch === branch && existsSync(worktreePath) && realpathSync(entry.path) === realpathSync(worktreePath),
      )
      if (owned) await runAsync('git', ['worktree', 'remove', '--force', worktreePath], projectPath)
      // An existing branch was never this attempt's to delete.
      if (!named?.exists && !listProjectWorktrees(projectPath).some((entry) => entry.branch === branch)) {
        await runAsync('git', ['update-ref', '-d', `refs/heads/${branch}`, branchCommit], projectPath)
      }
    } catch (cleanupError) {
      log.warn('worktree_setup_cleanup_failed', { worktreePath, branch, error: String(cleanupError) })
    }
    throw error
  }
}

/** Where a new worktree's branch starts. An existing branch is checked out as
 *  it is: it has no start point to fetch. */
function worktreeStartPoint(projectPath: string, targetBranch: string, options: CreateWorktreeOptions): Promise<WorktreeStartPoint> {
  if (options.branch?.exists) return Promise.resolve({ startPoint: options.branch.name })
  return dispatchStep<WorktreeStartPoint>(
    'start_point',
    { projectPath, targetBranch, fn: 'resolveWorktreeStartPoint', file: 'worktree-manager.ts' },
    async (annotate) => {
      const resolved = await resolveWorktreeStartPoint(projectPath, targetBranch, options)
      annotate({ startPoint: resolved.startPoint, fetchInBackground: !!resolved.refresh })
      return resolved
    },
  )
}

/** The new worktree's branch: the one the caller names, else a free name the naming makes. */
async function worktreeBranch(projectPath: string, options: CreateWorktreeOptions, namer: Awaited<ReturnType<typeof resolveWorktreeBranchNamer>>): Promise<string> {
  if (options.branch) return options.branch.name
  const branchId = randomBytes(4).toString('hex')
  const generatedBranch = options.generatedName ? generatedWorktreeBranchName(options.generatedName, namer, branchId) : null
  return availableBranchName(projectPath, generatedBranch ?? initialWorktreeBranchName(namer, branchId))
}

/**
 * The first of `branch`, `branch-2`, `branch-3`… that git can create. A ref is
 * a file, so a branch also blocks every name below it: with a branch `solus`,
 * no `solus/<x>` can exist. Then the name is flattened to `solus-<x>`.
 */
async function availableBranchName(cwd: string, branch: string): Promise<string> {
  return freeBranchName(await localBranchNames(cwd), branch)
}

/** The local branches of a repository. */
export async function localBranchNames(cwd: string): Promise<string[]> {
  // Full refnames: `:short` turns ambiguous names into `heads/<name>`.
  return (await runAsync('git', ['for-each-ref', '--format=%(refname)', 'refs/heads/'], cwd))
    .split('\n').filter(Boolean).map((ref) => ref.slice('refs/heads/'.length))
}

/**
 * `availableBranchName` against a given list of branches. A task folder gives
 * the branches of all its repositories, so one name is free in each of them.
 */
export function freeBranchName(branches: readonly string[], branch: string): string {
  const blocks = (existing: string, candidate: string) =>
    existing === candidate || existing.startsWith(`${candidate}/`) || candidate.startsWith(`${existing}/`)
  const base = branches.some((existing) => branch.startsWith(`${existing}/`)) ? branch.replace(/\//g, '-') : branch
  for (let suffix = 1; suffix <= 100; suffix++) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`
    if (!branches.some((existing) => blocks(existing, candidate))) return candidate
  }
  throw new Error(`No free branch name for ${branch}`)
}

/**
 * Give a worktree's temporary branch its generated name. Returns the new
 * branch, or null when the branch is no longer the worktree's temporary one:
 * someone switched, renamed, or pushed it, and that choice wins.
 */
export async function renameWorktreeBranch(
  worktreePath: string,
  temporaryBranch: string,
  generatedName: string,
): Promise<string | null> {
  const namer = await capturedWorktreeBranchNamer(worktreePath, temporaryBranch) ?? await resolveWorktreeBranchNamer(worktreePath, undefined)
  const branchId = temporaryWorktreeBranchId(temporaryBranch, namer)
  if (!branchId) return null
  const target = generatedWorktreeBranchName(generatedName, namer, branchId)
  if (!target) return null
  if (await getWorkingBranch(worktreePath) !== temporaryBranch) return null
  const hasUpstream = await runAsync('git', ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], worktreePath)
    .then(() => true, () => false)
  if (hasUpstream) return null
  const branch = await availableBranchName(worktreePath, target)
  await runAsync('git', ['branch', '-m', temporaryBranch, branch], worktreePath)
  return branch
}

/** Returns how many files were copied — the one fact that explains why this
 *  step took the time it did. */
async function copyIncludedWorktreeFiles(
  projectPath: string,
  worktreePath: string,
  signal?: AbortSignal,
): Promise<number> {
  throwIfAborted(signal)
  const matchedFiles = await worktreeIncludedPaths(projectPath, signal)

  let copied = 0
  for (const relativePath of matchedFiles) {
    throwIfAborted(signal)
    const source = path.join(projectPath, relativePath)
    const target = path.join(worktreePath, relativePath)
    if (!(await fsStat(source)).isFile()) continue

    await mkdir(path.dirname(target), { recursive: true })
    await copyFile(source, target)
    copied += 1
  }
  return copied
}

/** A full unified diff can be enormous; cap the buffer and treat an oversized diff
 *  as empty (status + --stat still inform the message) rather than throwing. */
async function safeCommitDiff(args: string[], cwd: string): Promise<string> {
  try {
    return await runAsync('git', args, cwd, { maxBuffer: MAX_COMMIT_DIFF_BYTES })
  } catch (err) {
    if (err instanceof GitProcessError && err.reason === 'output-limit') return ''
    throw err
  }
}

export async function buildCommitMessagePrompt(cwd: string): Promise<string> {
  const status = await runAsync('git', ['status', '--porcelain'], cwd)
  const stat = await runAsync('git', ['diff', '--stat'], cwd)
  const stagedStat = await runAsync('git', ['diff', '--cached', '--stat'], cwd)
  const diff = [
    await safeCommitDiff(['diff', '--no-ext-diff', '--unified=3'], cwd),
    await safeCommitDiff(['diff', '--cached', '--no-ext-diff', '--unified=3'], cwd),
  ].filter(Boolean).join('\n\n').slice(0, MAX_COMMIT_DIFF_CHARS)

  return [
    COMMIT_MESSAGE_SYSTEM_PROMPT,
    '',
    'Git status:',
    status || '(clean)',
    '',
    'Diff stat:',
    [stat, stagedStat].filter(Boolean).join('\n') || '(none)',
    '',
    'Diff:',
    diff || '(none)',
  ].join('\n')
}

/** Removing a new `.gitignore` shows the files it hid, so one `git clean` pass
 *  is not enough. A chain of them needs one pass for each. Reads the untracked
 *  list, not the output of `git clean`, which also names what it skips. False
 *  when files still change after the last pass. */
async function cleanUntrackedFiles(cwd: string): Promise<boolean> {
  const untrackedFiles = () => runAsync('git', ['ls-files', '--others', '--exclude-standard'], cwd)
  let before = await untrackedFiles()
  for (let pass = 0; pass < MAX_CLEAN_PASSES; pass++) {
    await runAsync('git', ['clean', '-fd'], cwd)
    const after = await untrackedFiles()
    if (after === before) return true
    before = after
  }
  return false
}

/** Throw away everything uncommitted: tracked files back to HEAD, untracked
 *  files removed. `clean` stays off `-x` so ignored build output and installed
 *  dependencies survive — this discards work, not the checkout. */
export async function discardChanges(
  gitContext: GitCheckout,
  workingDirectory: string,
): Promise<GitDiscardResult> {
  const cwd = gitContext.worktreePath || workingDirectory

  try {
    const status = await runAsync('git', ['status', '--porcelain'], cwd)
    const discarded = status ? status.split('\n').filter(Boolean).length : 0
    if (discarded === 0) return { success: true, discarded: 0 }
    await runAsync('git', ['reset', '--hard', 'HEAD'], cwd)
    if (!(await cleanUntrackedFiles(cwd))) {
      return { success: false, discarded: 0, error: 'Some untracked files could not be removed.' }
    }
    log.info('uncommitted_changes_discarded', { discarded, cwd })
    return { success: true, discarded }
  } catch (e: any) {
    return { success: false, discarded: 0, error: String(e.message || e) }
  }
}

export async function syncWithOrigin(
  gitContext: GitCheckout,
  workingDirectory: string,
): Promise<GitSyncResult> {
  const cwd = gitContext.worktreePath || workingDirectory

  try {
    if (gitContext.worktreePath) {
      await runAsync('git', ['pull', '--no-edit', 'origin', gitContext.targetBranch], cwd)
      log.info('worktree_synced_with_origin', { targetBranch: gitContext.targetBranch })
    } else {
      await runAsync('git', ['pull', '--no-edit'], cwd)
      log.info('checkout_synced_with_origin', { branch: gitContext.branch })
    }

    return { success: true, outcome: 'synced' }
  } catch (e: any) {
    const conflicted = await runAsync('git', ['diff', '--name-only', '--diff-filter=U'], cwd).catch(() => '')
    return { success: false, outcome: conflicted ? 'conflicted' : 'failed', error: String(e.message || e) }
  }
}

const EXISTING_PR_TTL_MS = 60_000
interface ExistingPrLookup {
  at: number
  url: Promise<string | null>
  resolved?: string
}
const existingPrCache = new Map<string, ExistingPrLookup>()

function existingPrKey(branch: string, cwd: string) {
  return `${currentIdentity('a pull request lookup').cacheKey}\0${cwd}\0${branch}`
}

/** A header can show a known PR without starting or waiting for a network call. */
export function cachedExistingPR(branch: string, cwd: string): string | undefined {
  const cached = existingPrCache.get(existingPrKey(branch, cwd))
  return cached && Date.now() - cached.at < EXISTING_PR_TTL_MS ? cached.resolved : undefined
}

/**
 * Which pull request this branch has, if any.
 *
 * Asked of the provider rather than of `gh` directly: the provider answers
 * through the same API with the first credential that can see the repository,
 * including the gh credential, so this is one question with one answer instead
 * of a third implementation beside the index and the task's own links.
 */
async function queryExistingPR(branch: string, cwd: string): Promise<string | null> {
  try {
    // The provider registry stays lazy: it pulls in every code-host client and
    // only a branch that already has a pull request needs one.
    const { codeHostFor, pullRequestForHead, pushHeadFor } = await import('../prs/code-host')
    const host = await codeHostFor(cwd)
    if (!host) return null
    return (await pullRequestForHead(host, await pushHeadFor(host, cwd, branch)))?.url ?? null
  } catch {
    return null
  }
}

/** Pull request discovery is a network call used by detailed status consumers. TTL-cache
 *  the result per (cwd, branch, acting identity) for both hits and misses, and share
 *  the in-flight promise so multiple visible clients of one person collapse to a
 *  single read. Another person asks with their own connection (plans/019). */
export function getExistingPR(branch: string, cwd: string, bypassCache = false): Promise<string | null> {
  const key = existingPrKey(branch, cwd)
  if (bypassCache) existingPrCache.delete(key)
  const cached = existingPrCache.get(key)
  if (cached && Date.now() - cached.at < EXISTING_PR_TTL_MS) return cached.url
  const url = queryExistingPR(branch, cwd)
  const entry: ExistingPrLookup = { at: Date.now(), url }
  existingPrCache.set(key, entry)
  void url.then(value => { if (value) entry.resolved = value })
  return url
}

export async function restoreWorktree(worktreePath: string): Promise<GitCheckout | null> {
  if (!isSolusWorktreePath(worktreePath)) return null

  try {
    const branch = await getWorkingBranch(worktreePath)
    if (!branch) return null

    // The path of a worktree in a task folder does not name its repository: Git does.
    const projectPath = isTaskFolderPath(worktreePath)
      ? path.dirname(gitOutputPath(worktreePath, await runAsync('git', ['rev-parse', '--git-common-dir'], worktreePath)))
      : worktreeProjectRoot(worktreePath)
    const targetBranch = await getDefaultBranchLocal(projectPath)
    log.info('worktree_restored', { branch, worktreePath })
    return { branch, targetBranch, worktreePath, repoRoot: projectPath }
  } catch (e) {
    log.error('worktree_restore_failed', { worktreePath, error: e instanceof Error ? e.message : String(e) })
    return null
  }
}

/** Make a Solus worktree again after its folder was deleted, so the session's
 *  next turn starts instead of failing. A branch that still exists comes back
 *  with its commits. A deleted branch that was pushed comes back from its
 *  selected remote-tracking tip and tracks it. Otherwise it is made again from the
 *  branch the project folder is on now, the cached remote default branch, or
 *  a detached HEAD; its earlier commits are not restored. The error names the
 *  branch and path, not git's output, which goes to the log. */
export async function recreateMissingWorktree(checkout: GitCheckout): Promise<GitCheckout> {
  const { repoRoot, branch, worktreePath } = checkout
  // A task folder puts back its own worktrees (`restoreTaskFolder`): this function makes only a worktree inside its repository.
  if (!worktreePath || !branch || !isSolusWorktreePath(worktreePath) || isTaskFolderPath(worktreePath) || !existsSync(repoRoot)) {
    throw new Error(`The working directory ${worktreePath ?? repoRoot} no longer exists. Its worktree was probably removed; start a new session.`)
  }
  await checkOutMissingWorktree(repoRoot, branch, worktreePath)
  return checkout
}

/**
 * The checkout of `recreateMissingWorktree`, for a caller that already knows
 * that `worktreePath` is a place of its own: a worktree of a task folder is
 * not inside its repository.
 */
export async function checkOutMissingWorktree(repoRoot: string, branch: string, worktreePath: string): Promise<void> {
  const recreateFailed = (error: Error): never => {
    log.error('worktree_recreate_failed', { worktreePath, branch, error: error.message })
    throw new Error(`Could not recreate the worktree for branch '${branch}' at ${worktreePath}.`)
  }
  const gitOrFail = (args: string[]) => runAsync('git', args, repoRoot).catch(recreateFailed)
  const refExists = (ref: string) => runAsync('git', ['show-ref', '--verify', '--quiet', ref], repoRoot)
    .then(() => true, () => false)
  await gitOrFail(['worktree', 'prune'])
  let baseRef: string | null = null
  if (await refExists(`refs/heads/${branch}`)) {
    await gitOrFail(['worktree', 'add', worktreePath, branch])
  } else {
    baseRef = await findPublishedWorktreeRef(repoRoot, branch).catch(recreateFailed)
    if (baseRef) {
      await gitOrFail(['worktree', 'add', '--track', '-b', branch, worktreePath, baseRef])
    } else {
      const currentBranch = await getWorkingBranch(repoRoot)
      const remoteDefault = currentBranch
        ? null
        : await runAsync('git', ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], repoRoot).catch(() => null)
      baseRef = currentBranch ? `refs/heads/${currentBranch}` : remoteDefault || 'HEAD'
      await gitOrFail(['worktree', 'add', '--no-track', '-b', branch, worktreePath, baseRef])
    }
  }
  log.info('worktree_recreated', { worktreePath, branch, baseRef })
}

export function listBranches(projectPath: string, options: { remoteOnly?: boolean } = {}): string[] {
  try {
    const output = git(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], projectPath)
    const branches = new Set<string>()
    for (const ref of output.split('\n').filter(Boolean)) {
      if (ref.startsWith('refs/heads/')) {
        if (!options.remoteOnly) branches.add(ref.slice('refs/heads/'.length))
        continue
      }
      if (!ref.startsWith('refs/remotes/')) continue
      const remoteBranch = ref.slice('refs/remotes/'.length)
      if (remoteBranch.endsWith('/HEAD')) continue
      branches.add(remoteBranch.replace(/^[^/]+\//, ''))
    }
    return Array.from(branches)
  } catch {
    return []
  }
}

/**
 * Every branch, most recently active first. A branch is active when it gets a
 * commit or when this checkout moves onto it, so a branch you only looked at
 * still rises. A remote branch with a local twin is one entry. A local branch
 * says whether this checkout is on it, or which other worktree has it.
 */
export async function listBranchRefs(projectPath: string, options: { remoteOnly?: boolean } = {}): Promise<BranchRef[]> {
  const [refsOutput, reflogOutput] = await Promise.all([
    runAsync('git', ['for-each-ref', '--format=%(refname)%09%(committerdate:unix)%09%(symref)%09%(HEAD)%09%(worktreepath)', 'refs/heads', 'refs/remotes'], projectPath).catch(() => ''),
    runAsync('git', ['reflog', '--date=unix', '--format=%gd%x09%gs', '-n', '500'], projectPath).catch(() => ''),
  ])
  const byName = new Map<string, BranchRef>()
  let defaultBranch: string | null = null
  for (const line of refsOutput.split('\n').filter(Boolean)) {
    // The worktree path is last: a path may hold a tab.
    const [ref, seconds, symref, head, ...worktreePathParts] = line.split('\t')
    const activeAt = Number(seconds) * 1000 || 0
    if (ref.startsWith('refs/heads/')) {
      if (options.remoteOnly) continue
      const name = ref.slice('refs/heads/'.length)
      const known = byName.get(name)
      // `%(HEAD)` marks the branch of the worktree git runs in.
      const current = head === '*'
      const entry: BranchRef = { name, activeAt: Math.max(activeAt, known?.activeAt ?? 0), remoteOnly: false, isDefault: false, current }
      const worktreePath = worktreePathParts.join('\t')
      if (worktreePath && !current) entry.worktreePath = worktreePath
      byName.set(name, entry)
      continue
    }
    const remoteBranch = ref.slice('refs/remotes/'.length)
    const remote = remoteBranch.split('/')[0]
    if (remoteBranch.endsWith('/HEAD')) {
      if (symref && (remote === 'origin' || !defaultBranch)) defaultBranch = symref.slice(`refs/remotes/${remote}/`.length)
      continue
    }
    const name = remoteBranch.slice(remote.length + 1)
    const known = byName.get(name)
    if (known) known.activeAt = Math.max(known.activeAt, activeAt)
    else byName.set(name, { name, activeAt, remoteOnly: true, isDefault: false, current: false })
  }
  // `HEAD@{<seconds>}\tcheckout: moving from <a> to <b>`
  for (const line of reflogOutput.split('\n')) {
    const match = /^HEAD@\{(\d+)\}\tcheckout: moving from .+ to (.+)$/.exec(line)
    const entry = match && byName.get(match[2])
    if (entry) entry.activeAt = Math.max(entry.activeAt, Number(match[1]) * 1000)
  }
  const defaultEntry = defaultBranch ? byName.get(defaultBranch) : undefined
  if (defaultEntry) defaultEntry.isDefault = true
  return [...byName.values()].sort((a, b) => b.activeAt - a.activeAt || a.name.localeCompare(b.name))
}

export interface PrWorktree {
  worktreePath: string
  /** The PR head branch for same-repository PRs; a local review branch for forks. */
  branch: string
  /** merge-base(base, head) — diff base + companion episode base. */
  baseSha: string
  /** PR head commit now checked out — the comment anchor. */
  headSha: string
  /** Whether an existing deterministic PR checkout supplied the result. */
  reused: boolean
}

export interface PrCheckoutSource {
  headRef: string
  isFork: boolean
}

/**
 * Fetch a PR's head and report the merge-base the diff/companion anchor to.
 * Same-repository PRs use their real head branch so agent commits update the PR
 * instead of creating a parallel `solus/pr-N` branch. If that branch is already
 * checked out, that checkout is the source of truth and is reused. Fork PRs stay
 * on a local review-only branch because the current repository cannot own their
 * contributor branch. Clean reused checkouts are fast-forwarded. Dirty or
 * locally advanced checkouts are reused as-is and skip synchronization.
 */
export async function fetchAndCheckoutPr(
  projectPath: string,
  prNumber: number,
  baseRef: string,
  source: PrCheckoutSource & { diffBaseSha?: string },
): Promise<PrWorktree> {
  const { branch, headSha } = await fetchPrHead(projectPath, prNumber, source)
  const worktreePath = worktreePathFor(projectPath, `pr-${prNumber}`)

  const worktrees = listProjectWorktrees(projectPath)
  const existing = worktrees.find((worktree) => worktree.branch === branch)
    ?? worktrees.find((worktree) => worktree.path === worktreePath)
  // A previous or concurrent open may have already created the checkout without
  // it appearing in `git worktree list` yet. The PR path is deterministic, so an
  // existing directory is already the requested outcome; do not fail by trying
  // to add the same worktree again.
  const existingWorktreePath = existing?.path ?? (existsSync(worktreePath) ? worktreePath : null)
  let resolvedBranch = branch
  let syncSkipped = false
  if (existingWorktreePath) {
    log.info('pr_worktree_reused', { branch, worktreePath: existingWorktreePath })
    const status = await runAsync('git', ['status', '--porcelain'], existingWorktreePath)
    const existingBranch = await getWorkingBranch(existingWorktreePath)
    const existingHead = await runAsync('git', ['rev-parse', 'HEAD'], existingWorktreePath)
    resolvedBranch = existingBranch ?? branch
    // The checkout is the user's source of truth once it contains work. Do not
    // block Ask Solus and do not mutate it merely to match the remote PR head.
    if (status) {
      syncSkipped = true
    } else if (existingBranch !== branch) {
      if (existingHead !== headSha) syncSkipped = true
      const branchExists = await runAsync('git', ['rev-parse', '--verify', `refs/heads/${branch}`], projectPath).then(
        () => true,
        () => false,
      )
      if (!syncSkipped && branchExists) {
        const branchHead = await runAsync('git', ['rev-parse', `refs/heads/${branch}`], projectPath)
        if (branchHead !== headSha) {
          const canFastForward = await runAsync('git', ['merge-base', '--is-ancestor', branchHead, headSha], projectPath).then(
            () => true,
            () => false,
          )
          if (canFastForward) await runAsync('git', ['branch', '-f', branch, headSha], projectPath)
          else syncSkipped = true
        }
        if (!syncSkipped) await runAsync('git', ['checkout', branch], existingWorktreePath)
      } else if (!syncSkipped) {
        await runAsync('git', ['checkout', '-b', branch, headSha], existingWorktreePath)
      }
      if (!syncSkipped) resolvedBranch = branch
    } else {
      if (existingHead !== headSha) {
        const canFastForward = await runAsync('git', ['merge-base', '--is-ancestor', existingHead, headSha], projectPath).then(
          () => true,
          () => false,
        )
        if (canFastForward) await runAsync('git', ['merge', '--ff-only', 'FETCH_HEAD'], existingWorktreePath)
        else syncSkipped = true
      }
    }
    if (syncSkipped) {
      log.info('pr_worktree_sync_skipped', {
        branch: resolvedBranch,
        hasUncommittedChanges: !!status,
        prNumber,
        worktreePath: existingWorktreePath,
      })
    }
  } else {
    log.info('pr_worktree_creating', { branch, worktreePath })
    const branchExists = await runAsync('git', ['rev-parse', '--verify', `refs/heads/${branch}`], projectPath).then(
      () => true,
      () => false,
    )
    try {
      if (branchExists) {
        await runAsync('git', ['worktree', 'add', worktreePath, branch], projectPath)
        await runAsync('git', ['merge', '--ff-only', 'FETCH_HEAD'], worktreePath).catch(() => {})
      } else {
        await runAsync('git', ['worktree', 'add', '-b', branch, worktreePath, 'FETCH_HEAD'], projectPath)
      }
    } catch (error) {
      // Another open can win between the existence check and `worktree add`.
      // Once the deterministic path exists, creation has reached the desired state.
      if (!existsSync(worktreePath)) throw error
    }
    await copyIncludedWorktreeFiles(projectPath, worktreePath)
  }

  const resolvedWorktreePath = existingWorktreePath ?? worktreePath
  const checkedOutHead = await runAsync('git', ['rev-parse', 'HEAD'], resolvedWorktreePath)
  if (!syncSkipped && checkedOutHead !== headSha) {
    throw new Error(`The existing checkout for PR #${prNumber} has local commits. They were left untouched.`)
  }

  let baseSha = source.diffBaseSha
  if (baseSha) {
    // The provider's diff base is exact, and also valid where local history
    // cannot establish the divergence point: a single-branch clone, or a shallow
    // one a developer made. Only a repository that is already shallow is kept
    // shallow; a full-history clone is never given a shallow boundary.
    if (!await gitCommitExists(projectPath, baseSha)) {
      const isShallow = await runAsync('git', ['rev-parse', '--is-shallow-repository'], projectPath) === 'true'
      await runAsync('git', ['fetch', ...(isShallow ? ['--depth=1'] : []), 'origin', baseSha], projectPath)
    }
    baseSha = await runAsync('git', ['rev-parse', '--verify', `${baseSha}^{commit}`], projectPath)
  } else {
    await runAsync('git', ['fetch', 'origin', baseRef], projectPath).catch(() => {})
    // Without a base the review would compare the head with itself and show no changes.
    baseSha = await runAsync('git', ['merge-base', headSha, `origin/${baseRef}`], projectPath).catch((error) => {
      throw new Error(`Could not find where PR #${prNumber} branches from ${baseRef}. ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  return { worktreePath: resolvedWorktreePath, branch: resolvedBranch, baseSha, headSha, reused: !!existingWorktreePath }
}

/** One entry of `git worktree list --porcelain`. `branch` is null for a detached HEAD. */
export interface ListedWorktree {
  path: string
  branch: string | null
  isBare: boolean
}

export function parseWorktreeList(projectPath: string, output: string): ListedWorktree[] {
  const entries: ListedWorktree[] = []
  let current: ListedWorktree | null = null
  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) entries.push(current)
      current = { path: gitOutputPath(projectPath, line.slice(9)), branch: null, isBare: false }
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice(7).replace('refs/heads/', '')
    } else if (current && line === 'bare') {
      current.isBare = true
    } else if (line === '') {
      if (current) entries.push(current)
      current = null
    }
  }
  if (current) entries.push(current)
  return entries
}

export function listProjectWorktrees(projectPath: string): WorktreeEntry[] {
  try {
    return parseWorktreeList(projectPath, git(['worktree', 'list', '--porcelain'], projectPath))
      .filter((e): e is ListedWorktree & { branch: string } => !e.isBare && !!e.branch && existsSync(e.path))
      .map(e => {
        let lastModified: number | undefined
        try { lastModified = statSync(e.path).mtimeMs } catch { /* ignore */ }
        return { path: e.path, branch: e.branch, lastModified }
      })
      .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0))
  } catch {
    return []
  }
}
