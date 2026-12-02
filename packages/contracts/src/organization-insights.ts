// ─── Organization Insights (docs/insights.md "Organization scope") ───
//
// The account plane's read-only routes over one organization's turns, as the
// mirror stored them in Solus Cloud. What each member sees is one rule
// (docs/insights-visibility.md): owners and admins see every turn, a member their
// own and, when the organization allows it, their teams'. The Insights page reads
// them in its Organization scope on desktop and web; the queries are fixed, so the
// page has no SQL console in this scope.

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
  /** Epoch milliseconds; `to` is exclusive. */
  from: z.coerce.number(),
  to: z.coerce.number(),
  status: z.enum(TURN_STATUSES).optional(),
  search: z.string().max(200).optional(),
  /** One host's turns. */
  hostId: idSchema.optional(),
  /** One member's turns, by user id. */
  userId: idSchema.optional(),
}

const orderedWindow = (filter: { from: number; to: number }) => filter.to > filter.from
const orderedWindowIssue = { message: 'to must be after from', path: ['to'] }

/** What narrows the summary and the turn list. Query parameters, so numbers arrive as text. */
export const organizationInsightsFilterSchema = z.object(turnFilterFields).refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsFilter = z.infer<typeof organizationInsightsFilterSchema>

/** One page of the turn list. */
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
  userEmail: z.string().nullable(),
})
export type OrganizationInsightsTurn = z.infer<typeof organizationInsightsTurnSchema>

export const organizationInsightsPageSchema = z.object({
  rows: z.array(organizationInsightsTurnSchema),
  pageIndex: z.number().int().nonnegative(),
  pageSize: z.number().int().positive(),
})
export type OrganizationInsightsPage = z.infer<typeof organizationInsightsPageSchema>

/** A member or host with turns the caller may see in the window: one choice of the Member or Host filter. */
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
  /** `TURN_VOLUME_BUCKET_COUNT` intervals across the window, as the host's own summary. */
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
  /** Every host and member with turns the caller may see in the window, whatever the filter names, busiest first. */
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

/** One turn the caller may see, and its waterfall. Any other turn is a 404. */
export const organizationInsightsTraceSchema = z.object({
  turn: organizationInsightsTurnSchema,
  trace: traceSchema,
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
export const organizationInsightsSummaryPath = (organizationId: string, filter: OrganizationInsightsFilter): string =>
  `${base(organizationId)}/summary?${query(filter)}`

/** `GET`: one page of the turn list. */
export const organizationInsightsTurnsPath = (organizationId: string, request: OrganizationInsightsPageRequest): string =>
  `${base(organizationId)}/turns?${query(request)}`

/** `GET`: one turn's waterfall. */
export const organizationInsightsTracePath = (organizationId: string, request: OrganizationInsightsTraceRequest): string =>
  `${base(organizationId)}/trace?${query(request)}`

/**
 * The web client's Insights page in an organization's scope, on the account origin
 * (the workspace route `/insights/org/<id>`). The console's old Observability page
 * and the phone's link open it.
 */
export const organizationInsightsPagePath = (organizationId: string): string =>
  `/insights/org/${encodeURIComponent(organizationId)}`
