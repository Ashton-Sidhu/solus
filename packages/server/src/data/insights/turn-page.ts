import type {
  MetricsTurnFilter,
  MetricsTurnPageRequest,
  MetricsTurnPageResult,
  MetricsTurnSortField,
  MetricsTurnStats,
  MetricsTurnStatusCounts,
  MetricsTurnListingSummary,
  MetricsTurnHost,
  MetricsTurnPoint,
  MetricsTurnVolumeBucket,
} from '@solus/contracts/observability-types'
import { TURN_POINT_LIMIT, TURN_VOLUME_BUCKET_COUNT } from '@solus/contracts/observability-types'
import { readMetrics, type MetricsRead, type MetricsRow } from './metrics-reader'
import { runCompiledSql } from './sql-guard'
import type { InsightFilter } from './visibility'

const MAX_PAGE_SIZE = 100
const POINT_TITLE_LENGTH = 60

const TURN_COLUMNS = [
  'span_id',
  'trace_id',
  'session_id',
  'started_at',
  'duration_ms',
  'status',
  'model',
  'provider',
  'origin',
  'prompt',
  'prompt_source',
  'issue',
  'cost_usd',
  'input_tokens',
  'output_tokens',
  'tool_call_count',
  'host_id',
  'hostname',
  'user_email',
] as const

const SORT_SQL = {
  started_at: 'started_at',
  duration_ms: 'duration_ms',
  cost_usd: 'cost_usd',
  tokens: '(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0))',
  model: 'model',
  session_id: 'session_id',
  prompt: 'prompt',
  host: 'hostname',
  user: 'user_email',
} satisfies Record<MetricsTurnSortField, string>

interface WhereClause {
  sql: string
  params: Array<string | number>
}

function normalizedFilter<Filter extends MetricsTurnFilter>(filter: Filter): Filter {
  const { from, to } = filter.timeRange
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    throw new Error('Insights needs an ordered, finite time range.')
  }
  return { ...filter, search: filter.search?.trim() || undefined }
}

function normalizedRequest(input: MetricsTurnPageRequest): MetricsTurnPageRequest {
  const request = normalizedFilter(input)
  if (!Number.isInteger(request.pageIndex) || request.pageIndex < 0) {
    throw new Error('Insights pageIndex must be a non-negative integer.')
  }
  if (!Number.isInteger(request.pageSize) || request.pageSize < 1) {
    throw new Error('Insights pageSize must be a positive integer.')
  }
  if (!Object.hasOwn(SORT_SQL, request.sort.field)) {
    throw new Error(`Unsupported Insights turn sort: ${request.sort.field}`)
  }
  if (request.sort.dir !== 'asc' && request.sort.dir !== 'desc') {
    throw new Error(`Unsupported Insights turn sort direction: ${request.sort.dir}`)
  }
  return { ...request, pageSize: Math.min(request.pageSize, MAX_PAGE_SIZE) }
}

function whereClause(request: MetricsTurnFilter, visible: InsightFilter, includeStatus: boolean, includeHost = true): WhereClause {
  const conditions = [`(${visible.sql})`, 'started_at >= ?', 'started_at < ?']
  const params: Array<string | number> = [...visible.params, request.timeRange.from, request.timeRange.to]
  if (includeHost && request.hostId === null) conditions.push('host_id IS NULL')
  if (includeHost && request.hostId) {
    conditions.push('host_id = ?')
    params.push(request.hostId)
  }
  if (request.sessionId) {
    conditions.push('session_id = ?')
    params.push(request.sessionId)
  }
  if (request.issueId) {
    conditions.push('issue_id = ?')
    params.push(request.issueId)
  }
  if (request.search) {
    const pattern = `%${request.search}%`
    conditions.push(`(
      prompt LIKE ? COLLATE NOCASE
      OR session_id LIKE ? COLLATE NOCASE
      OR model LIKE ? COLLATE NOCASE
      OR provider LIKE ? COLLATE NOCASE
    )`)
    params.push(pattern, pattern, pattern, pattern)
  }
  if (includeStatus && request.status) {
    conditions.push('status = ?')
    params.push(request.status)
  }
  return { sql: conditions.join(' AND '), params }
}

function countRead(where: WhereClause): MetricsRead {
  return { sql: `SELECT COUNT(*) AS total FROM turns WHERE ${where.sql}`, params: where.params }
}

