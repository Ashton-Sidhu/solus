import type { HostOperatingSystem } from '@solus/contracts/types'
import type { SessionContinuationTarget } from '@solus/contracts/session-continuation'
import type { ContinuationTargets } from '../../../contexts/workspace/session-continuations.store.svelte'

/**
 * The Run on picker's continue mode (docs/plans/continue-on-another-host.md §6):
 * the session's host first, marked current, then each host the session's host
 * reaches, from `sessionContinuationTargets`. A host that cannot take the
 * session is disabled with its one-word reason ("Offline", "Not reachable",
 * "{Agent} not signed in", "{Agent} not installed").
 */
export interface ContinueHostRow {
  /** The installation id for a target; the run host's id for the current row. */
  hostId: string
  label: string
  os: HostOperatingSystem | undefined
  /** Why the host cannot take the session; null when it can. */
  reason: string | null
  isCurrent: boolean
}

/** What the list shows while the targets load, fail, or are known. */
export type ContinueHostList =
  | { state: 'loading' }
  | { state: 'failed'; message: string }
  /** `stayingNote`: the note under the rows, or null for none. */
  | { state: 'ready'; rows: ContinueHostRow[]; stayingNote: string | null }

export function continueHostList(current: Omit<ContinueHostRow, 'isCurrent' | 'reason'>, loaded: ContinuationTargets): ContinueHostList {
  if (loaded.state !== 'ready') return loaded
  const currentRow: ContinueHostRow = { ...current, reason: null, isCurrent: true }
  return { state: 'ready', rows: [currentRow, ...loaded.targets.map(targetRow)], stayingNote: stayingChangedFilesText(loaded.stayingChangedFiles) }
}

function targetRow(target: SessionContinuationTarget): ContinueHostRow {
  return { hostId: target.hostId, label: target.label, os: target.os ?? undefined, reason: target.reason, isCurrent: false }
}

/** A row that a pick acts on: not the host the session is on, and one that can take it. */
export function isContinueHostPickable(row: ContinueHostRow): boolean {
  return !row.isCurrent && row.reason === null
}

/** A pick continues the session on the row's host (`sessionContinue`); the current host and a disabled one do nothing. */
export async function pickContinueHost(
  continuations: { continueOn(tabId: string, targetHostId: string): Promise<boolean> },
  tabId: string,
  row: ContinueHostRow,
): Promise<boolean> {
  if (!isContinueHostPickable(row)) return false
  return continuations.continueOn(tabId, row.hostId)
}

/**
 * The note under the rows when the session works in a shared checkout: its
 * other changed files stay on this host (decision 10). Null when none stay.
 */
export function stayingChangedFilesText(count: number): string | null {
  if (count <= 0) return null
  return count === 1 ? '1 other changed file stays here.' : `${count} other changed files stay here.`
}

