import { CircleStop as StoppedIcon } from '@lucide/svelte'
import { getAttentionMark, type StatusMarkVisual } from '../../../lib/sessionUtils'
import { isRunningTurn, type TurnRow } from './turn-rows'

export interface TurnStatusMark {
  visual: StatusMarkVisual
  label: string
}

export const STOPPED_MARK: TurnStatusMark = {
  visual: { kind: 'glyph', component: StoppedIcon, color: 'var(--warning)' },
  label: 'Stopped',
}

export const FAILED_MARK: TurnStatusMark = { visual: getAttentionMark('error')!, label: 'Failed' }

export function turnStatusMark(row: Pick<TurnRow, 'status' | 'durationMs'>): TurnStatusMark | null {
  if (isRunningTurn(row)) {
    const running = getAttentionMark('running')
    return running ? { visual: running, label: 'Running' } : null
  }
  if (row.status === 'error') return FAILED_MARK
  return row.status === 'interrupted' ? STOPPED_MARK : null
}
