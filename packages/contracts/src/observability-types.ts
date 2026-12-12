import type { z } from 'zod'

export type MetricsValue = string | number | boolean | null

export interface MetricsTimeRange {
  from?: number
  to?: number
}

export type MetricsFilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'in'

export interface MetricsFilter {
  field: string
  op: MetricsFilterOp
  value: string | number | boolean | Array<string | number>
}

export type MetricsTimeBucket = 'minute' | 'hour' | 'day' | 'week' | 'month'

export type MetricsGroupBy = { field: string } | { timeBucket: MetricsTimeBucket }

export type MetricsAggregateFn = 'count' | 'avg' | 'min' | 'max' | 'sum' | 'p50' | 'p95'

export interface MetricsAggregate {
  fn: MetricsAggregateFn
  field?: string
  as?: string
}

export interface MetricsQuerySpec {
  timeRange?: MetricsTimeRange
  filters?: MetricsFilter[]
  groupBy?: MetricsGroupBy[]
  aggregates?: MetricsAggregate[]
  orderBy?: Array<{ field: string; dir: 'asc' | 'desc' }>
  limit?: number
}

export interface MetricsResultColumn {
  name: string
  type?: MetricsFieldType
}

export interface MetricsQueryResult {
  columns: MetricsResultColumn[]
  rows: MetricsValue[][]
  sourceView?: string
}

export type MetricsTurnStatus = 'ok' | 'error' | 'interrupted'

export type MetricsTurnSortField =
  | 'started_at'
  | 'duration_ms'
  | 'cost_usd'
  | 'tokens'
  | 'model'
  | 'session_id'
  | 'prompt'
  | 'host'
  | 'user'

export interface MetricsTurnFilter {
  timeRange: Required<MetricsTimeRange>
  status?: MetricsTurnStatus
  search?: string
  sessionId?: string
  issueId?: string
  hostId?: string | null
}

export interface MetricsTurnPageRequest extends MetricsTurnFilter {
  pageIndex: number
  pageSize: number
  sort: { field: MetricsTurnSortField; dir: 'asc' | 'desc' }
}

export interface MetricsTurnStatusCounts {
  ok: number
  error: number
  interrupted: number
}

export interface MetricsTurnStats {
  counted: number
  failed: number
  failureRate: number
  totalCostUsd: number | null
  p50DurationMs: number | null
  p95DurationMs: number | null
}

export const TURN_VOLUME_BUCKET_COUNT = 112

export interface MetricsTurnVolumeBucket {
  at: number
  endAt: number
  total: number
  claudeCode: number
  codex: number
  antigravity: number
  unknownProvider: number
  costUsd: number
  costedCount: number
}

export const TURN_POINT_LIMIT = 2_000

export interface MetricsTurnPoint {
  traceId: string
  at: number
  title: string
  status: string
  provider: string | null
  durationMs: number | null
  costUsd: number | null
  tokens: number | null
}

export interface MetricsTurnListingSummary {
  totalRows: number
  statusCounts: MetricsTurnStatusCounts
  stats: MetricsTurnStats
  volume: MetricsTurnVolumeBucket[]
  points?: MetricsTurnPoint[]
  hosts?: MetricsTurnHost[]
  pull?: InsightPullState | null
}

export interface MetricsTurnHost {
  hostId: string | null
  hostname: string | null
  count: number
}

export interface InsightPullState {
  pulling: boolean
  error: string | null
}

export interface MetricsTurnPageResult {
  page: MetricsQueryResult
  pageIndex: number
  pageSize: number
}

export type MetricsFieldType = 'string' | 'number' | 'boolean' | 'duration'

export type MetricsFieldGroup =
  | 'identity'
  | 'dimension'
  | 'timing'
  | 'measure'
  | 'child_time'
  | 'tool'
  | 'detail'

export interface MetricsFieldDescriptor {
  name: string
  type: MetricsFieldType
  description: string
  group?: MetricsFieldGroup
}

export interface MetricsViewDescriptor {
  view: string
  kinds: string[]
  internal: boolean
  description: string
  columns: MetricsFieldDescriptor[]
}

export interface MetricsBaseTable {
  table: string
  description: string
  columns: MetricsFieldDescriptor[]
}

export interface MetricsSchema {
  views: MetricsViewDescriptor[]
  base: MetricsBaseTable
  relationships: string[]
}

