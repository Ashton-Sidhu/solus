import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { copyFile, lstat, readdir, readFile, readlink, realpath, stat, unlink, utimes } from 'fs/promises'
import { dirname, join, resolve } from 'path'
import { createHash, randomUUID } from 'crypto'
import { z } from 'zod'
import { createLogger } from '../logger'
import { isInsideRoot } from '../paths'
import { gitOutputPath, runAsync, runGitBytes } from './exec'
import { countUtf16Lines, decodeDiffText, showUtf16Text, type RunDiff } from './utf16-diff'
import { turnActivity } from './turn-activity'
import { getCheckoutComparisonBase } from './worktree-manager'
import type {
  ChangedFileStat,
  DiffFileContent,
  DiffFileContentsRequest,
  DiffFileContentsResult,
  DiffResult,
  DiffScope,
  TurnSnapshot,
} from '@solus/contracts/types'

const log = createLogger('SessionSnapshots', 'session-snapshots.ts')

const SNAPSHOT_AUTHOR_NAME = 'Solus Snapshot'
const SNAPSHOT_AUTHOR_EMAIL = 'snapshot@solus.local'

interface Sidecar {
  baseSha: string
  turns: TurnSnapshot[]
  latestTreeSha?: string
  sessionChangedFiles?: string[]
  pendingTurnTreeSha?: string
  turnPaths?: string[]
  workTree?: string
}

const snapshotQueueByRepo = new Map<string, Promise<void>>()

async function inSnapshotQueue<T>(repoRoot: string, task: () => Promise<T>): Promise<T> {
  const previous = snapshotQueueByRepo.get(repoRoot) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(task)
  const tail = run.then(() => {}, () => {})
  snapshotQueueByRepo.set(repoRoot, tail)
  try {
    return await run
  } finally {
    if (snapshotQueueByRepo.get(repoRoot) === tail) snapshotQueueByRepo.delete(repoRoot)
  }
}

function refForBase(sessionId: string): string {
  return `refs/solus/sessions/${sessionId}/base`
}

function refForTurn(sessionId: string, index: number): string {
  return `refs/solus/sessions/${sessionId}/turns/${index}`
}

function refForTurnRange(sessionId: string, index: number, boundary: 'from' | 'to'): string {
  return `refs/solus/sessions/${sessionId}/turn-ranges/${index}/${boundary}`
}

function solusDir(repoRoot: string): string {
  return join(repoRoot, '.git', 'solus')
}

function sidecarPath(repoRoot: string, sessionId: string): string {
  return join(solusDir(repoRoot), 'sessions', `${sessionId}.json`)
}

function tmpIndexPath(repoRoot: string): string {
  return join(solusDir(repoRoot), `tmp-index-${randomUUID()}`)
}

const STALE_TMP_INDEX_AGE_MS = 60 * 60 * 1000
const SIDECAR_READ_BATCH_SIZE = 32

interface RepoWorktreeIndex {
  byWorkTree: Map<string, Set<string>>
  workTreeOf: Map<string, string>
  knownFiles: Set<string>
  dirMtimeMs: number | null
}

interface RepoWorktreeIndexEntry {
  index: RepoWorktreeIndex | null
  loading: Promise<RepoWorktreeIndex> | null
  pending: Map<string, string | undefined>
}

const worktreeIndexByRepo = new Map<string, RepoWorktreeIndexEntry>()
const prunedTmpIndexesByRepo = new Set<string>()

function indexSetWorkTree(index: RepoWorktreeIndex, sessionId: string, workTree: string | undefined): void {
  index.knownFiles.add(`${sessionId}.json`)
  const previous = index.workTreeOf.get(sessionId)
  if (previous === workTree) return
  if (previous) {
    const prevSet = index.byWorkTree.get(previous)
    if (prevSet) {
      prevSet.delete(sessionId)
      if (prevSet.size === 0) index.byWorkTree.delete(previous)
    }
    index.workTreeOf.delete(sessionId)
  }
  if (workTree) {
    let set = index.byWorkTree.get(workTree)
    if (!set) {
      set = new Set<string>()
      index.byWorkTree.set(workTree, set)
    }
    set.add(sessionId)
    index.workTreeOf.set(sessionId, workTree)
  }
}

function recordSidecarInIndex(repoRoot: string, sessionId: string, workTree: string | undefined): void {
  const key = resolve(repoRoot)
  const entry = worktreeIndexByRepo.get(key)
  if (!entry) return
  if (entry.index) {
    indexSetWorkTree(entry.index, sessionId, workTree)
    try {
      entry.index.dirMtimeMs = statSync(join(solusDir(repoRoot), 'sessions')).mtimeMs
    } catch {
    }
    return
  }
  if (entry.loading) entry.pending.set(sessionId, workTree)
}

const sidecarWorkTreeSchema = z.object({ workTree: z.string().optional() })

async function readWorkTreeField(filePath: string): Promise<string | undefined> {
  try {
    const raw = await readFile(filePath, 'utf-8')
    if (!raw.includes('"workTree"')) return undefined
    const parsed = sidecarWorkTreeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data.workTree : undefined
  } catch {
    return undefined
  }
}

async function scanSidecarFiles(sessionsDir: string, names: string[], index: RepoWorktreeIndex): Promise<void> {
  for (let i = 0; i < names.length; i += SIDECAR_READ_BATCH_SIZE) {
    const batch = names.slice(i, i + SIDECAR_READ_BATCH_SIZE)
    const results = await Promise.all(batch.map(async (name) => {
      if (!name.endsWith('.json')) return null
      const sessionId = name.slice(0, -'.json'.length)
      const workTree = await readWorkTreeField(join(sessionsDir, name))
      return { sessionId, workTree }
    }))
    for (const item of results) {
      if (item) indexSetWorkTree(index, item.sessionId, item.workTree)
    }
  }
}

