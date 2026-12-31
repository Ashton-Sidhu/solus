import { randomBytes } from 'crypto'
import { existsSync, realpathSync } from 'fs'
import { copyFile, mkdir, stat as fsStat } from 'fs/promises'
import path from 'path'
import { isTaskFolderPath } from '@solus/contracts/projects'
import { isSolusWorktreePath, type BranchRef, type GitCheckout, type GitDiscardResult, type GitSyncResult, type WorktreeEntry } from '@solus/contracts/types'
import { createLogger } from '../logger'
import { dispatchStep } from '../execution/observability/session-emitter'
import { gitCommitExists, gitIsAncestor, gitOutputPath, runAsync, runStreamed } from './exec'
import { GitProcessError } from './git-process'
import { gitName } from './git-name'
import { progressPercent } from '../execution/sessions/dispatch-repository'
import type { StatusCardStep, StatusCardStepStatus } from '@solus/contracts/types'
import type { WORKTREE_SETUP_STEPS } from '@solus/contracts/setup-card'
import { currentIdentity } from '../connection-credentials/acting-scope'
import { generatedWorktreeBranchName, initialWorktreeBranchName, temporaryWorktreeBranchId, type WorktreeBranchNaming } from '@solus/contracts/worktree-branch-naming'
import { captureWorktreeBranchNaming, capturedWorktreeBranchNamer, resolveWorktreeBranchNamer } from './worktree-branch-name'
import { worktreePathFor } from './worktree-path'
import { worktreeIncludedPaths } from './worktree-include'
import { findPublishedWorktreeRef } from './worktree-recovery'

const log = createLogger('WorktreeManager', 'worktree-manager.ts')

const MAX_COMMIT_DIFF_CHARS = 20_000
const MAX_CLEAN_PASSES = 4
const MAX_COMMIT_DIFF_BYTES = 2_000_000

export const COMMIT_MESSAGE_SYSTEM_PROMPT = [
  'You write concise git commit messages.',
  'Return exactly one commit subject line and nothing else.',
  'Do not include any reasoning, preamble, explanation, or restatement of the task — output only the subject line.',
  'Use conventional commit style when the change clearly fits.',
  'Keep it under 72 characters.',
  'Do not wrap the response in quotes or markdown.',
].join('\n')

export function getHeadCommit(cwd: string): Promise<string | null> {
  return runAsync('git', ['rev-parse', 'HEAD'], cwd).then((sha) => sha, () => null)
}




const defaultBranchCache = new Map<string, string | Promise<string>>()

