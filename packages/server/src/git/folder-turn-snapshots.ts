import { lstat } from 'fs/promises'
import { join } from 'path'
import { runAsync } from './exec'
import {
  changedPathsBetween,
  cleanTurnStartOf,
  getSessionSnapshotRange,
  initSessionBase,
  noteCleanTurnStart,
  prepareTurnSnapshot,
  restorePaths,
  sessionBaseCommit,
  snapshotLiveTree,
  snapshotTurn,
  type LateTurnStart,
  type SnapshotOpts,
  type SnapshotTurnResult,
} from './session-snapshots'


export interface CheckoutState {
  head: string | null
  clean: boolean
}

export async function readCheckoutState(workTree: string, signal?: AbortSignal): Promise<CheckoutState> {
  const out = await runAsync('git', ['status', '--porcelain=v2', '--branch', '-z'], workTree, { raw: true, signal })
  const state: CheckoutState = { head: null, clean: true }
  for (const entry of out.split('\0')) {
    if (!entry) continue
    if (!entry.startsWith('# ')) state.clean = false
    else if (entry.startsWith('# branch.oid ')) {
      const oid = entry.slice('# branch.oid '.length)
      state.head = oid === '(initial)' ? null : oid
    }
  }
  return state
}

export async function beginFolderTurn(workTree: string, repoRoot: string, sessionId: string, signal: AbortSignal): Promise<boolean> {
  noteCleanTurnStart(repoRoot, sessionId, null)
  const state = await readCheckoutState(workTree, signal)
  if (signal.aborted) return false
  if (state.clean && state.head) {
    noteCleanTurnStart(repoRoot, sessionId, state.head)
    return true
  }
  await initSessionBase(repoRoot, sessionId, await sessionBaseCommit(workTree, repoRoot), workTree)
  if (signal.aborted) return false
  return prepareTurnSnapshot(workTree, repoRoot, sessionId, signal)
}

export interface FolderTurnEnd {
  result: SnapshotTurnResult | null
  leftAloneAt: string | null
}

export async function endFolderTurn(
  workTree: string,
  repoRoot: string,
  sessionId: string,
  hasStart: boolean,
  turnStartedAt: number,
  opts: SnapshotOpts,
): Promise<FolderTurnEnd> {
  const cleanStart = hasStart ? cleanTurnStartOf(repoRoot, sessionId) : null
  try {
    if (cleanStart) {
      const state = await readCheckoutState(workTree)
      if (state.clean && state.head === cleanStart) return { result: null, leftAloneAt: cleanStart }
      const treeSha = await runAsync('git', ['rev-parse', `${cleanStart}^{tree}`], repoRoot)
      return { result: await snapshotTurn(workTree, repoRoot, sessionId, opts, { baseSha: cleanStart, treeSha }), leftAloneAt: null }
    }
    if (hasStart) return { result: await snapshotTurn(workTree, repoRoot, sessionId, opts), leftAloneAt: null }
    const lateStart = await startFromWrites(workTree, repoRoot, sessionId, turnStartedAt)
    return { result: lateStart ? await snapshotTurn(workTree, repoRoot, sessionId, opts, lateStart) : null, leftAloneAt: null }
  } finally {
    noteCleanTurnStart(repoRoot, sessionId, null)
  }
}

async function startFromWrites(workTree: string, repoRoot: string, sessionId: string, turnStartedAt: number): Promise<LateTurnStart | null> {
  const known = getSessionSnapshotRange(repoRoot, sessionId)
  if (!known) {
    const state = await readCheckoutState(workTree)
    if (state.clean) return null
  }
  const baseSha = known?.baseSha ?? await sessionBaseCommit(workTree, repoRoot)
  const knownTree = await runAsync('git', ['rev-parse', `${known?.headSha ?? baseSha}^{tree}`], repoRoot)
  const liveTree = await snapshotLiveTree(workTree, repoRoot)
  const changed = await changedPathsBetween(repoRoot, knownTree, liveTree)
  const since = Math.floor(turnStartedAt / 1000) * 1000
  const written: string[] = []
  await Promise.all(changed.map(async (path) => {
    const writtenAt = await lstat(join(workTree, path)).then((stat) => stat.mtimeMs, () => null)
    if (writtenAt !== null && writtenAt >= since) written.push(path)
  }))
  if (written.length === 0) return null
  const treeSha = written.length === changed.length ? knownTree : await restorePaths(repoRoot, liveTree, knownTree, written)
  return { baseSha, treeSha }
}
