




import { z } from 'zod'
import {
  TURN_VOLUME_BUCKET_COUNT,
  type MetricsGapCategory,
  type MetricsSpanAttrs,
  type MetricsTurnSortField,
  type MetricsTurnStatus,
  type MetricsTurnTrace,
} from './observability-types'

export const ORGANIZATION_INSIGHTS_MAX_PAGE_SIZE = 100

const TURN_STATUSES = ['ok', 'error', 'interrupted'] as const satisfies readonly MetricsTurnStatus[]

export const ORGANIZATION_INSIGHTS_SORT_FIELDS = [
  'started_at',
  'duration_ms',
  'cost_usd',
  'tokens',
  'model',
  'session_id',
  'prompt',
  'host',
  'user',
] as const satisfies readonly MetricsTurnSortField[]

const idSchema = z.string().min(1).max(128)

const turnFilterFields = {
  from: z.coerce.number(),
  to: z.coerce.number(),
  status: z.enum(TURN_STATUSES).optional(),
  search: z.string().max(200).optional(),
  hostId: idSchema.optional(),
  userId: idSchema.optional(),
}

const orderedWindow = (filter: { from: number; to: number }) => filter.to > filter.from
const orderedWindowIssue = { message: 'to must be after from', path: ['to'] }

export const organizationInsightsFilterSchema = z.object(turnFilterFields).refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsFilter = z.infer<typeof organizationInsightsFilterSchema>

export const organizationInsightsPageRequestSchema = z
  .object({
    ...turnFilterFields,
    pageIndex: z.coerce.number().int().nonnegative(),
    pageSize: z.coerce.number().int().min(1).max(ORGANIZATION_INSIGHTS_MAX_PAGE_SIZE),
    sortField: z.enum(ORGANIZATION_INSIGHTS_SORT_FIELDS),
    sortDir: z.enum(['asc', 'desc']),
  })
  .refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsPageRequest = z.infer<typeof organizationInsightsPageRequestSchema>

export const organizationInsightsTraceRequestSchema = z.object({
  hostId: idSchema,
  traceId: z.string().min(1).max(128),
})
export type OrganizationInsightsTraceRequest = z.infer<typeof organizationInsightsTraceRequestSchema>


export const organizationInsightsTurnSchema = z.object({
  traceId: z.string(),
  sessionId: z.string().nullable(),
  startedAt: z.number(),
  durationMs: z.number().nullable(),
  status: z.string(),
  model: z.string().nullable(),
  provider: z.string().nullable(),
  origin: z.string().nullable(),
  promptSource: z.string().nullable(),
  prompt: z.string(),
  taskTitle: z.string().nullable(),
  costUsd: z.number().nullable(),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  toolCallCount: z.number().nullable(),
  hostId: z.string(),
  hostname: z.string().nullable(),
  userEmail: z.string().nullable(),
})
export type OrganizationInsightsTurn = z.infer<typeof organizationInsightsTurnSchema>

export const organizationInsightsPageSchema = z.object({
  rows: z.array(organizationInsightsTurnSchema),
  pageIndex: z.number().int().nonnegative(),
  pageSize: z.number().int().positive(),
})
export type OrganizationInsightsPage = z.infer<typeof organizationInsightsPageSchema>

export const organizationInsightsChoiceSchema = z.object({
  id: z.string(),
  label: z.string().nullable(),
  count: z.number().int().nonnegative(),
})
export type OrganizationInsightsChoice = z.infer<typeof organizationInsightsChoiceSchema>

export const organizationInsightsSummarySchema = z.object({
  totalRows: z.number().int().nonnegative(),
  statusCounts: z.object({ ok: z.number(), error: z.number(), interrupted: z.number() }),
  stats: z.object({
    counted: z.number(),
    failed: z.number(),
    failureRate: z.number(),
    totalCostUsd: z.number().nullable(),
    p50DurationMs: z.number().nullable(),
    p95DurationMs: z.number().nullable(),
  }),
  volume: z.array(
    z.object({
      at: z.number(),
      endAt: z.number(),
      total: z.number(),
      claudeCode: z.number(),
      codex: z.number(),
      antigravity: z.number(),
      unknownProvider: z.number(),
      costUsd: z.number(),
      costedCount: z.number(),
    }),
  ).max(TURN_VOLUME_BUCKET_COUNT),
  hosts: z.array(organizationInsightsChoiceSchema),
  users: z.array(organizationInsightsChoiceSchema),
})
export type OrganizationInsightsSummary = z.infer<typeof organizationInsightsSummarySchema>

const GAP_CATEGORIES = [
  'provider_startup',
  'before_first_activity',
  'between_activities',
  'provider_completion',
  'turn_settlement',
  'after_last_provider_event',
  'provider_wait',
] as const satisfies readonly MetricsGapCategory[]

const anyObject = z.looseObject({})
const spanAttributesSchema = z.custom<MetricsSpanAttrs>((value) => anyObject.safeParse(value).success)

const traceSchema = z.object({
  traceId: z.string(),
  spans: z.array(
    z.object({
      spanId: z.string(),
      parentSpanId: z.string().nullable(),
      traceId: z.string(),
      kind: z.string(),
      name: z.string(),
      service: z.string(),
      sessionId: z.string().nullable(),
      provider: z.string().nullable(),
      model: z.string().nullable(),
      projectRoot: z.string().nullable(),
      origin: z.string().nullable(),
      startedAt: z.number(),
      endedAt: z.number().nullable(),
      durationMs: z.number().nullable(),
      status: z.string(),
      attrs: spanAttributesSchema,
      hostId: z.string().nullable().optional(),
    }),
  ),
  logEvents: z.array(
    z.object({
      traceId: z.string(),
      spanId: z.string(),
      occurredAt: z.number(),
      level: z.enum(['debug', 'info', 'warn', 'error']),
      name: z.string(),
      tag: z.string(),
      file: z.string(),
      attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
    }),
  ),
  providerWaitMs: z.number().nullable(),
  gapSegments: z.array(
    z.object({ category: z.enum(GAP_CATEGORIES), startedAt: z.number(), endedAt: z.number(), durationMs: z.number() }),
  ),
}) satisfies z.ZodType<MetricsTurnTrace>

export const organizationInsightsTraceSchema = z.object({
  turn: organizationInsightsTurnSchema,
  trace: traceSchema,
})
export type OrganizationInsightsTrace = z.infer<typeof organizationInsightsTraceSchema>


const base = (organizationId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/insights`

function query(values: { [name: string]: string | number | undefined }): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(name, String(value))
  }
  return params.toString()
}

export const organizationInsightsSummaryPath = (organizationId: string, filter: OrganizationInsightsFilter): string =>
  `${base(organizationId)}/summary?${query(filter)}`

export const organizationInsightsTurnsPath = (organizationId: string, request: OrganizationInsightsPageRequest): string =>
  `${base(organizationId)}/turns?${query(request)}`

export const organizationInsightsTracePath = (organizationId: string, request: OrganizationInsightsTraceRequest): string =>
  `${base(organizationId)}/trace?${query(request)}`

export const organizationInsightsPagePath = (organizationId: string): string =>
  `/insights/org/${encodeURIComponent(organizationId)}`