async function resolveDefaultBranch(cwd: string): Promise<string> {
  try {
    const ref = await runAsync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', '--short'], cwd)
    return ref.replace('origin/', '')
  } catch {}
  try {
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



const LOCAL_FALLBACK_TTL_MS = 30_000
const localFallbackCache = new Map<string, { branch: string; expiresAt: number }>()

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

export type WorktreeSetupStage = (typeof WORKTREE_SETUP_STEPS)[number]['id']

export interface WorktreeStageUpdate extends Pick<StatusCardStep, 'percent' | 'detail'> {
  status: Exclude<StatusCardStepStatus, 'pending'>
}

const GIT_PROGRESS_ENV: NodeJS.ProcessEnv = { GIT_PROGRESS_DELAY: '0' }
const SUBMODULE_TIMEOUT_MS = 10 * 60_000

export interface CreateWorktreeOptions {
  signal?: AbortSignal
  onStage?: (stage: WorktreeSetupStage, update: WorktreeStageUpdate) => void
  generatedName?: string | null
  naming?: WorktreeBranchNaming
  branch?: { name: string; exists: boolean }
  worktreePath?: string
}

async function otherWorktreeHoldingBranch(projectPath: string, branch: string): Promise<WorktreeEntry | undefined> {
  const projectRealPath = realpathSync(projectPath)
  return (await listProjectWorktrees(projectPath)).find((worktree) => {
    if (worktree.branch !== branch) return false
    try {
      return realpathSync(worktree.path) !== projectRealPath
    } catch {
      return false
    }
  })
}

async function losesCommitsAt(projectPath: string, branch: string, headSha: string): Promise<boolean> {
  const ref = `refs/heads/${branch}`
  return await gitCommitExists(projectPath, ref) && !await gitIsAncestor(projectPath, ref, headSha)
}

/** The branch a restored session works on. It is not `branch` when that one is checked out in the project folder or has commits that `headSha` does not contain. */
export async function restoredSessionBranch(projectPath: string, sessionId: string, branch: string, headSha: string): Promise<string> {
  const sessionBranch = `solus/session-${sessionId}`
  const isFree = async (name: string) =>
    !!await otherWorktreeHoldingBranch(projectPath, name) || !await losesCommitsAt(projectPath, name, headSha)
  const mainBranch = await getWorkingBranch(projectPath)
  if (mainBranch !== branch && await isFree(branch)) return branch
  return await isFree(sessionBranch) ? sessionBranch : `${sessionBranch}-${randomBytes(4).toString('hex')}`
}

export async function createRestoredSessionWorktree(
  projectPath: string, sessionId: string, branch: string, headSha: string, occupiedPath?: string, signal?: AbortSignal,
): Promise<GitCheckout> {
  branch = await restoredSessionBranch(projectPath, sessionId, branch, headSha)
  const holder = await otherWorktreeHoldingBranch(projectPath, branch)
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

export function prCheckoutBranch(prNumber: number, source: PrCheckoutSource): string {
  return source.isFork ? `solus/pr-${prNumber}` : gitName(source.headRef)
}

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

function pushedCopyBranch(branch: string, attempt: number): string {
  return `solus/pushed${attempt === 1 ? '' : `-${attempt}`}/${branch}`
}

export async function ensureBranchWorktree(
  projectPath: string,
  branch: string,
  onNote?: (note: string) => void,
): Promise<GitCheckout> {
  await runAsync('git', ['check-ref-format', '--branch', branch], projectPath)
  const existing = await otherWorktreeHoldingBranch(projectPath, branch)
  if (existing) {
    return {
      repoRoot: projectPath,
      branch,
      targetBranch: branch,
      worktreePath: existing.path,
    }
  }

  if (await getWorkingBranch(projectPath) === branch) {
    return { repoRoot: projectPath, branch, targetBranch: branch }
  }

  const remoteRef = `origin/${branch}`
  await runAsync('git', ['fetch', 'origin', branch], projectPath)
  await runAsync('git', ['rev-parse', '--verify', remoteRef], projectPath)

  let workBranch = branch
  for (let attempt = 1; ; attempt++) {
    const localRef = `refs/heads/${workBranch}`
    if (!await gitCommitExists(projectPath, localRef)) break
    if (workBranch !== branch) {
      const holder = await otherWorktreeHoldingBranch(projectPath, workBranch)
      if (holder) {
        onNote?.(divergedNote(branch, workBranch))
        return { repoRoot: projectPath, branch: workBranch, targetBranch: branch, worktreePath: holder.path }
      }
    }
    if (await gitIsAncestor(projectPath, localRef, remoteRef)) {
      await runAsync('git', ['branch', '--force', ...workBranch === branch ? [] : ['--no-track'], workBranch, remoteRef], projectPath)
      break
    }
    if (await gitIsAncestor(projectPath, remoteRef, localRef)) {
      onNote?.(`${workBranch} has commits on this host that are not on ${remoteRef}. The session continues from them.`)
      break
    }
    workBranch = pushedCopyBranch(branch, attempt)
  }

  const worktreePath = worktreePathFor(projectPath, workBranch.replace(/\//g, '-'))
  if (await gitCommitExists(projectPath, `refs/heads/${workBranch}`)) {
    await runAsync('git', ['worktree', 'add', worktreePath, workBranch], projectPath)
  } else {
    await runAsync('git', ['worktree', 'add', workBranch === branch ? '--track' : '--no-track', '-b', workBranch, worktreePath, remoteRef], projectPath)
  }
  await copyIncludedWorktreeFiles(projectPath, worktreePath)
  if (workBranch !== branch) onNote?.(divergedNote(branch, workBranch))
  log.info('dispatch_branch_worktree_ready', { branch: workBranch, worktreePath, remoteRef })
  return { repoRoot: projectPath, branch: workBranch, targetBranch: branch, worktreePath }
}

function divergedNote(branch: string, workBranch: string): string {
  return `${branch} on this host and origin/${branch} have different commits. ${branch} stays as it is, and the session works on ${workBranch}, which starts from origin/${branch}.`
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError(signal)
}

function abortError(signal?: AbortSignal): Error {
  return signal?.reason instanceof Error ? signal.reason : new Error('Interrupted')
}

interface WorktreeStartPoint {
  startPoint: string
  refresh?: Promise<boolean>
}

export const COMMIT_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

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

async function isLocalOnlyBranch(projectPath: string, branch: string, signal: AbortSignal | undefined): Promise<boolean> {
  if (!await gitCommitExists(projectPath, `refs/heads/${branch}`)) return false
  return runAsync('git', ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], projectPath, { signal })
    .then((heads) => heads === '', () => false)
}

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

function checkoutProgress(onStage: CreateWorktreeOptions['onStage']): (line: string) => void {
  return (line) => {
    const percent = progressPercent(line)
    if (percent !== null) onStage?.('checkout', { status: 'active', percent })
  }
}

// One checkout already uses every core. More than two at once slow each other down so much
// that the whole batch finishes later than it would in line.
const MAX_CHECKOUTS = 2
let runningCheckouts = 0
const waitingCheckouts: Array<() => void> = []

function checkoutSlot(signal: AbortSignal | undefined): Promise<void> {
  throwIfAborted(signal)
  if (runningCheckouts < MAX_CHECKOUTS) {
    runningCheckouts++
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener('abort', leave)
      resolve()
    }
    const leave = () => {
      waitingCheckouts.splice(waitingCheckouts.indexOf(start), 1)
      reject(abortError(signal))
    }
    waitingCheckouts.push(start)
    signal?.addEventListener('abort', leave, { once: true })
  })
}

async function inCheckoutQueue<T>(signal: AbortSignal | undefined, checkout: () => Promise<T>): Promise<T> {
  await checkoutSlot(signal)
  try {
    throwIfAborted(signal)
    return await checkout()
  } finally {
    const next = waitingCheckouts.shift()
    if (next) next()
    else runningCheckouts--
  }
}

export async function createWorktree(
  projectPath: string,
  baseBranch?: string,
  options: CreateWorktreeOptions = {},
): Promise<GitCheckout> {
  const startedAt = Date.now()
  throwIfAborted(options.signal)
  const targetBranchStartedAt = Date.now()
  const targetBranch = gitName(baseBranch || await dispatchStep<string>(
    'default_branch',
    { projectPath, fn: 'getDefaultBranch', file: 'worktree-manager.ts' },
    async (annotate) => {
      const resolved = await getDefaultBranch(projectPath)
      annotate({ defaultBranch: resolved })
      return resolved
    },
  ))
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
  const [namer, checkoutConfig] = await Promise.all([
    resolveWorktreeBranchNamer(projectPath, options.naming),
    runAsync('git', ['config', '--get', 'checkout.workers'], projectPath).then(() => [], () => ['-c', 'checkout.workers=0']),
  ])
  const branch = await worktreeBranch(projectPath, options, namer)
  const worktreePath = options.worktreePath ?? worktreePathFor(projectPath, branch.replace(/\//g, '-'))

  log.info('worktree_creating', { branch, worktreePath, startPoint })
  const checkoutStartedAt = Date.now()
  throwIfAborted(options.signal)
  if (!named?.exists) await runAsync('git', ['branch', branch, startCommit], projectPath)
  let branchCommit = startCommit
  try {
    if (!named) {
      await captureWorktreeBranchNaming(projectPath, branch, namer.naming)
        .catch((error) => log.warn('worktree_naming_capture_failed', { branch, error: String(error) }))
    }
    throwIfAborted(options.signal)
    const checkoutArgs = [...checkoutConfig, 'worktree', 'add', worktreePath, branch]
    await inCheckoutQueue(options.signal, () => dispatchStep<string>(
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
      () => runStreamed(checkoutArgs, projectPath, {
        signal: options.signal,
        timeout: 0,
        env: GIT_PROGRESS_ENV,
        onStderrLine: checkoutProgress(options.onStage),
      }),
    ))
    const checkoutMs = Date.now() - checkoutStartedAt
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
    try {
      const owned = (await listProjectWorktrees(projectPath)).find((entry) =>
        entry.branch === branch && existsSync(worktreePath) && realpathSync(entry.path) === realpathSync(worktreePath),
      )
      if (owned) await runAsync('git', ['worktree', 'remove', '--force', worktreePath], projectPath)
      if (!named?.exists && !(await listProjectWorktrees(projectPath)).some((entry) => entry.branch === branch)) {
        await runAsync('git', ['update-ref', '-d', `refs/heads/${branch}`, branchCommit], projectPath)
      }
    } catch (cleanupError) {
      log.warn('worktree_setup_cleanup_failed', { worktreePath, branch, error: String(cleanupError) })
    }
    throw error
  }
}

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

async function worktreeBranch(projectPath: string, options: CreateWorktreeOptions, namer: Awaited<ReturnType<typeof resolveWorktreeBranchNamer>>): Promise<string> {
  if (options.branch) return gitName(options.branch.name)
  const branchId = randomBytes(4).toString('hex')
  const generatedBranch = options.generatedName ? generatedWorktreeBranchName(options.generatedName, namer, branchId) : null
  return availableBranchName(projectPath, generatedBranch ?? initialWorktreeBranchName(namer, branchId))
}

async function availableBranchName(cwd: string, branch: string): Promise<string> {
  return freeBranchName(await localBranchNames(cwd), branch)
}

export async function localBranchNames(cwd: string): Promise<string[]> {
  return (await runAsync('git', ['for-each-ref', '--format=%(refname)', 'refs/heads/'], cwd))
    .split('\n').filter(Boolean).map((ref) => ref.slice('refs/heads/'.length))
}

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

export async function discardChanges(
  gitContext: GitCheckout,
  workingDirectory: string,
): Promise<GitDiscardResult> {
  const cwd = gitContext.worktreePath || workingDirectory

  try {
    const status = await runAsync('git', ['status', '--porcelain'], cwd)
    const discarded = status ? status.split('\n').filter(Boolean).length : 0
    if (discarded === 0) return { success: true, discarded: 0 }
    const headSha = await getHeadCommit(cwd)
    await runAsync('git', headSha ? ['reset', '--hard', headSha] : ['read-tree', '--empty'], cwd)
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
      await runAsync('git', ['pull', '--no-edit', 'origin', gitName(gitContext.targetBranch)], cwd)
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

export function cachedExistingPR(branch: string, cwd: string): string | undefined {
  const cached = existingPrCache.get(existingPrKey(branch, cwd))
  return cached && Date.now() - cached.at < EXISTING_PR_TTL_MS ? cached.resolved : undefined
}

async function queryExistingPR(branch: string, cwd: string): Promise<string | null> {
  try {
    const { codeHostFor, pullRequestForHead, pushHeadFor } = await import('../prs/code-host')
    const host = await codeHostFor(cwd)
    if (!host) return null
    return (await pullRequestForHead(host, await pushHeadFor(host, cwd, branch)))?.url ?? null
  } catch {
    return null
  }
}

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

export async function recreateMissingWorktree(checkout: GitCheckout): Promise<GitCheckout> {
  const { repoRoot, branch, worktreePath } = checkout
  if (!worktreePath || !branch || !isSolusWorktreePath(worktreePath) || isTaskFolderPath(worktreePath) || !existsSync(repoRoot)) {
    throw new Error(`The working directory ${worktreePath ?? repoRoot} no longer exists. Its worktree was probably removed; start a new session.`)
  }
  await checkOutMissingWorktree(repoRoot, branch, worktreePath)
  return checkout
}

export async function checkOutMissingWorktree(repoRoot: string, branch: string, worktreePath: string): Promise<void> {
  gitName(branch)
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

export async function listBranches(projectPath: string, options: { remoteOnly?: boolean } = {}): Promise<string[]> {
  try {
    const output = await runAsync('git', ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], projectPath)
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

export async function listBranchRefs(projectPath: string, options: { remoteOnly?: boolean } = {}): Promise<BranchRef[]> {
  const [refsOutput, reflogOutput] = await Promise.all([
    runAsync('git', ['for-each-ref', '--format=%(refname)%09%(committerdate:unix)%09%(symref)%09%(HEAD)%09%(worktreepath)', 'refs/heads', 'refs/remotes'], projectPath).catch(() => ''),
    runAsync('git', ['reflog', '--date=unix', '--format=%gd%x09%gs', '-n', '500'], projectPath).catch(() => ''),
  ])
  const byName = new Map<string, BranchRef>()
  let defaultBranch: string | null = null
  for (const line of refsOutput.split('\n').filter(Boolean)) {
    const [ref, seconds, symref, head, ...worktreePathParts] = line.split('\t')
    const activeAt = Number(seconds) * 1000 || 0
    if (ref.startsWith('refs/heads/')) {
      if (options.remoteOnly) continue
      const name = ref.slice('refs/heads/'.length)
      const known = byName.get(name)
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
  branch: string
  baseSha: string
  headSha: string
  reused: boolean
}

export interface PrCheckoutSource {
  headRef: string
  isFork: boolean
}

export async function fetchAndCheckoutPr(
  projectPath: string,
  prNumber: number,
  baseRef: string,
  source: PrCheckoutSource & { diffBaseSha?: string },
): Promise<PrWorktree> {
  gitName(baseRef)
  if (source.diffBaseSha) gitName(source.diffBaseSha)
  const { branch, headSha } = await fetchPrHead(projectPath, prNumber, source)
  const worktreePath = worktreePathFor(projectPath, `pr-${prNumber}`)

  const worktrees = await listProjectWorktrees(projectPath)
  const existing = worktrees.find((worktree) => worktree.branch === branch)
    ?? worktrees.find((worktree) => worktree.path === worktreePath)
  const existingWorktreePath = existing?.path ?? (existsSync(worktreePath) ? worktreePath : null)
  let resolvedBranch = branch
  let syncSkipped = false
  if (existingWorktreePath) {
    log.info('pr_worktree_reused', { branch, worktreePath: existingWorktreePath })
    const status = await runAsync('git', ['status', '--porcelain'], existingWorktreePath)
    const existingBranch = await getWorkingBranch(existingWorktreePath)
    const existingHead = await runAsync('git', ['rev-parse', 'HEAD'], existingWorktreePath)
    resolvedBranch = existingBranch ?? branch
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
        if (canFastForward) await runAsync('git', ['merge', '--ff-only', headSha], existingWorktreePath)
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
        await runAsync('git', ['merge', '--ff-only', headSha], worktreePath).catch(() => {})
      } else {
        await runAsync('git', ['worktree', 'add', '-b', branch, worktreePath, headSha], projectPath)
      }
    } catch (error) {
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
    if (!await gitCommitExists(projectPath, baseSha)) {
      const isShallow = await runAsync('git', ['rev-parse', '--is-shallow-repository'], projectPath) === 'true'
      await runAsync('git', ['fetch', ...(isShallow ? ['--depth=1'] : []), 'origin', baseSha], projectPath)
    }
    baseSha = await runAsync('git', ['rev-parse', '--verify', `${baseSha}^{commit}`], projectPath)
  } else {
    await runAsync('git', ['fetch', 'origin', baseRef], projectPath).catch(() => {})
    baseSha = await runAsync('git', ['merge-base', headSha, `origin/${baseRef}`], projectPath).catch((error) => {
      throw new Error(`Could not find where PR #${prNumber} branches from ${baseRef}. ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  return { worktreePath: resolvedWorktreePath, branch: resolvedBranch, baseSha, headSha, reused: !!existingWorktreePath }
}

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

export async function listProjectWorktrees(projectPath: string): Promise<WorktreeEntry[]> {
  try {
    const output = await runAsync('git', ['worktree', 'list', '--porcelain'], projectPath)
    const candidates = parseWorktreeList(projectPath, output)
      .filter((e): e is ListedWorktree & { branch: string } => !e.isBare && !!e.branch)
    const entries = await Promise.all(candidates.map(async (e): Promise<WorktreeEntry | null> => {
      try {
        const info = await fsStat(e.path)
        return { path: e.path, branch: e.branch, lastModified: info.mtimeMs }
      } catch {
        return null
      }
    }))
    return entries
      .filter((entry): entry is WorktreeEntry => entry !== null)
      .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0))
  } catch {
    return []
  }
}
