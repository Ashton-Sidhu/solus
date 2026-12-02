import {
  CircleDashed as RunningIcon,
  CircleStop as StoppedIcon,
  CircleX as FailedIcon,
} from '@lucide/svelte'
import { getAttentionMark, type StatusMarkVisual } from '../../../lib/sessionUtils'
import { isRunningTurn, type TurnRow } from './turn-rows'

// A turn's state as a shape, not a word or a dot — the glyphs the list pages'
// check chips use, so running and failed read the same across Solus. The rail
// and the turn header draw the same badge.

export interface TurnStatusBadge {
  label: string
  icon: typeof FailedIcon
  color: string
}

/** The badge for a turn root's status, or null for a turn that ended well.
 *  A root with no end yet (`unknown`) is still running. */
export function turnStatusBadge(status: string): TurnStatusBadge | null {
  if (status === 'error') return { label: 'Failed', icon: FailedIcon, color: 'var(--failure)' }
  if (status === 'interrupted') return { label: 'Stopped', icon: StoppedIcon, color: 'var(--warning)' }
  if (status === 'unknown') return { label: 'Running', icon: RunningIcon, color: 'var(--primary)' }
  return null
}

/** The mark at the start of a turn's row, and what it says. */
export interface TurnStatusMark {
  visual: StatusMarkVisual
  label: string
}

/**
 * A row's status as the session sidebar draws it: a running turn moves as a
 * working session does, a failed turn wears the sidebar's error mark. The sidebar
 * has no interrupted state, so that turn has one stop glyph in the warning colour.
 * A turn that ended well has no mark.
 */
export function turnStatusMark(row: Pick<TurnRow, 'status' | 'durationMs'>): TurnStatusMark | null {
  if (isRunningTurn(row)) {
    const running = getAttentionMark('running')
    return running ? { visual: running, label: 'Running' } : null
  }
  if (row.status === 'error') {
    const failed = getAttentionMark('error')
    return failed ? { visual: failed, label: 'Failed' } : null
  }
  if (row.status === 'interrupted') {
    return { visual: { kind: 'glyph', component: StoppedIcon, color: 'var(--warning)' }, label: 'Interrupted' }
  }
  return null
}
