import { z } from 'zod'
import { apiDatetimeSchema, apiPageSchema } from './api-fields'
import { TURN_VOLUME_BUCKET_COUNT, type MetricsGapCategory, type MetricsTurnStatus } from './observability-types'
import { pageCursorSchema, pageLimitSchema } from './solus-api/queries'
import { workspaceInsightEventSchema, workspaceInsightIdSchema, workspaceInsightSpanSchema } from './solus-api/schemas'

export const organizationInsightsTurnStatusSchema = z.enum(['ok', 'error', 'interrupted'] as const satisfies readonly MetricsTurnStatus[])

const idSchema = z.string().min(1).max(128)

const turnFilterFields = {
  since: apiDatetimeSchema.meta({ description: 'The first start time, inclusive.' }),
  until: apiDatetimeSchema.meta({ description: 'The last start time, exclusive.' }),
  status: organizationInsightsTurnStatusSchema.optional().meta({ description: 'Only the turns with this status.' }),
  search: z.string().max(200).optional().meta({ description: 'Words in the prompt, the session id, the model, the provider, or the person.' }),
  hostId: idSchema.optional().meta({ description: 'Only the turns of this host.' }),
  userId: idSchema.optional().meta({ description: 'Only the turns of this person.' }),
}

const orderedWindow = (filter: { since: string; until: string }) => Date.parse(filter.until) > Date.parse(filter.since)
const orderedWindowIssue = { message: '`until` must be after `since`.', path: ['until'] }

export const organizationInsightsFilterSchema = z.strictObject(turnFilterFields).refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsFilter = z.input<typeof organizationInsightsFilterSchema>

export const organizationInsightsSortSchema = z.enum([
  'startedAt', 'durationMs', 'costUsd', 'tokens', 'model', 'sessionId', 'prompt', 'host', 'user',
])
export type OrganizationInsightsSort = z.infer<typeof organizationInsightsSortSchema>

export const organizationInsightsPageRequestSchema = z.strictObject({
  ...turnFilterFields,
  limit: pageLimitSchema,
  cursor: pageCursorSchema,
  sort: organizationInsightsSortSchema.default('startedAt').meta({ description: 'The value that sorts the list.' }),
  direction: z.enum(['asc', 'desc']).default('desc').meta({ description: 'The direction of the sort.' }),
}).refine(orderedWindow, orderedWindowIssue)
export type OrganizationInsightsPageRequest = Omit<z.input<typeof organizationInsightsPageRequestSchema>, 'limit'> & { limit?: number }

export const organizationInsightsTurnSchema = z.object({
  id: workspaceInsightIdSchema,
  traceId: z.string(),
  sessionId: z.string().nullable(),
  startedAt: apiDatetimeSchema,
  durationMs: z.number().nullable(),
  status: z.string(),
  model: z.string().nullable(),
  provider: z.string().nullable(),
  origin: z.string().nullable(),
  promptSource: z.string().nullable(),
  prompt: z.string().meta({ description: 'The first 200 characters of the prompt.' }),
  taskTitle: z.string().nullable(),
  costUsd: z.number().nullable(),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  toolCallCount: z.number().nullable(),
  hostId: z.string(),
  hostname: z.string().nullable(),
  userEmail: z.string().nullable(),
}).meta({ description: 'One agent turn. A cost or a count that is not known is null.' })
export type OrganizationInsightsTurn = z.infer<typeof organizationInsightsTurnSchema>

export const organizationInsightsPageSchema = apiPageSchema(organizationInsightsTurnSchema)
export type OrganizationInsightsPage = z.infer<typeof organizationInsightsPageSchema>

export const organizationInsightsChoiceSchema = z.object({
  id: z.string(),
  label: z.string().nullable(),
  count: z.number().int().nonnegative(),
})
export type OrganizationInsightsChoice = z.infer<typeof organizationInsightsChoiceSchema>

export const organizationInsightsSummarySchema = z.object({
  totalCount: z.number().int().nonnegative(),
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
      startedAt: apiDatetimeSchema,
      endedAt: apiDatetimeSchema,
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

export const organizationInsightsGapSchema = z.object({
  category: z.enum(GAP_CATEGORIES),
  startedAt: apiDatetimeSchema,
  endedAt: apiDatetimeSchema,
  durationMs: z.number(),
}).meta({ description: 'A time in the turn when no step ran.' })

export const organizationInsightsTurnDetailSchema = organizationInsightsTurnSchema.extend({
  spans: z.array(workspaceInsightSpanSchema),
  events: z.array(workspaceInsightEventSchema),
  gaps: z.array(organizationInsightsGapSchema),
  providerWaitMs: z.number().nullable(),
}).meta({ description: 'One agent turn with all its steps, log entries, and times when no step ran.' })
export type OrganizationInsightsTurnDetail = z.infer<typeof organizationInsightsTurnDetailSchema>

export const organizationInsightsPagePath = (organizationId: string): string =>
  `/insights/org/${encodeURIComponent(organizationId)}`