function statusCountsRead(where: WhereClause): MetricsRead {
  return { sql: `
    SELECT
      SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok,
      SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error,
      SUM(CASE WHEN status = 'interrupted' THEN 1 ELSE 0 END) AS interrupted
    FROM turns
    WHERE ${where.sql}
  `, params: where.params }
}

function toStatusCounts(row: MetricsRow): MetricsTurnStatusCounts {
  return {
    ok: Number(row.ok ?? 0),
    error: Number(row.error ?? 0),
    interrupted: Number(row.interrupted ?? 0),
  }
}

function statsRead(where: WhereClause): MetricsRead {
  return { sql: `
    WITH filtered AS (
      SELECT status, cost_usd, duration_ms
      FROM turns
      WHERE ${where.sql}
    ), ranked AS (
      SELECT
        duration_ms,
        ROW_NUMBER() OVER (ORDER BY duration_ms) AS rank,
        COUNT(*) OVER () AS duration_count
      FROM filtered
      WHERE duration_ms IS NOT NULL
    )
    SELECT
      (SELECT COUNT(*) FROM filtered) AS counted,
      (SELECT COUNT(*) FROM filtered WHERE status IN ('error', 'interrupted')) AS failed,
      (SELECT SUM(cost_usd) FROM filtered WHERE cost_usd IS NOT NULL) AS total_cost_usd,
      (SELECT COUNT(*) FROM filtered WHERE cost_usd IS NOT NULL) AS costed_count,
      (SELECT duration_ms FROM ranked
        WHERE rank = CAST(duration_count * 0.50 AS INTEGER) + 1 LIMIT 1) AS p50_duration_ms,
      (SELECT duration_ms FROM ranked
        WHERE duration_count >= 4
          AND rank = CAST(duration_count * 0.95 AS INTEGER) + 1 LIMIT 1) AS p95_duration_ms
  `, params: where.params }
}

function toStats(row: MetricsRow): MetricsTurnStats {
  const counted = Number(row.counted ?? 0)
  const failed = Number(row.failed ?? 0)
  return {
    counted,
    failed,
    failureRate: counted > 0 ? failed / counted : 0,
    totalCostUsd: Number(row.costed_count ?? 0) > 0 ? Number(row.total_cost_usd ?? 0) : null,
    p50DurationMs: row.p50_duration_ms == null ? null : Number(row.p50_duration_ms),
    p95DurationMs: row.p95_duration_ms == null ? null : Number(row.p95_duration_ms),
  }
}

function volumeRead(where: WhereClause, from: number, to: number): MetricsRead {
  return { sql: `
    SELECT
      MIN(${TURN_VOLUME_BUCKET_COUNT - 1}, CAST((started_at - ?) / ? AS INTEGER)) AS bucket_index,
      COUNT(*) AS total,
      SUM(CASE WHEN provider = 'claude-code' THEN 1 ELSE 0 END) AS claude_code,
      SUM(CASE WHEN provider = 'codex' THEN 1 ELSE 0 END) AS codex,
      SUM(CASE WHEN provider = 'antigravity' THEN 1 ELSE 0 END) AS antigravity,
      SUM(CASE WHEN provider IS NULL OR provider NOT IN ('claude-code', 'codex', 'antigravity') THEN 1 ELSE 0 END) AS unknown_provider,
      COALESCE(SUM(cost_usd), 0) AS cost_usd,
      SUM(CASE WHEN cost_usd IS NOT NULL THEN 1 ELSE 0 END) AS costed_count
    FROM turns
    WHERE ${where.sql}
    GROUP BY bucket_index
    ORDER BY bucket_index
  `, params: [from, (to - from) / TURN_VOLUME_BUCKET_COUNT, ...where.params] }
}

function toVolume(rows: MetricsRow[], from: number, to: number): MetricsTurnVolumeBucket[] {
  const width = (to - from) / TURN_VOLUME_BUCKET_COUNT
  return rows.map((row) => ({
    at: from + Number(row.bucket_index) * width,
    endAt: from + (Number(row.bucket_index) + 1) * width,
    total: Number(row.total),
    claudeCode: Number(row.claude_code ?? 0),
    codex: Number(row.codex ?? 0),
    antigravity: Number(row.antigravity ?? 0),
    unknownProvider: Number(row.unknown_provider ?? 0),
    costUsd: Number(row.cost_usd ?? 0),
    costedCount: Number(row.costed_count ?? 0),
  }))
}

