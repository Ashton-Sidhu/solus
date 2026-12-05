import type { CellFormat } from './result-shape'











export interface GridColumn {
  name: string
  numeric: boolean
  format?: CellFormat
}

const WIDE_COLUMNS = new Set([
  'prompt',
  'input',
  'command',
  'file_path',
  'error',
  'project_root',
  'question',
  'sql',
])

const TRACK = {
  time: 124,
  duration: 96,
  status: 88,
  numeric: 104,
  identifier: 216,
  wide: 360,
  text: 176,
} as const

export const MIN_TRACK_PX = 72

export function columnTrack(column: GridColumn): number {
  if (column.format === 'time') return TRACK.time
  if (column.format === 'duration') return TRACK.duration
  if (column.format === 'status') return TRACK.status
  if (WIDE_COLUMNS.has(column.name)) return TRACK.wide
  if (column.numeric) return TRACK.numeric
  if (column.name.endsWith('_id')) return TRACK.identifier
  return TRACK.text
}

export function columnGrows(column: GridColumn, columns: GridColumn[]): boolean {
  if (columns.some((candidate) => WIDE_COLUMNS.has(candidate.name))) {
    return WIDE_COLUMNS.has(column.name)
  }
  if (column.format === 'time' || column.format === 'duration' || column.format === 'status') {
    return false
  }
  return !column.numeric
}

export type ColumnEmphasis = 'primary' | 'measure' | 'secondary'

export function columnEmphasis(column: GridColumn): ColumnEmphasis {
  if (WIDE_COLUMNS.has(column.name)) return 'primary'
  if (column.format === 'time' || column.format === 'status') return 'secondary'
  if (column.format === 'duration' || column.numeric) return 'measure'
  return 'secondary'
}