async function getWorktreeIndex(repoRoot: string): Promise<RepoWorktreeIndex> {
  const key = resolve(repoRoot)
  const sessionsDir = join(solusDir(repoRoot), 'sessions')
  let entry = worktreeIndexByRepo.get(key)
  if (!entry) {
    entry = { index: null, loading: null, pending: new Map() }
    worktreeIndexByRepo.set(key, entry)
  }
  if (entry.index) {
    try {
      const dirStat = await stat(sessionsDir)
      if (entry.index.dirMtimeMs !== dirStat.mtimeMs) {
        const names = await readdir(sessionsDir)
        const unseen = names.filter((name) => name.endsWith('.json') && !entry.index!.knownFiles.has(name))
        if (unseen.length > 0) await scanSidecarFiles(sessionsDir, unseen, entry.index)
        entry.index.dirMtimeMs = dirStat.mtimeMs
      }
    } catch {
    }
    return entry.index
  }
  if (!entry.loading) {
    const target = entry
    target.loading = (async () => {
      const built: RepoWorktreeIndex = {
        byWorkTree: new Map(),
        workTreeOf: new Map(),
        knownFiles: new Set(),
        dirMtimeMs: null,
      }
      try {
        const [dirStat, names] = await Promise.all([stat(sessionsDir), readdir(sessionsDir)])
        built.dirMtimeMs = dirStat.mtimeMs
        await scanSidecarFiles(sessionsDir, names, built)
      } catch {
      }
      for (const [sessionId, workTree] of target.pending) {
        indexSetWorkTree(built, sessionId, workTree)
      }
      target.pending.clear()
      target.index = built
      target.loading = null
      return built
    })()
  }
  return entry.loading
}

function schedulePruneStaleTmpIndexes(repoRoot: string): void {
  const key = resolve(repoRoot)
  if (prunedTmpIndexesByRepo.has(key)) return
  prunedTmpIndexesByRepo.add(key)
  const dir = solusDir(repoRoot)
  void (async () => {
    try {
      const cutoff = Date.now() - STALE_TMP_INDEX_AGE_MS
      const names = await readdir(dir)
      for (const name of names) {
        if (!name.startsWith('tmp-index-')) continue
        const full = join(dir, name)
        try {
          const info = await stat(full)
          if (info.isFile() && info.mtimeMs < cutoff) await unlink(full)
        } catch {
        }
      }
    } catch {
    }
  })()
}

function ensureSolusDirs(repoRoot: string): void {
  const dir = join(solusDir(repoRoot), 'sessions')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  schedulePruneStaleTmpIndexes(repoRoot)
}

function readSidecar(repoRoot: string, sessionId: string): Sidecar | null {
  try {
    const raw = readFileSync(sidecarPath(repoRoot, sessionId), 'utf-8')
    return JSON.parse(raw) as Sidecar
  } catch {
    return null
  }
}

async function readSidecarAsync(repoRoot: string, sessionId: string): Promise<Sidecar | null> {
  try {
    const raw = await readFile(sidecarPath(repoRoot, sessionId), 'utf-8')
    return parseSidecarJson(raw)
  } catch {
    return null
  }
}

function parseSidecarJson(raw: string): Sidecar {
  // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
  return JSON.parse(raw) as Sidecar
}

export function getSessionBaseSha(repoRoot: string, sessionId: string): string | null {
  return readSidecar(repoRoot, sessionId)?.baseSha ?? null
}

export function getSessionSnapshotRange(
  repoRoot: string,
  sessionId: string,
): { baseSha: string; headSha: string } | null {
  const sidecar = readSidecar(repoRoot, sessionId)
  if (!sidecar) return null
  return {
    baseSha: sidecar.baseSha,
    headSha: sidecar.turns.at(-1)?.sha ?? sidecar.baseSha,
  }
}

export async function getSessionPaths(repoRoot: string, sessionId: string): Promise<{ turnPaths: string[]; sessionChangedFiles: string[] } | null> {
  const sidecar = await readSidecarAsync(repoRoot, sessionId)
  if (!sidecar) return null
  return { turnPaths: await turnPathsOf(repoRoot, sidecar), sessionChangedFiles: sidecar.sessionChangedFiles ?? [] }
}

export function hasSessionTurnChanges(repoRoot: string, sessionId: string): boolean {
  const sidecar = readSidecar(repoRoot, sessionId)
  if (!sidecar) return false
  return (sidecar.turnPaths?.length ?? 0) > 0 || sidecar.turns.some((turn) => turn.filesChanged > 0)
}

const cleanTurnStarts = new Map<string, string>()

export function noteCleanTurnStart(repoRoot: string, sessionId: string, head: string | null): void {
  const key = `${repoRoot}\0${sessionId}`
  if (head) cleanTurnStarts.set(key, head)
  else cleanTurnStarts.delete(key)
}

export function cleanTurnStartOf(repoRoot: string, sessionId: string): string | null {
  return cleanTurnStarts.get(`${repoRoot}\0${sessionId}`) ?? null
}

function writeSidecar(repoRoot: string, sessionId: string, data: Sidecar): void {
  ensureSolusDirs(repoRoot)
  writeFileSync(sidecarPath(repoRoot, sessionId), JSON.stringify(data))
  recordSidecarInIndex(repoRoot, sessionId, data.workTree)
}

export async function initSessionBase(repoRoot: string, sessionId: string, baseSha: string, workTree?: string): Promise<void> {
  return inSnapshotQueue(repoRoot, () => initSessionBaseQueued(repoRoot, sessionId, baseSha, workTree))
}

const SESSION_REFS = 'refs/solus/sessions'
const reposSkippingSessionRefs = new Set<string>()

// Each fetch walks every ref to check that the new commits are complete. A long-lived project has
// tens of thousands of session refs, so tell Git to leave them out of that check.
async function skipSessionRefsInFetch(repoRoot: string): Promise<void> {
  if (reposSkippingSessionRefs.has(repoRoot)) return
  try {
    const hidden = await runAsync('git', ['config', '--get-all', 'fetch.hideRefs'], repoRoot).catch(() => '')
    if (!hidden.split('\n').includes(SESSION_REFS)) {
      await runAsync('git', ['config', '--local', '--add', 'fetch.hideRefs', SESSION_REFS], repoRoot)
    }
    reposSkippingSessionRefs.add(repoRoot)
  } catch (error) {
    log.warn('session_refs_fetch_skip_failed', { repoRoot, error: error instanceof Error ? error.message : String(error) })
  }
}

