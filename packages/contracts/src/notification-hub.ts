
import { z } from 'zod'
import { shareRoleSchema } from './sharing'
import { attributionSchema, type Attribution } from './user'

export const NOTIFICATION_HUB_VERSION = 2

export const NOTIFICATION_PAGE_DEFAULT = 50
export const NOTIFICATION_PAGE_MAX = 100
export const NOTIFICATION_COUNT_CAP = 100


export const notificationPrSchema = z.object({
  host: z.string().min(1),
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  url: z.string().optional(),
})
export type NotificationPr = z.infer<typeof notificationPrSchema>

export const notificationResourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('work'), workId: z.string().min(1), revisionId: z.number().int().optional() }),
  z.object({ kind: z.literal('issue'), issueId: z.string().min(1) }),
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('pr'), pr: notificationPrSchema }),
  z.object({
    kind: z.literal('automation'),
    automationId: z.string().min(1),
    runId: z.string().min(1),
    sessionId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('review_job'),
    job: z.enum(['guide', 'lens']),
    pr: notificationPrSchema,
    lensId: z.string().optional(),
  }),
  z.object({ kind: z.literal('app'), appId: z.string().min(1), slug: z.string().min(1) }),
])
export type NotificationResource = z.infer<typeof notificationResourceSchema>


export const notificationFactsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('work.review_requested'), message: z.string().max(2000).optional() }),
  z.object({ kind: z.literal('work.review_decided'), decision: z.enum(['approved', 'changes_requested', 'commented']) }),
  z.object({ kind: z.literal('issue.assigned') }),
  z.object({ kind: z.literal('pr.assigned') }),
  z.object({ kind: z.literal('pr.review_requested') }),
  z.object({ kind: z.literal('automation.finished'), status: z.enum(['succeeded', 'failed', 'cancelled']) }),
  z.object({ kind: z.literal('review_job.finished'), status: z.enum(['ready', 'failed']), error: z.string().max(500).optional() }),
  z.object({ kind: z.literal('mention'), threadId: z.string().optional() }),
  z.object({ kind: z.literal('session.shared'), role: shareRoleSchema, teamId: z.string().optional() }),
  z.object({ kind: z.literal('session.unshared') }),
  z.object({ kind: z.literal('app.signal'), signal: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('session.answer_requested'), request: z.enum(['permission', 'question']) }),
])
export type NotificationFacts = z.infer<typeof notificationFactsSchema>
export type NotificationKind = NotificationFacts['kind']

export const NOTIFICATION_KINDS = [
  'work.review_requested', 'work.review_decided', 'issue.assigned', 'pr.assigned', 'pr.review_requested',
  'automation.finished', 'review_job.finished', 'mention', 'session.shared', 'session.unshared', 'app.signal',
  'session.answer_requested',
] as const satisfies readonly NotificationKind[]

export const OTHER_PERSON_KINDS: ReadonlySet<NotificationKind> = new Set([
  'work.review_requested', 'work.review_decided', 'issue.assigned', 'pr.assigned', 'pr.review_requested', 'mention',
  'session.shared', 'session.unshared', 'session.answer_requested',
])

export const notificationSummarySchema = z.object({
  title: z.string().max(300),
  detail: z.string().max(500).optional(),
})
export type NotificationSummary = z.infer<typeof notificationSummarySchema>

export interface HubNotification {
  id: string
  eventId: string
  activityId?: string
  organizationId: string
  facts: NotificationFacts
  resource: NotificationResource
  by: Attribution
  createdAt: number
  summary: NotificationSummary
  readAt: number | null
  archivedAt: number | null
}

export const hubNotificationSchema: z.ZodType<HubNotification> = z.object({
  id: z.string(),
  eventId: z.string(),
  activityId: z.string().optional(),
  organizationId: z.string(),
  facts: notificationFactsSchema,
  resource: notificationResourceSchema,
  by: attributionSchema,
  createdAt: z.number(),
  summary: notificationSummarySchema,
  readAt: z.number().nullable(),
  archivedAt: z.number().nullable(),
})


export const notificationViewSchema = z.enum(['unread', 'all', 'archived'])
export type NotificationView = z.infer<typeof notificationViewSchema>

export const notificationFilterSchema = z.object({
  view: notificationViewSchema.default('all'),
  kinds: z.array(z.enum(NOTIFICATION_KINDS)).max(NOTIFICATION_KINDS.length).optional(),
})
export type NotificationFilter = z.infer<typeof notificationFilterSchema>

export const notificationListRequestSchema = z.object({
  filter: notificationFilterSchema.default({ view: 'all' }),
  cursor: z.string().max(2000).optional(),
  limit: z.number().int().min(1).max(NOTIFICATION_PAGE_MAX).default(NOTIFICATION_PAGE_DEFAULT),
})
export type NotificationListRequest = z.input<typeof notificationListRequestSchema>

export interface NotificationPage {
  items: HubNotification[]
  cursor: string | null
}

export interface NotificationCount {
  unread: number
  isCapped: boolean
}


export const notificationSetReadSchema = z.object({ id: z.string().min(1), read: z.boolean() })
export type NotificationSetRead = z.infer<typeof notificationSetReadSchema>

export const notificationSetArchivedSchema = z.object({ id: z.string().min(1), archived: z.boolean() })
export type NotificationSetArchived = z.infer<typeof notificationSetArchivedSchema>

export type NotificationStateResult =
  | { ok: true; notification: HubNotification }
  | { ok: false; reason: 'not_found' }

export type NotificationsChanged = Record<string, never>

export interface NotificationHubCapability {
  version: number
}
