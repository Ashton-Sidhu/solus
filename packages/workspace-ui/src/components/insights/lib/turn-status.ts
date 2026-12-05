import {
  CircleDashed as RunningIcon,
  CircleStop as StoppedIcon,
  CircleX as FailedIcon,
} from '@lucide/svelte'
import { getAttentionMark, type StatusMarkVisual } from '../../../lib/sessionUtils'
import { isRunningTurn, type TurnRow } from './turn-rows'



export interface TurnStatusBadge {
  label: string
  icon: typeof FailedIcon
  color: string
}

export function turnStatusBadge(status: string): TurnStatusBadge | null {
  if (status === 'error') return { label: 'Failed', icon: FailedIcon, color: 'var(--failure)' }
  if (status === 'interrupted') return { label: 'Stopped', icon: StoppedIcon, color: 'var(--warning)' }
  if (status === 'unknown') return { label: 'Running', icon: RunningIcon, color: 'var(--primary)' }
  return null
}

export interface TurnStatusMark {
  visual: StatusMarkVisual
  label: string
}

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