async function initSessionBaseQueued(repoRoot: string, sessionId: string, baseSha: string, workTree: string | undefined): Promise<void> {
  if (!sessionId || !baseSha) return
  const ref = refForBase(sessionId)
  try {
    const existing = await runAsync('git', ['rev-parse', '--verify', '--quiet', ref], repoRoot)
    if (existing) return
  } catch {
  }
  await skipSessionRefsInFetch(repoRoot)
  await runAsync('git', ['update-ref', ref, baseSha], repoRoot)
  ensureSolusDirs(repoRoot)
  if (!await readSidecarAsync(repoRoot, sessionId)) {
    const latestTreeSha = await runAsync('git', ['rev-parse', `${baseSha}^{tree}`], repoRoot)
    const sidecar: Sidecar = { baseSha, turns: [], latestTreeSha, sessionChangedFiles: [] }
    if (workTree) sidecar.workTree = resolve(workTree)
    writeSidecar(repoRoot, sessionId, sidecar)
  }
}

async function resolvePrev(repoRoot: string, sidecar: Sidecar): Promise<{ commit: string; tree: string } | null> {
  const commit = sidecar.turns.at(-1)?.sha ?? sidecar.baseSha
  if (sidecar.latestTreeSha) return { commit, tree: sidecar.latestTreeSha }
  try {
    const tree = await runAsync('git', ['rev-parse', `${commit}^{tree}`], repoRoot)
    return { commit, tree }
  } catch {
    return null
  }
}

async function diffStats(repoRoot: string, fromTreeish: string, toTreeish: string): Promise<{ filesChanged: number; additions: number; deletions: number }> {
  if (fromTreeish === toTreeish) return { filesChanged: 0, additions: 0, deletions: 0 }
  try {
    const files = await readStats((format) => runAsync('git',
      ['-c', 'core.quotepath=false', 'diff', ...format, fromTreeish, toTreeish], repoRoot, { raw: true }), repoRoot)
    let additions = 0
    let deletions = 0
    for (const file of files) {
      additions += file.additions
      deletions += file.deletions
    }
    return { filesChanged: files.length, additions, deletions }
  } catch {
    return { filesChanged: 0, additions: 0, deletions: 0 }
  }
}

export interface SnapshotOpts {
  partial?: boolean
  userMessagePreview?: string
  traceId?: string
}

export interface SnapshotTurnResult {
  snapshot: TurnSnapshot
  sessionChangedFiles: string[] | null
}

export async function prepareTurnSnapshot(
  workTree: string,
  repoRoot: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  return inSnapshotQueue(repoRoot, async () => {
    const sidecar = await readSidecarAsync(repoRoot, sessionId)
    if (!sidecar) return false
    const tree = await snapshotLiveTree(workTree, repoRoot)
    if (signal?.aborted) return false
    sidecar.pendingTurnTreeSha = tree
    writeSidecar(repoRoot, sessionId, sidecar)
    return true
  })
}

export async function snapshotLiveTree(workTree: string, repoRoot: string): Promise<string> {
  const head = await headCommit(workTree) ?? await writeEmptyTree(workTree, repoRoot)
  const dirtyPaths = await listLiveChangedPaths(workTree, head)
  return writeTreeForPaths(workTree, repoRoot, head, dirtyPaths)
}

export async function snapshotIndexTree(workTree: string, repoRoot: string): Promise<string | undefined> {
  ensureSolusDirs(repoRoot)
  const indexPath = tmpIndexPath(repoRoot)
  try {
    await copyFile(resolve(workTree, await runAsync('git', ['rev-parse', '--git-path', 'index'], workTree)), indexPath)
    return await runAsync('git', ['write-tree'], workTree, { env: { GIT_INDEX_FILE: indexPath } })
  } catch {
    return undefined
  } finally {
    void unlink(indexPath).catch(() => {})
  }
}

export async function writeRestoredSessionSnapshots(
  repoRoot: string, sessionId: string, baseSha: string, turns: TurnSnapshot[], sessionPaths: string[], latestTreeSha: string,
): Promise<void> {
  await inSnapshotQueue(repoRoot, async () => {
    await runAsync('git', ['update-ref', refForBase(sessionId), baseSha], repoRoot)
    for (const turn of turns) {
      await runAsync('git', ['update-ref', refForTurn(sessionId, turn.index), turn.sha], repoRoot)
      await runAsync('git', ['update-ref', refForTurnRange(sessionId, turn.index, 'from'), turn.fromTreeSha], repoRoot)
      await runAsync('git', ['update-ref', refForTurnRange(sessionId, turn.index, 'to'), turn.toTreeSha], repoRoot)
    }
    writeSidecar(repoRoot, sessionId, {
      baseSha, turns, latestTreeSha, sessionChangedFiles: sessionPaths,
      turnPaths: [...new Set((await Promise.all(turns.map(turn => changedPathsBetween(repoRoot, turn.fromTreeSha, turn.toTreeSha)))).flat())],
    })
  })
}

export async function sessionBaseCommit(workTree: string, repoRoot: string): Promise<string> {
  const head = await headCommit(workTree)
  if (head) return head
  const fixedDate = '@0 +0000'
  return runAsync('git', ['commit-tree', await writeEmptyTree(workTree, repoRoot), '-m', 'solus-snapshot empty base'], repoRoot, {
    env: {
      GIT_AUTHOR_NAME: SNAPSHOT_AUTHOR_NAME,
      GIT_AUTHOR_EMAIL: SNAPSHOT_AUTHOR_EMAIL,
      GIT_AUTHOR_DATE: fixedDate,
      GIT_COMMITTER_NAME: SNAPSHOT_AUTHOR_NAME,
      GIT_COMMITTER_EMAIL: SNAPSHOT_AUTHOR_EMAIL,
      GIT_COMMITTER_DATE: fixedDate,
    },
  })
}