export type MetricsSqlValidation =
  | { ok: true; columns: string[] }
  | { ok: false; error: string; offset?: number; guardViolation?: boolean }

export interface MetricsNlCompileResult {
  sql: string
  columns?: string[]
  ok: boolean
  error?: string
  attempts: number
}

export interface SavedMetricsQuery {
  id: string
  name: string
  form: 'spec' | 'sql'
  spec?: MetricsQuerySpec
  sql?: string
  createdAt: number
  updatedAt: number
}


export interface MetricsSpan {
  spanId: string
  parentSpanId: string | null
  traceId: string
  kind: string
  name: string
  service: string
  sessionId: string | null
  provider: string | null
  model: string | null
  projectRoot: string | null
  origin: string | null
  startedAt: number
  endedAt: number | null
  durationMs: number | null
  status: string
  attrs: MetricsSpanAttrs
  hostId?: string | null
}

export interface MetricsSpanAttrs {
  costUsd?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  interTurnIdleMs?: number
  timeToFirstActivityMs?: number
  timeToFirstTextMs?: number
  timeToFirstProviderEventMs?: number
  timeToLastProviderEventMs?: number
  timeToProviderCompleteMs?: number
  automationName?: string
  automationId?: string
  taskTitle?: string
  issueId?: string
  projectName?: string
  branch?: string
  hostname?: string
  hostOs?: string
  promptSource?: string
  requestedModel?: string
  contextWindow?: number
  contextUsedTokens?: number
  isResume?: boolean
  hasThinking?: boolean
  prompt?: string
  promptTruncated?: boolean
  systemPrompt?: string
  systemPromptChars?: number
  systemPromptTruncated?: boolean
  response?: string
  responseChars?: number
  responseTruncated?: boolean

  promptChars?: number
  reasoningEffort?: string
  toolCallCount?: number
  permissionDenialCount?: number

  input?: string
  inputTruncated?: boolean
  declined?: boolean
  providerDurationMs?: number
  isSubagent?: boolean
  parentToolUseId?: string

  error?: string
  exitCode?: number
  outcomeStatus?: string

  decision?: string
  questionCount?: number

  trigger?: string

  thought?: string

  blocking?: boolean
  toolUseId?: string

  timedOut?: boolean

  step?: string
  fn?: string
  file?: string

  category?: MetricsGapCategory
  description?: string
}

export function isMetricsSpanAttrs(value: MetricsSpanAttrs | z.core.util.JSONType): value is MetricsSpanAttrs {
  return value instanceof Object && !Array.isArray(value)
}

export type MetricsGapCategory =
  | 'provider_startup'
  | 'before_first_activity'
  | 'between_activities'
  | 'provider_completion'
  | 'turn_settlement'
  | 'after_last_provider_event'
  | 'provider_wait'

export interface MetricsGapSegment {
  category: MetricsGapCategory
  startedAt: number
  endedAt: number
  durationMs: number
}

export type MetricsLogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface MetricsLogEvent {
  traceId: string
  spanId: string
  occurredAt: number
  level: MetricsLogLevel
  name: string
  tag: string
  file: string
  attrs: Record<string, string | number | boolean>
}

export interface MetricsTurnTrace {
  traceId: string
  spans: MetricsSpan[]
  logEvents: MetricsLogEvent[]
  providerWaitMs: number | null
  gapSegments: MetricsGapSegment[]
}

export interface MetricsTurnSummary {
  turnNumber: number
  traceId: string
  startedAt: number
  endedAt: number | null
  durationMs: number | null
  status: string
  model: string | null
  origin: string | null
  promptSource: string | null
  prompt: string | null
  costUsd: number | null
  inputTokens: number | null
  outputTokens: number | null
  contextUsedTokens?: number | null
  toolCallCount: number | null
}

export const TURN_FLAG_KINDS = ['good', 'bad_answer', 'too_slow', 'expensive'] as const
export type TurnFlagKind = (typeof TURN_FLAG_KINDS)[number]

export interface TurnFlag {
  traceId: string
  kind: TurnFlagKind
  note: string
  createdAt: number
  updatedAt: number
}

export interface MetricsSessionSummary {
  sessionId: string
  issueId?: string | null
  taskTitle?: string | null
  turnCount: number
  totalDurationMs: number
  totalCostUsd: number | null
  totalInputTokens: number
  totalOutputTokens: number
  turns: MetricsTurnSummary[]
}
