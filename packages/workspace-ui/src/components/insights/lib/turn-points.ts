import {
  TURN_POINT_LIMIT,
  type MetricsAggregate,
  type MetricsFilter,
  type MetricsQueryResult,
  type MetricsQuerySpec,
  type MetricsTurnFilter,
  type MetricsTurnPoint,
} from '@solus/contracts/observability-types'
import { tokenTotal, toTurnRows, type TurnRow } from './turn-rows'

const POINT_ROW_LIMIT = 10_000
const POINT_TITLE_LENGTH = 60

const IDENTITY_FIELDS = ['trace_id', 'started_at', 'status', 'session_id', 'host_id', 'provider', 'model']
const READING_FIELDS = ['duration_ms', 'cost_usd', 'input_tokens', 'output_tokens', 'prompt']

export function turnPointsSpec(filter: MetricsTurnFilter): MetricsQuerySpec {
  const filters: MetricsFilter[] = [{ field: 'kind', op: 'eq', value: 'turn' }]
  if (filter.status) filters.push({ field: 'status', op: 'eq', value: filter.status })
  if (filter.hostId) filters.push({ field: 'host_id', op: 'eq', value: filter.hostId })
  if (filter.sessionId) filters.push({ field: 'session_id', op: 'eq', value: filter.sessionId })
  if (filter.issueId) filters.push({ field: 'issue_id', op: 'eq', value: filter.issueId })
  return {
    timeRange: filter.timeRange,
    filters,
    groupBy: IDENTITY_FIELDS.map((field) => ({ field })),
    aggregates: READING_FIELDS.map((field): MetricsAggregate => ({ fn: 'max', field, as: field })),
    orderBy: [{ field: 'started_at', dir: 'desc' }],
    limit: POINT_ROW_LIMIT,
  }
}

function matchesSearch(row: TurnRow, needle: string): boolean {
  return [row.prompt, row.sessionId, row.model, row.provider].some((field) => field?.toLowerCase().includes(needle))
}

export function pointsFromQuery(result: MetricsQueryResult, filter: MetricsTurnFilter): MetricsTurnPoint[] {
  const needle = filter.search?.trim().toLowerCase() ?? ''
  const rows = toTurnRows(result).filter(
    (row) => (filter.hostId !== null || row.hostId === null) && (!needle || matchesSearch(row, needle)),
  )
  const step = Math.floor((rows.length - 1) / TURN_POINT_LIMIT) + 1
  return rows
    .filter((_, index) => index % step === 0)
    .reverse()
    .map((row) => ({
      traceId: row.traceId,
      at: row.startedAt,
      title: row.prompt.slice(0, POINT_TITLE_LENGTH),
      status: row.status,
      provider: row.provider,
      durationMs: row.durationMs,
      costUsd: row.costUsd,
      tokens: tokenTotal(row),
    }))
}