function pointsRead(where: WhereClause): MetricsRead {
  return { sql: `
    WITH filtered AS (
      SELECT
        trace_id, started_at, status, provider, duration_ms, cost_usd,
        SUBSTR(COALESCE(prompt, ''), 1, ${POINT_TITLE_LENGTH}) AS title,
        CASE WHEN input_tokens IS NULL AND output_tokens IS NULL THEN NULL
          ELSE COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) END AS tokens,
        ROW_NUMBER() OVER (ORDER BY started_at DESC) AS position,
        COUNT(*) OVER () AS total
      FROM turns
      WHERE ${where.sql}
    )
    SELECT trace_id, started_at, title, status, provider, duration_ms, cost_usd, tokens
    FROM filtered
    WHERE (position - 1) % ((total - 1) / ? + 1) = 0
    ORDER BY started_at
  `, params: [...where.params, TURN_POINT_LIMIT] }
}

function toPoints(rows: MetricsRow[]): MetricsTurnPoint[] {
  return rows.map((row) => ({
    traceId: String(row.trace_id),
    at: Number(row.started_at),
    title: String(row.title),
    status: String(row.status),
    provider: row.provider === null ? null : String(row.provider),
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    tokens: row.tokens === null ? null : Number(row.tokens),
  }))
}

function hostsRead(where: WhereClause): MetricsRead {
  return { sql: `
    SELECT host_id, MAX(hostname) AS hostname, COUNT(*) AS count
    FROM turns
    WHERE ${where.sql}
    GROUP BY host_id
    ORDER BY count DESC, host_id IS NOT NULL, host_id
  `, params: where.params }
}

function toHosts(rows: MetricsRow[]): MetricsTurnHost[] {
  return rows.map((row) => ({
    hostId: row.host_id === null ? null : String(row.host_id),
    hostname: row.hostname === null ? null : String(row.hostname),
    count: Number(row.count),
  }))
}

export async function turnPage(input: MetricsTurnPageRequest, visible: InsightFilter): Promise<MetricsTurnPageResult> {
  const request = normalizedRequest(input)
  const where = whereClause(request, visible, true)
  const sortSql = SORT_SQL[request.sort.field]
  const direction = request.sort.dir.toUpperCase()
  const readPage = (pageIndex: number) => runCompiledSql(`
    SELECT ${TURN_COLUMNS.join(', ')}
    FROM turns
    WHERE ${where.sql}
    ORDER BY ${sortSql} ${direction}, started_at DESC, span_id DESC
    LIMIT ? OFFSET ?
  `, [...where.params, request.pageSize, pageIndex * request.pageSize], 'turns')
  const page = await readPage(request.pageIndex)
  if (page.rows.length > 0 || request.pageIndex === 0) return { page, pageIndex: request.pageIndex, pageSize: request.pageSize }
  const [count] = await readMetrics([countRead(where)])
  const lastPage = Math.max(0, Math.ceil(Number(count.rows[0].total) / request.pageSize) - 1)
  return { page: await readPage(lastPage), pageIndex: lastPage, pageSize: request.pageSize }
}

export async function turnListingSummary(input: MetricsTurnFilter, visible: InsightFilter): Promise<Omit<MetricsTurnListingSummary, 'pull'>> {
  const filter = normalizedFilter(input)
  const { from, to } = filter.timeRange
  const filteredWhere = whereClause(filter, visible, true)
  const [count, statusCounts, stats, volume, hosts, points] = await readMetrics([
    countRead(filteredWhere),
    statusCountsRead(whereClause(filter, visible, false)),
    statsRead(filteredWhere),
    volumeRead(filteredWhere, from, to),
    hostsRead(whereClause(filter, visible, false, false)),
    pointsRead(filteredWhere),
  ])
  return {
    totalRows: Number(count.rows[0].total),
    statusCounts: toStatusCounts(statusCounts.rows[0]),
    stats: toStats(stats.rows[0]),
    volume: toVolume(volume.rows, from, to),
    hosts: toHosts(hosts.rows),
    points: toPoints(points.rows),
  }
}
