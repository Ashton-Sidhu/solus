import type { SessionContinuationTarget } from '@solus/contracts/session-continuation'
import type { ContinuationTargets } from '../../../contexts/workspace/session-continuations.store.svelte'

export type ContinueHostChoices =
  | { state: 'loading' }
  | { state: 'failed'; message: string }
  | { state: 'ready'; targets: SessionContinuationTarget[]; stayingNote: string | null }

export function continueHostChoices(loaded: ContinuationTargets): ContinueHostChoices {
  if (loaded.state !== 'ready') return loaded
  return { state: 'ready', targets: loaded.targets, stayingNote: stayingChangedFilesText(loaded.stayingChangedFiles) }
}

export function chosenContinueTarget(
  targets: readonly SessionContinuationTarget[],
  wantedHostId: string | null | undefined,
): SessionContinuationTarget | undefined {
  const open = targets.filter((target) => target.reason === null)
  return open.find((target) => target.hostId === wantedHostId) ?? open[0]
}

export function stayingChangedFilesText(count: number): string | null {
  if (count <= 0) return null
  return count === 1 ? '1 other changed file stays here.' : `${count} other changed files stay here.`
}