async function headCommit(workTree: string): Promise<string | null> {
  try {
    return await runAsync('git', ['rev-parse', '--verify', 'HEAD'], workTree)
  } catch (error) {
    if (await isUnbornHead(workTree)) return null
    throw error
  }
}

async function writeEmptyTree(workTree: string, repoRoot: string): Promise<string> {
  ensureSolusDirs(repoRoot)
  const indexPath = tmpIndexPath(repoRoot)
  const env: NodeJS.ProcessEnv = { GIT_INDEX_FILE: indexPath }
  try {
    await runAsync('git', ['read-tree', '--empty'], workTree, { env })
    return await runAsync('git', ['write-tree'], workTree, { env })
  } finally {
    void unlink(indexPath).catch(() => {})
  }
}

async function isUnbornHead(workTree: string): Promise<boolean> {
  const branchRef = await runAsync('git', ['symbolic-ref', '-q', 'HEAD'], workTree)
  return runAsync('git', ['show-ref', '--verify', '--quiet', branchRef], workTree)
    .then(() => false, (refError: NodeJS.ErrnoException) => {
      if (Number(refError.code) === 1) return true
      throw refError
    })
}

export interface LateTurnStart {
  baseSha: string
  treeSha: string
}

export async function snapshotTurn(
  workTree: string,
  repoRoot: string,
  sessionId: string,
  opts: SnapshotOpts = {},
  lateStart?: LateTurnStart,
): Promise<SnapshotTurnResult | null> {
  return inSnapshotQueue(repoRoot, async () => {
    if (lateStart) await initSessionBaseQueued(repoRoot, sessionId, lateStart.baseSha, workTree)
    return snapshotTurnQueued(workTree, repoRoot, sessionId, opts, lateStart?.treeSha)
  })
}

