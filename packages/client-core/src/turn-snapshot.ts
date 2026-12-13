import type { TurnSnapshot } from '@solus/contracts/git-types'
import type { Turn, TurnMessage } from './conversation-turns'

export function turnSnapshotFor<Snapshot extends Pick<TurnSnapshot, 'timestamp'>>(
  turns: readonly Turn<TurnMessage>[],
  index: number,
  snapshots: readonly Snapshot[],
  latestOnly = false,
): Snapshot | undefined {
  const turn = turns[index]
  if (!turn || turn.live || turn.lead?.kind !== 'user') return undefined
  const nextStart = nextPromptStart(turns, index)
  return snapshotInWindow(turn.startedAt, nextStart, snapshots, latestOnly)
}

export function snapshotInWindow<Snapshot extends Pick<TurnSnapshot, 'timestamp'>>(
  startedAt: number, nextStart: number, snapshots: readonly Snapshot[], latestOnly: boolean,
): Snapshot | undefined {
  if (latestOnly && nextStart !== Infinity) return undefined
  for (let i = snapshots.length - 1; i >= 0; i--) {
    const snapshot = snapshots[i]!
    if (snapshot.timestamp >= startedAt && snapshot.timestamp < nextStart) return snapshot
  }
  return undefined
}

function nextPromptStart(turns: readonly Turn<TurnMessage>[], index: number): number {
  for (let i = index + 1; i < turns.length; i++) {
    if (turns[i]!.lead?.kind === 'user') return turns[i]!.startedAt
  }
  return Infinity
}

export function turnWindow(turns: readonly Turn<TurnMessage>[], index: number): { from: number; until: number | null } | null {
  const turn = turns[index]
  if (!turn) return null
  const until = nextPromptStart(turns, index)
  return { from: turn.startedAt, until: until === Infinity ? null : until }
}
