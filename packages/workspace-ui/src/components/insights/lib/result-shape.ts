import type {
  MetricsQueryResult,
  MetricsResultColumn,
  MetricsSchema,
  MetricsValue,
} from '@solus/contracts/observability-types'
import {
  isReadableTrend,
  rankingChart,
  trendChart,
  type Ranking,
  type Trend,
} from './chart-shape'
import {
  asFiniteNumber,
  asStringOrNull,
  columnIndex,
  numericColumns,
} from './result-columns'
import type { GridColumn } from './table-grid'
import { isTurnResult } from './turn-rows'
import { isFailedStatus, type TimeSelection, type VolumePoint } from './volume'









export type ResultRendering =
  | { rendering: 'turns' }
  | { rendering: 'events'; view: string; kind: string }
  | { rendering: 'trend'; trend: Trend }
  | { rendering: 'ranking'; ranking: Ranking }
  | { rendering: 'table' }

export type CellFormat = 'time' | 'duration' | 'status' | 'raw'

export interface EventColumn {
  name: string
  format: CellFormat
  numeric: boolean
}

export interface EventRow {
  startedAt: number
  durationMs: number | null
  status: string | null
  provider: string | null
  traceId: string | null
  spanId: string | null
  cells: MetricsValue[]
}

export interface EventTable {
  columns: EventColumn[]
  rows: EventRow[]
  linkable: boolean
}

const EVENT_HIDDEN_COLUMNS = new Set(['span_id', 'trace_id', 'parent_span_id', 'attrs'])

export type ChartMeasure = string | undefined

export function resultRendering(
  result: MetricsQueryResult | null,
  schema: MetricsSchema | null,
  measure?: ChartMeasure,
): ResultRendering {
  if (!result) return { rendering: 'table' }
  if (isTurnResult(result)) return { rendering: 'turns' }
  const view = result.sourceView
  if (view !== undefined && view !== 'turns' && columnIndex(result, 'started_at') !== -1) {
    return { rendering: 'events', view, kind: eventKind(result, schema, view) }
  }
  const trend = trendChart(result, measure)
  if (trend && isReadableTrend(trend)) return { rendering: 'trend', trend }
  const ranking = rankingChart(result, measure)
  if (ranking) return { rendering: 'ranking', ranking }
  return { rendering: 'table' }
}

function eventKind(
  result: MetricsQueryResult,
  schema: MetricsSchema | null,
  view: string,
): string {
  const kindIndex = columnIndex(result, 'kind')
  if (kindIndex !== -1) {
    const distinct = new Set(
      result.rows
        .map((row) => row[kindIndex])
        .map(asStringOrNull)
        .filter((value): value is string => value !== null && value !== ''),
    )
    if (distinct.size === 1) return [...distinct][0]
    if (distinct.size > 1) return ''
  }
  const kinds = schema?.views.find((candidate) => candidate.view === view)?.kinds
  return kinds?.length === 1 ? kinds[0] : ''
}

function columnFormat(column: MetricsResultColumn): CellFormat {
  if (column.name === 'started_at' || column.name === 'ended_at') return 'time'
  if (column.name === 'status') return 'status'
  if (column.type === 'duration' || column.name.endsWith('_ms')) return 'duration'
  return 'raw'
}

export function awaitedColumns(names: string[]): GridColumn[] {
  return names
    .filter((name) => !EVENT_HIDDEN_COLUMNS.has(name))
    .map((name) => {
      const format = columnFormat({ name })
      return { name, format, numeric: format === 'duration' }
    })
}

export function toEventTable(result: MetricsQueryResult): EventTable {
  const index = new Map(result.columns.map((column, at) => [column.name, at]))
  const cell = (row: MetricsValue[], column: string): MetricsValue | undefined => {
    const at = index.get(column)
    return at === undefined ? undefined : row[at]
  }

  const kindIndex = columnIndex(result, 'kind')
  const kindValues = new Set(kindIndex === -1 ? [] : result.rows.map((row) => row[kindIndex]))
  const displayed = result.columns.filter(
    ({ name }) => !EVENT_HIDDEN_COLUMNS.has(name) && (name !== 'kind' || kindValues.size > 1),
  )
  const displayNames = displayed.map((column) => column.name)
  const numeric = numericColumns(result)
  const columns: EventColumn[] = displayed.map((column) => ({
    name: column.name,
    format: columnFormat(column),
    numeric: numeric[index.get(column.name) ?? -1] === true,
  }))

  const rows: EventRow[] = []
  for (const row of result.rows) {
    const startedAt = asFiniteNumber(cell(row, 'started_at'))
    if (startedAt == null) continue
    rows.push({
      startedAt,
      durationMs: asFiniteNumber(cell(row, 'duration_ms')),
      status: asStringOrNull(cell(row, 'status')),
      provider: asStringOrNull(cell(row, 'provider')),
      traceId: asStringOrNull(cell(row, 'trace_id')),
      spanId: asStringOrNull(cell(row, 'span_id')),
      cells: displayNames.map((name) => cell(row, name) ?? null),
    })
  }
  return {
    columns,
    rows,
    linkable: rows.some((row) => row.traceId != null),
  }
}

export function eventPoints(rows: EventRow[]): VolumePoint[] {
  return rows.map((row) => ({
    at: row.startedAt,
    provider: row.provider,
    failed: isFailedStatus(row.status),
    costUsd: null,
    durationMs: row.durationMs,
  }))
}

export function eventsWithinSelection(rows: EventRow[], selection: TimeSelection | null): EventRow[] {
  if (!selection) return rows
  return rows.filter((row) => row.startedAt >= selection.from && row.startedAt < selection.to)
}