async function snapshotTurnQueued(
  workTree: string,
  repoRoot: string,
  sessionId: string,
  opts: SnapshotOpts,
  lateStartTree: string | undefined,
): Promise<SnapshotTurnResult | null> {
  const sidecar = await readSidecarAsync(repoRoot, sessionId)
  if (!sidecar) {
    log.warn('snapshot_skipped_no_base_ref', { sessionId })
    return null
  }
  const turnStartTree = lateStartTree ?? sidecar.pendingTurnTreeSha
  if (!turnStartTree) {
    log.warn('snapshot_skipped_no_turn_start', { sessionId })
    return null
  }
  const turnIndex = sidecar.turns.length
  const prev = await resolvePrev(repoRoot, sidecar)
  if (!prev) {
    log.warn('snapshot_skipped_prev_ref_missing', { sessionId, turnIndex })
    return null
  }

  try {
    const turnFrom = turnStartTree
    const liveTo = await snapshotLiveTree(workTree, repoRoot)
    const othersPaths = await pathsOfOtherSessions(sessionId, workTree,
      await changedPathsBetween(repoRoot, turnFrom, liveTo))
    const turnTo = othersPaths.length ? await restorePaths(repoRoot, liveTo, turnFrom, othersPaths) : liveTo
    const treeSha = turnTo
    const turnStats = await diffStats(repoRoot, turnFrom, turnTo)
    await Promise.all([
      runAsync('git', ['update-ref', refForTurnRange(sessionId, turnIndex, 'from'), turnFrom], repoRoot),
      runAsync('git', ['update-ref', refForTurnRange(sessionId, turnIndex, 'to'), turnTo], repoRoot),
    ])
    delete sidecar.pendingTurnTreeSha
    sidecar.turnPaths = [...new Set([
      ...await turnPathsOf(repoRoot, sidecar),
      ...await changedPathsBetween(repoRoot, turnFrom, turnTo),
    ])]
    if (treeSha === prev.tree) {
      const sessionChangedFiles = keepOwnPaths(workTree, repoRoot, sidecar.turnPaths,
        sidecar.sessionChangedFiles
          ?? await reconcileSessionPaths(repoRoot, sessionId, turnIndex, sidecar.baseSha, prev.commit))
      const snap: TurnSnapshot = {
        index: turnIndex,
        fromTreeSha: turnFrom,
        toTreeSha: turnTo,
        sha: prev.commit,
        timestamp: Date.now(),
        partial: !!opts.partial,
        userMessagePreview: opts.userMessagePreview ?? '',
        filesChanged: turnStats.filesChanged,
        additions: turnStats.additions,
        deletions: turnStats.deletions,
      }
      if (opts.traceId) snap.traceId = opts.traceId
      sidecar.turns.push(snap)
      sidecar.latestTreeSha = treeSha
      if (sessionChangedFiles) sidecar.sessionChangedFiles = sessionChangedFiles
      writeSidecar(repoRoot, sessionId, sidecar)
      return { snapshot: snap, sessionChangedFiles }
    }

    const commitEnv: NodeJS.ProcessEnv = {
      GIT_AUTHOR_NAME: SNAPSHOT_AUTHOR_NAME,
      GIT_AUTHOR_EMAIL: SNAPSHOT_AUTHOR_EMAIL,
      GIT_COMMITTER_NAME: SNAPSHOT_AUTHOR_NAME,
      GIT_COMMITTER_EMAIL: SNAPSHOT_AUTHOR_EMAIL,
    }
    const message = `solus-snapshot sid=${sessionId} turn=${turnIndex}${opts.partial ? ' partial' : ''}`
    const commitSha = await runAsync('git', 
      ['commit-tree', treeSha, '-p', prev.commit, '-m', message],
      repoRoot,
      { env: commitEnv },
    )
    await runAsync('git', ['update-ref', refForTurn(sessionId, turnIndex), commitSha], repoRoot)

    const snap: TurnSnapshot = {
      index: turnIndex,
      fromTreeSha: turnFrom,
      toTreeSha: turnTo,
      sha: commitSha,
      timestamp: Date.now(),
      partial: !!opts.partial,
      userMessagePreview: opts.userMessagePreview ?? '',
      filesChanged: turnStats.filesChanged,
      additions: turnStats.additions,
      deletions: turnStats.deletions,
    }
    if (opts.traceId) snap.traceId = opts.traceId
    sidecar.turns.push(snap)
    const sessionChangedFiles = keepOwnPaths(workTree, repoRoot, sidecar.turnPaths,
      await reconcileSessionPaths(repoRoot, sessionId, turnIndex, sidecar.baseSha, commitSha))
    sidecar.latestTreeSha = treeSha
    if (sessionChangedFiles) sidecar.sessionChangedFiles = sessionChangedFiles
    writeSidecar(repoRoot, sessionId, sidecar)
    return { snapshot: snap, sessionChangedFiles }
  } catch (err) {
    log.error('snapshot_turn_failed', { sessionId, turnIndex, error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

async function reconcileSessionPaths(
  repoRoot: string,
  sessionId: string,
  turnIndex: number,
  baseSha: string,
  headSha: string,
): Promise<string[] | null> {
  if (baseSha === headSha) return []
  try {
    return parseChangedFileStats(await runAsync('git', [
      '-c', 'core.quotepath=false', 'diff', baseSha, headSha, '--numstat',
    ], repoRoot, { maxBuffer: COMBINED_DIFF_MAX_BUFFER })).map((file) => file.path)
  } catch (err) {
    log.warn('session_path_reconciliation_failed', { sessionId, turnIndex, error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

export async function changedPathsBetween(repoRoot: string, from: string, to: string): Promise<string[]> {
  if (from === to) return []
  const out = await runAsync('git', ['diff', '--name-only', '--no-renames', '-z', from, to], repoRoot, { raw: true })
  return out.split('\0').filter(Boolean)
}

async function turnPathsOf(repoRoot: string, sidecar: Sidecar): Promise<string[]> {
  if (sidecar.turnPaths) return sidecar.turnPaths
  const paths = new Set<string>()
  for (const turn of sidecar.turns) {
    if (!turn.fromTreeSha || !turn.toTreeSha) continue
    for (const path of await changedPathsBetween(repoRoot, turn.fromTreeSha, turn.toTreeSha)) paths.add(path)
  }
  return [...paths]
}












function ownsCheckout(workTree: string, repoRoot: string): boolean {
  return resolve(workTree) !== resolve(repoRoot)
}

function keepOwnPaths(workTree: string, repoRoot: string, turnPaths: string[] | undefined, paths: string[] | null): string[] | null {
  if (!paths || ownsCheckout(workTree, repoRoot)) return paths
  const own = new Set(turnPaths)
  return paths.filter((path) => own.has(path))
}

async function pathsOfOtherSessions(sessionId: string, workTree: string, paths: string[]): Promise<string[]> {
  const turn = paths.length ? turnActivity.concurrentTurn(sessionId, workTree) : null
  if (!turn) return []
  const foreign: string[] = []
  await Promise.all(paths.map(async (path) => {
    const writtenAt = await lastWriteOf(workTree, path)
    if (writtenAt === null || writtenAt < turn.startedAt || turn.isOwnToolCallAt(writtenAt)) return
    if (turn.isOtherToolCallAt(writtenAt)) foreign.push(path)
  }))
  return foreign
}

async function lastWriteOf(workTree: string, path: string): Promise<number | null> {
  try {
    return (await lstat(join(workTree, path))).mtimeMs
  } catch {
    return null
  }
}

async function ownLivePaths(
  workTree: string,
  repoRoot: string,
  sessionId: string,
  env: NodeJS.ProcessEnv,
): Promise<string[]> {
  const sidecar = await readSidecarAsync(repoRoot, sessionId)
  const turnStart = cleanTurnStartOf(repoRoot, sessionId) ?? sidecar?.pendingTurnTreeSha
  const paths = new Set(sidecar ? await turnPathsOf(repoRoot, sidecar) : [])
  if (turnStart) {
    const live = (await runAsync('git',
      ['diff', '--name-only', '--no-renames', '-z', turnStart],
      workTree,
      { env, raw: true },
    )).split('\0').filter(Boolean)
    const foreign = new Set(await pathsOfOtherSessions(sessionId, workTree, live))
    for (const path of live) if (!foreign.has(path)) paths.add(path)
  }
  return [...paths]
}

export async function restorePaths(repoRoot: string, tree: string, from: string, paths: string[]): Promise<string> {
  ensureSolusDirs(repoRoot)
  const indexPath = tmpIndexPath(repoRoot)
  const env: NodeJS.ProcessEnv = { GIT_INDEX_FILE: indexPath }
  try {
    await runAsync('git', ['read-tree', tree], repoRoot, { env })
    for (const chunk of chunkPathspecs(paths)) {
      await runAsync('git', ['--literal-pathspecs', 'reset', '-q', from, '--', ...chunk], repoRoot, { env })
    }
    return await runAsync('git', ['write-tree'], repoRoot, { env })
  } finally {
    void unlink(indexPath).catch(() => {})
  }
}

async function resolveScope(repoRoot: string, sessionId: string, scope: DiffScope): Promise<{ from: string; to: string } | null> {
  const sidecar = await readSidecarAsync(repoRoot, sessionId)
  if (!sidecar) return null
  if (scope.kind === 'session') {
    return {
      from: sidecar.baseSha,
      to: sidecar.turns.at(-1)?.sha ?? sidecar.baseSha,
    }
  }
  if (scope.kind !== 'turn') return null
  const turn = sidecar.turns.find(t => t.index === scope.index)
  if (!turn?.fromTreeSha || !turn.toTreeSha) return null
  return { from: turn.fromTreeSha, to: turn.toTreeSha }
}


const PATHSPEC_CHUNK_CHARS = 100_000

function chunkPathspecs(paths: string[]): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  let size = 0
  for (const path of paths) {
    if (current.length > 0 && size + path.length + 1 > PATHSPEC_CHUNK_CHARS) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(path)
    size += path.length + 1
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}


const DISPOSABLE_ADD_CONFIG = ['-c', 'core.sparseCheckout=false', '-c', 'core.safecrlf=false']

async function stagePaths(
  treeArgs: string[],
  paths: string[],
  repoRoot: string,
  indexEnv: NodeJS.ProcessEnv,
): Promise<void> {
  try {
    for (const chunk of chunkPathspecs(paths)) {
      await runAsync('git', [...treeArgs, ...DISPOSABLE_ADD_CONFIG, 'add', '--', ...chunk], repoRoot, { env: indexEnv })
    }
    return
  } catch {
  }
  for (const file of paths) {
    try {
      await runAsync('git', [...treeArgs, ...DISPOSABLE_ADD_CONFIG, 'add', '--', file], repoRoot, { env: indexEnv })
    } catch {
      try {
        await runAsync('git', [...treeArgs, 'rm', '--cached', '--ignore-unmatch', '--', file], repoRoot, { env: indexEnv })
      } catch {
      }
    }
  }
}

async function listLiveChangedPaths(workTree: string, head: string): Promise<string[]> {
  const [tracked, untracked] = await Promise.all([
    runAsync('git', ['diff-index', '--name-only', '-z', head, '--'], workTree, { raw: true }),
    runAsync('git', ['ls-files', '--others', '--exclude-standard', '-z'], workTree, { raw: true }),
  ])
  return [...new Set(`${tracked}${untracked}`.split('\0').filter(Boolean))]
}

async function writeTreeForPaths(
  workTree: string,
  repoRoot: string,
  baseTreeish: string,
  paths: string[],
): Promise<string> {
  ensureSolusDirs(repoRoot)
  const indexPath = tmpIndexPath(repoRoot)
  const indexEnv: NodeJS.ProcessEnv = { GIT_INDEX_FILE: indexPath }
  const treeArgs = [`--git-dir=${join(repoRoot, '.git')}`, `--work-tree=${workTree}`]
  try {
    await runAsync('git', [...treeArgs, 'read-tree', baseTreeish], repoRoot, { env: indexEnv })
    await stagePaths(treeArgs, paths, repoRoot, indexEnv)
    return await runAsync('git', [...treeArgs, 'write-tree'], repoRoot, { env: indexEnv })
  } finally {
    void unlink(indexPath).catch(() => {})
  }
}

async function pathsOfSessionsSharing(workTree: string, repoRoot: string, sessionId: string): Promise<Set<string>> {
  const checkout = resolve(workTree)
  const others = new Set<string>()
  const index = await getWorktreeIndex(repoRoot)
  const sharing = index.byWorkTree.get(checkout)
  if (!sharing || sharing.size === 0) return others
  const peerIds = [...sharing].filter((id) => id !== sessionId)
  if (peerIds.length === 0) return others
  const peerSidecars = await Promise.all(peerIds.map((id) => readSidecarAsync(repoRoot, id)))
  for (const sidecar of peerSidecars) {
    if (sidecar?.workTree !== checkout) continue
    for (const path of await turnPathsOf(repoRoot, sidecar)) others.add(path)
  }
  if (others.size === 0) return others
  const own = await readSidecarAsync(repoRoot, sessionId)
  if (own) for (const path of await turnPathsOf(repoRoot, own)) others.delete(path)
  return others
}

/** Returns one result for each group of paths, because one command line cannot hold them all. */
async function diffSessionCheckout<T>(
  workTree: string,
  repoRoot: string,
  sessionId: string,
  base: string,
  read: (run: RunDiff, cwd: string) => Promise<T>,
): Promise<T[]> {
  return withWorkingTreeIndex(workTree, repoRoot, async (env) => {
    const readPaths = (paths: string[]) => read((format) => runAsync('git',
      ['--literal-pathspecs', '-c', 'core.quotepath=false', 'diff', base, ...format, '--', ...paths],
      workTree,
      { env, maxBuffer: COMBINED_DIFF_MAX_BUFFER, raw: true },
    ), workTree)
    let paths: string[]
    if (ownsCheckout(workTree, repoRoot)) {
      const others = await pathsOfSessionsSharing(workTree, repoRoot, sessionId)
      if (others.size === 0) return [await readPaths([])]
      paths = (await runAsync('git', ['diff', '--name-only', '--no-renames', '-z', base], workTree, { env, raw: true }))
        .split('\0').filter((path) => path && !others.has(path))
    } else {
      paths = await ownLivePaths(workTree, repoRoot, sessionId, env)
    }
    const results: T[] = []
    for (const chunk of chunkPathspecs(paths)) results.push(await readPaths(chunk))
    return results
  })
}

async function resolveSessionBase(repoRoot: string, sessionId: string): Promise<string | null> {
  try {
    return await runAsync('git', ['rev-parse', '--verify', refForBase(sessionId)], repoRoot)
  } catch {
    return cleanTurnStartOf(repoRoot, sessionId)
  }
}


const COMBINED_DIFF_MAX_BUFFER = 256 * 1024 * 1024


function diffFormatArgs(): string[] {
  return ['--no-ext-diff', '--unified=3', '--src-prefix=a/', '--dst-prefix=b/', '--submodule=short']
}

const EMPTY_DIFF: DiffResult = { patch: '' }

async function readPatch(run: RunDiff, cwd: string): Promise<string> {
  return showUtf16Text(await run(diffFormatArgs()), run, cwd)
}

async function readStats(run: RunDiff, cwd: string): Promise<ChangedFileStat[]> {
  const out = await run(['--numstat', '--summary'])
  return countUtf16Lines(parseChangedFileStats(out), out, run, cwd)
}

async function copyCheckoutIndex(workTree: string, tmpIndex: string): Promise<boolean> {
  try {
    const [indexPath] = (await runAsync('git', ['rev-parse', '--git-path', 'index', 'HEAD'], workTree)).split('\n')
    if (!indexPath) return false
    const source = gitOutputPath(workTree, indexPath)
    const { atime, mtime } = await stat(source)
    await copyFile(source, tmpIndex)
    await utimes(tmpIndex, atime, mtime)
    return true
  } catch {
    return false
  }
}

async function withWorkingTreeIndex<T>(
  workTree: string,
  repoRoot: string,
  fn: (env: NodeJS.ProcessEnv, head: string) => Promise<T>,
): Promise<T> {
  ensureSolusDirs(repoRoot)
  const tmpIndex = tmpIndexPath(repoRoot)
  const env: NodeJS.ProcessEnv = { GIT_INDEX_FILE: tmpIndex }
  try {
    let head = 'HEAD'
    if (!await copyCheckoutIndex(workTree, tmpIndex)) {
      try {
        await runAsync('git', ['read-tree', head], workTree, { env })
      } catch (error) {
        if (!await isUnbornHead(workTree)) throw error
        await runAsync('git', ['read-tree', '--empty'], workTree, { env })
        head = await runAsync('git', ['write-tree'], workTree, { env })
      }
    }
    await runAsync('git', [...DISPOSABLE_ADD_CONFIG, '-c', 'core.splitIndex=false', 'add', '-N', '--', '.'], workTree, { env })
    return await fn(env, head)
  } finally {
    void unlink(tmpIndex).catch(() => {})
  }
}

export async function getEpisodeDiff(
  workTree: string,
  repoRoot: string,
  baseSha: string,
): Promise<DiffResult> {
  const combined = await withWorkingTreeIndex(workTree, repoRoot, (env, head) =>
    readPatch((format) => runAsync('git',
      ['-c', 'core.quotepath=false', 'diff', ...format, '--end-of-options', baseSha === 'HEAD' ? head : baseSha, '--'],
      workTree,
      { env, maxBuffer: COMBINED_DIFF_MAX_BUFFER, raw: true },
    ), workTree),
  )
  return { patch: combined }
}

export async function getEpisodeNumstat(
  workTree: string,
  repoRoot: string,
  baseSha: string | Promise<string>,
): Promise<ChangedFileStat[]> {
  const [files] = await getEpisodeNumstats(workTree, repoRoot, [baseSha])
  return files
}

export async function getEpisodeNumstats(
  workTree: string,
  repoRoot: string,
  baseShas: Array<string | Promise<string>>,
): Promise<ChangedFileStat[][]> {
  return withWorkingTreeIndex(workTree, repoRoot, async (env, head) => {
    const bases = await Promise.all(baseShas)
    const refs = bases.map((base) => base === 'HEAD' ? head : base)
    const stats = new Map(Array.from(new Set(refs), (ref) => [ref, readStats((format) => runAsync('git',
      ['-c', 'core.quotepath=false', 'diff', ...format, '--end-of-options', ref, '--'],
      workTree,
      { env, maxBuffer: COMBINED_DIFF_MAX_BUFFER, raw: true },
    ), workTree)]))
    return Promise.all(refs.map((ref) => stats.get(ref)!))
  })
}

export function parseChangedFileStats(out: string): ChangedFileStat[] {
  const files: ChangedFileStat[] = []
  const statuses = new Map<string, ChangedFileStat['status']>()
  for (const line of out.split('\n')) {
    if (!line) continue
    if (line.startsWith(' ')) {
      const summary = line.match(/^ (create|delete) mode \d+ (.*)$/)
      if (summary) {
        statuses.set(summary[2], summary[1] === 'create' ? 'A' : 'D')
        continue
      }
      const renamed = line.match(/^ rename (.*) \(\d+%\)$/)
      if (renamed) statuses.set(resolveNumstatPath(renamed[1]), 'R')
      continue
    }
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const additions = parseInt(parts[0], 10) || 0
    const deletions = parseInt(parts[1], 10) || 0
    files.push({ path: resolveNumstatPath(parts[2]), additions, deletions, status: 'M' })
  }
  for (const file of files) {
    const status = statuses.get(file.path)
    if (status) file.status = status
  }
  return files
}

function resolveNumstatPath(raw: string): string {
  const brace = raw.match(/^(.*)\{.* => (.*)\}(.*)$/)
  if (brace) return `${brace[1]}${brace[2]}${brace[3]}`
  const arrow = raw.split(' => ')
  return arrow.length === 2 ? arrow[1] : raw
}

export async function getDiff(
  workTree: string | null,
  repoRoot: string,
  scope: DiffScope,
  sessionId: string | null,
): Promise<DiffResult | null> {
  if (scope.kind === 'branch' || scope.kind === 'working-tree') {
    if (!workTree) return null
    const base = scope.kind === 'branch' ? await getCheckoutComparisonBase(workTree) : 'HEAD'
    return getEpisodeDiff(workTree, repoRoot, base)
  }

  if (scope.kind === 'pr') {
    if (!workTree) return null
    return getEpisodeDiff(workTree, repoRoot, scope.baseSha)
  }

  if (!sessionId) return null

  if (scope.kind === 'session' && workTree) {
    const base = await resolveSessionBase(repoRoot, sessionId)
    if (base) return { patch: (await diffSessionCheckout(workTree, repoRoot, sessionId, base, readPatch)).join('') }
  }

  const range = await resolveScope(repoRoot, sessionId, scope)
  if (!range) return null
  if (range.from === range.to) return EMPTY_DIFF
  return {
    patch: await readPatch((format) => runAsync('git',
      ['-c', 'core.quotepath=false', 'diff', range.from, range.to, ...format],
      repoRoot,
      { maxBuffer: COMBINED_DIFF_MAX_BUFFER, raw: true },
    ), repoRoot),
  }
}

function isStaleFile(file: DiffFileContent | null, expected?: string): boolean {
  if (!file || !expected || /^0+$/.test(expected)) return false
  return !file.cacheKey.startsWith(expected)
}

async function readBlobAt(
  repoRoot: string,
  ref: string,
  path: string,
): Promise<DiffFileContent | null> {
  try {
    const objectId = await runAsync('git', ['rev-parse', '--verify', `${ref}:${path}`], repoRoot)
    const contents = decodeDiffText(await runGitBytes(['cat-file', 'blob', objectId], repoRoot, { maxBuffer: COMBINED_DIFF_MAX_BUFFER }))
    return { name: path, contents, cacheKey: objectId }
  } catch {
    return null
  }
}

async function readWorktreeFile(
  workTree: string,
  path: string,
): Promise<DiffFileContent | null> {
  const absolutePath = resolve(workTree, path)
  if (!isInsideRoot(workTree, absolutePath)) return null

  try {
    // Git tracks nothing behind a linked folder, and the link can lead out of the checkout.
    if (!isInsideRoot(await realpath(workTree), await realpath(dirname(absolutePath)))) return null
    const fileStat = await lstat(absolutePath)
    if (fileStat.isSymbolicLink()) {
      const contents = await readlink(absolutePath)
      const objectFormat = await runAsync('git', ['rev-parse', '--show-object-format'], workTree)
      const bytes = Buffer.from(contents)
      const objectId = createHash(objectFormat)
        .update(`blob ${bytes.byteLength}\0`)
        .update(bytes)
        .digest('hex')
      return { name: path, contents, cacheKey: objectId }
    }

    const objectId = await runAsync('git', ['hash-object', '-w', `--path=${path}`, '--', absolutePath], workTree)
    const contents = decodeDiffText(await runGitBytes(['cat-file', 'blob', objectId], workTree, { maxBuffer: COMBINED_DIFF_MAX_BUFFER }))
    return { name: path, contents, cacheKey: objectId }
  } catch {
    return null
  }
}

async function changedPaths(cwd: string, revisions: string[], paths: string[]): Promise<string[]> {
  const out = await runAsync('git',
    ['--literal-pathspecs', 'diff', '--name-only', '--no-renames', '-z', '--end-of-options', ...revisions, '--', ...paths],
    cwd,
    { raw: true },
  )
  return out.split('\0')
}

async function changedInWorkTree(workTree: string, repoRoot: string, base: string, paths: string[]): Promise<string[]> {
  const [tracked, untracked] = await Promise.all([
    changedPaths(workTree, [base], paths).catch(async (error) => {
      if (base !== 'HEAD' || !await isUnbornHead(workTree)) throw error
      return changedPaths(workTree, [await writeEmptyTree(workTree, repoRoot)], paths)
    }),
    runAsync('git', ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', ...paths], workTree, { raw: true }),
  ])
  return [...tracked, ...untracked.split('\0')]
}

interface DiffSides {
  changed(paths: string[]): Promise<string[]>
  readOld(path: string): Promise<DiffFileContent | null>
  readNew(path: string): Promise<DiffFileContent | null>
}

async function diffSides(workTree: string | null, repoRoot: string, sessionId: string | null, scope: DiffScope): Promise<DiffSides | null> {
  if (scope.kind !== 'turn' && workTree) {
    const base = scope.kind === 'pr' ? scope.baseSha
      : scope.kind === 'working-tree' ? 'HEAD'
        : scope.kind === 'branch' ? await getCheckoutComparisonBase(workTree)
          : sessionId && await resolveSessionBase(repoRoot, sessionId)
    return base ? {
      changed: (paths) => changedInWorkTree(workTree, repoRoot, base, paths),
      readOld: (path) => readBlobAt(repoRoot, base, path),
      readNew: (path) => readWorktreeFile(workTree, path),
    } : null
  }
  const range = sessionId && await resolveScope(repoRoot, sessionId, scope)
  return range ? {
    changed: (paths) => changedPaths(repoRoot, [range.from, range.to], paths),
    readOld: (path) => readBlobAt(repoRoot, range.from, path),
    readNew: (path) => readBlobAt(repoRoot, range.to, path),
  } : null
}

export async function getDiffFileContents(
  workTree: string | null,
  repoRoot: string,
  sessionId: string | null,
  request: DiffFileContentsRequest,
): Promise<DiffFileContentsResult | null> {
  const sides = await diffSides(workTree, repoRoot, sessionId, request.scope)
  if (!sides) return null
  const oldPath = request.previousPath ?? request.path
  // Whoever may see only the changes must not read an ignored or unchanged file here.
  const changed = await sides.changed([oldPath, request.path]).catch((): string[] => [])
  if (!changed.includes(oldPath) || !changed.includes(request.path)) return null

  const [oldFile, newFile] = await Promise.all([sides.readOld(oldPath), sides.readNew(request.path)])
  if (isStaleFile(oldFile, request.expectedOldObjectId) || isStaleFile(newFile, request.expectedNewObjectId)) {
    return null
  }
  return { oldFile, newFile }
}

export async function getDiffStats(
  workTree: string | null,
  repoRoot: string,
  scope: DiffScope,
  sessionId: string | null,
): Promise<ChangedFileStat[]> {
  if (scope.kind === 'branch' || scope.kind === 'working-tree') {
    if (!workTree) return []
    const base = scope.kind === 'branch' ? getCheckoutComparisonBase(workTree) : 'HEAD'
    return getEpisodeNumstat(workTree, repoRoot, base)
  }

  if (scope.kind === 'pr') {
    if (!workTree) return []
    return getEpisodeNumstat(workTree, repoRoot, scope.baseSha)
  }

  if (!sessionId) return []

  if (scope.kind === 'session' && workTree) {
    const base = await resolveSessionBase(repoRoot, sessionId)
    if (base) return (await diffSessionCheckout(workTree, repoRoot, sessionId, base, readStats)).flat()
  }

  const range = await resolveScope(repoRoot, sessionId, scope)
  if (!range || range.from === range.to) return []
  return readStats((format) => runAsync('git',
    ['-c', 'core.quotepath=false', 'diff', range.from, range.to, ...format],
    repoRoot,
    { maxBuffer: COMBINED_DIFF_MAX_BUFFER, raw: true },
  ), repoRoot)
}

export async function listTurnSnapshots(repoRoot: string, sessionId: string): Promise<TurnSnapshot[]> {
  const sidecar = await readSidecarAsync(repoRoot, sessionId)
  return sidecar?.turns ?? []
}
