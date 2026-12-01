// ─── Organization Insights (docs/insights.md "Organization scope") ───
//
// The account plane's read-only routes over one organization's turns: every
// member's turns from every host that sends Insights, as the mirror stored them
// in Solus Cloud. Only an owner of the organization reads them. The Insights page
// reads them in its Organization scope on desktop and web; the queries are fixed,
// so the page has no SQL console in this scope.

import { z } from 'zod'
import type {
  MetricsGapCategory,
  MetricsSpanAttrs,
  MetricsTurnStatus,
  MetricsTurnTrace,
} from './observability-types'

export const ORGANIZATION_INSIGHTS_MAX_PAGE_SIZE = 100
/** The most bars the chart of turns asks for. */
export const ORGANIZATION_INSIGHTS_MAX_BUCKETS = 400

const TURN_STATUSES = ['ok', 'error', 'interrupted'] as const satisfies readonly MetricsTurnStatus[]

const idSchema = z.string().min(1).max(128)

const turnFilterFields = {
  /** Epoch milliseconds; `to` is exclusive. */
  from: z.coerce.number(),
  to: z.coerce.number(),
  status: z.enum(TURN_STATUSES).optional(),
  search: z.string().max(200).optional(),
  /** One host's turns. */
  hostId: idSchema.optional(),
  /** One member's turns, by user id. */
  userId: idSchema.optional(),
  /** One model's turns. */
  model: z.string().min(1).max(200).optional(),
}

const orderedWindow = (filter: { from: number; to: number }) => filter.to > filter.from
const orderedWindowIssue = { message: 'to must be after from', path: ['to'] }

/** What narrows the turn list. Query parameters, so numbers arrive as text. */
export const organizationInsightsFilterSchema = z.object(turnFilterFields).refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsFilter = z.infer<typeof organizationInsightsFilterSchema>

/**
 * The summary takes the filter and the chart's bars: each bar is `bucketMs` wide and
 * the first starts at `bucketStart`, at or before `from`, so a client can align bars
 * to its own local days or hours.
 */
export const organizationInsightsSummaryRequestSchema = z
  .object({
    ...turnFilterFields,
    bucketStart: z.coerce.number(),
    bucketMs: z.coerce.number().int().min(60_000),
  })
  .refine(orderedWindow, orderedWindowIssue)
  .refine((request) => request.bucketStart <= request.from, { message: 'bucketStart must not be after from', path: ['bucketStart'] })
  .refine((request) => (request.to - request.bucketStart) / request.bucketMs <= ORGANIZATION_INSIGHTS_MAX_BUCKETS, {
    message: 'too many buckets',
    path: ['bucketMs'],
  })
export type OrganizationInsightsSummaryRequest = z.infer<typeof organizationInsightsSummaryRequestSchema>

/** One page of the turn list, newest first. */
export const organizationInsightsPageRequestSchema = z
  .object({
    ...turnFilterFields,
    pageIndex: z.coerce.number().int().nonnegative(),
    pageSize: z.coerce.number().int().min(1).max(ORGANIZATION_INSIGHTS_MAX_PAGE_SIZE),
  })
  .refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsPageRequest = z.infer<typeof organizationInsightsPageRequestSchema>

/** One turn's spans: a trace id is unique only on the host that recorded it. */
export const organizationInsightsTraceRequestSchema = z.object({
  hostId: idSchema,
  traceId: z.string().min(1).max(128),
})
export type OrganizationInsightsTraceRequest = z.infer<typeof organizationInsightsTraceRequestSchema>

// ── Responses ──

/** One turn of the organization, as the turn list shows it. */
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
  /** The host that ran the turn. */
  hostId: z.string(),
  hostname: z.string().nullable(),
  /** The member who ran the turn, as their host verified it. */
  userId: z.string().nullable(),
  userEmail: z.string().nullable(),
  /** The member's name on their account; null when the account is gone. */
  userName: z.string().nullable(),
})
export type OrganizationInsightsTurn = z.infer<typeof organizationInsightsTurnSchema>

export const organizationInsightsPageSchema = z.object({
  rows: z.array(organizationInsightsTurnSchema),
  pageIndex: z.number().int().nonnegative(),
  pageSize: z.number().int().positive(),
})
export type OrganizationInsightsPage = z.infer<typeof organizationInsightsPageSchema>

/** A member or host with turns in the window: one choice of the Member or Host filter. */
export const organizationInsightsChoiceSchema = z.object({
  id: z.string(),
  label: z.string().nullable(),
  count: z.number().int().nonnegative(),
})
export type OrganizationInsightsChoice = z.infer<typeof organizationInsightsChoiceSchema>

/** The totals, the chart, and the filter choices for every turn the filter matches. */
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
  /** The bars the request asked for that hold a turn; a bar with none is left out. */
  volume: z.array(z.object({ at: z.number(), total: z.number(), failed: z.number() })),
  /** Every host, member, and model with turns in the window, whatever the filter names, busiest first. */
  hosts: z.array(organizationInsightsChoiceSchema),
  users: z.array(organizationInsightsChoiceSchema),
  models: z.array(organizationInsightsChoiceSchema),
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

/** A span's attributes are the host emitter's record; the waterfall reads only the ones the registry declares. */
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

/** One turn and its waterfall; each is null when the organization no longer stores it. */
export const organizationInsightsTraceSchema = z.object({
  turn: organizationInsightsTurnSchema.nullable(),
  trace: traceSchema.nullable(),
})
export type OrganizationInsightsTrace = z.infer<typeof organizationInsightsTraceSchema>

// ── Paths ──

const base = (organizationId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/insights`

function query(values: { [name: string]: string | number | undefined }): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(name, String(value))
  }
  return params.toString()
}

/** `GET`: the summary of the turns the filter matches. */
export const organizationInsightsSummaryPath = (organizationId: string, request: OrganizationInsightsSummaryRequest): string =>
  `${base(organizationId)}/summary?${query(request)}`

/** `GET`: one page of the turn list. */
export const organizationInsightsTurnsPath = (organizationId: string, request: OrganizationInsightsPageRequest): string =>
  `${base(organizationId)}/turns?${query(request)}`

/** `GET`: one turn's waterfall. */
export const organizationInsightsTracePath = (organizationId: string, request: OrganizationInsightsTraceRequest): string =>
  `${base(organizationId)}/trace?${query(request)}`
