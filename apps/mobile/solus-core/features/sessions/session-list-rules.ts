import { DOT_MARK_FOR_ACTIVITY, type DotMarkName } from '@solus/client-core/dot-marks'
import type { SessionListStatus, SessionPlacement, SessionRow } from './session-row'

export function isSnoozedAt(placement: SessionPlacement, now: number): boolean {
  return placement.snoozedUntil !== null && placement.snoozedUntil > now && !placement.hasRaisedHand
}

export function activityAtOf(row: SessionRow): number {
  return row.placement.completedAt ?? row.record.lastActivityAt
}

export function shownStatusOf(row: SessionRow): SessionListStatus {
  if (row.status !== 'failed' || row.turn !== 'failed') return row.status
  return row.view?.readState?.unread === 'failed' ? 'failed' : 'ready'
}

export function isUnread(row: SessionRow): boolean {
  return shownStatusOf(row) === 'ready' && !!row.view?.readState?.unread
}

export function canSnooze(row: SessionRow): boolean {
  return row.liveStatus !== 'awaiting_plan'
}

export function wokeAtOf(row: SessionRow, now: number): number | null {
  const { snoozedUntil, settledAt, hasRaisedHand, completedAt } = row.placement
  if (settledAt !== null || snoozedUntil === null) return null
  const wokeAt = hasRaisedHand
    ? row.turn === 'failed' ? completedAt : row.turn === 'none' ? null : row.record.lastActivityAt
    : snoozedUntil <= now ? snoozedUntil : null
  return wokeAt !== null && (row.view?.viewedAt ?? 0) < wokeAt ? wokeAt : null
}

export function dotMarkOf(row: SessionRow, status: SessionListStatus): DotMarkName | null {
  if (status !== 'working' && status !== 'waiting') return null
  if (row.isHostAway) return 'offline'
  if (status === 'waiting') return 'background'
  if (row.liveStatus === 'connecting') return 'starting'
  return row.agentActivity ? DOT_MARK_FOR_ACTIVITY[row.agentActivity] : 'working'
}

export function listedTimeOf(row: SessionRow, variant: 'card' | 'slim', isSnoozed: boolean): number {
  const settledAt = variant === 'slim' && !isSnoozed ? row.placement.settledAt : null
  return settledAt ?? activityAtOf(row)
}
