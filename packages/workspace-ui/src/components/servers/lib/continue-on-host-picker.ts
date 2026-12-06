import type { HostOperatingSystem } from '@solus/contracts/types'
import type { SessionContinuationTarget } from '@solus/contracts/session-continuation'
import type { ContinuationTargets } from '../../../contexts/workspace/session-continuations.store.svelte'

export interface ContinueHostRow {
  hostId: string
  label: string
  os: HostOperatingSystem | undefined
  reason: string | null
  isCurrent: boolean
}

export type ContinueHostList =
  | { state: 'loading' }
  | { state: 'failed'; message: string }
  | { state: 'ready'; rows: ContinueHostRow[]; stayingNote: string | null }

export function continueHostList(current: Omit<ContinueHostRow, 'isCurrent' | 'reason'>, loaded: ContinuationTargets): ContinueHostList {
  if (loaded.state !== 'ready') return loaded
  const currentRow: ContinueHostRow = { ...current, reason: null, isCurrent: true }
  return { state: 'ready', rows: [currentRow, ...loaded.targets.map(targetRow)], stayingNote: stayingChangedFilesText(loaded.stayingChangedFiles) }
}

function targetRow(target: SessionContinuationTarget): ContinueHostRow {
  return { hostId: target.hostId, label: target.label, os: target.os ?? undefined, reason: target.reason, isCurrent: false }
}

export function isContinueHostPickable(row: ContinueHostRow): boolean {
  return !row.isCurrent && row.reason === null
}

export async function pickContinueHost(
  continuations: { continueOn(tabId: string, targetHostId: string): Promise<boolean> },
  tabId: string,
  row: ContinueHostRow,
): Promise<boolean> {
  if (!isContinueHostPickable(row)) return false
  return continuations.continueOn(tabId, row.hostId)
}

export function stayingChangedFilesText(count: number): string | null {
  if (count <= 0) return null
  return count === 1 ? '1 other changed file stays here.' : `${count} other changed files stay here.`
}

