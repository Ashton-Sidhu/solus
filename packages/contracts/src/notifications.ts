import { z } from 'zod'
import { keysIn } from './keys'
import { shareRoleSchema } from './sharing'
import { attributionSchema } from './user'

export const NOTIFICATIONS_VERSION = 5

export const NOTIFICATION_PAGE_DEFAULT = 50
export const NOTIFICATION_PAGE_MAX = 100
export const NOTIFICATION_COUNT_CAP = 100
export const NOTIFICATION_EVENTS_KEPT = 50
export const NOTIFICATION_TITLE_MAX = 300
export const MACHINE_SESSIONS_NAMED = 20
export const NOTIFICATION_TEXT_MAX = 500


export const notificationPrSchema = z.object({
  host: z.string().min(1),
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: z.number().int().positive(),
  url: z.string().optional(),
})
export type NotificationPr = z.infer<typeof notificationPrSchema>

export const notificationSubjectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1), requestId: z.string().min(1).optional() }),
  z.object({
    kind: z.literal('work'),
    workId: z.string().min(1),
    revisionId: z.number().int().optional(),
    threadId: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal('issue'), issueId: z.string().min(1) }),
  z.object({
    kind: z.literal('pull-request'),
    pr: notificationPrSchema,
    tab: z.enum(['guide', 'lens']).optional(),
    lensId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('automation'),
    automationId: z.string().min(1),
    runId: z.string().min(1).optional(),
    sessionId: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal('machine'), hostId: z.string().min(1) }),
  z.object({ kind: z.literal('service'), installationId: z.string().min(1) }),
  z.object({
    kind: z.literal('app'),
    appId: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
    thread: z.string().min(1).max(200),
    route: z.string().regex(/^#/).max(2048).optional(),
  }),
])
export type NotificationSubject = z.infer<typeof notificationSubjectSchema>
export type NotificationSubjectKind = NotificationSubject['kind']
export type NotificationSubjectOf<K extends NotificationSubjectKind> = Extract<NotificationSubject, { kind: K }>

export function subjectKey(subject: NotificationSubject): string {
  switch (subject.kind) {
    case 'session': return `session:${subject.sessionId}`
    case 'work': return `work:${subject.workId}`
    case 'issue': return `issue:${subject.issueId}`
    case 'pull-request': {
      const { host, owner, repo, number } = subject.pr
      return `pull-request:${host}/${owner}/${repo}#${number}`.toLowerCase()
    }
    case 'automation': return `automation:${subject.automationId}`
    case 'app': return `app:${subject.appId}:${subject.thread}`
    case 'machine': return `machine:${subject.hostId}`
    case 'service': return `service:${subject.installationId}`
  }
}


export const NOTIFICATION_ALERTS = ['loud', 'quiet', 'none'] as const
export type NotificationAlert = (typeof NOTIFICATION_ALERTS)[number]

export const INBOX_NOTIFICATION_GROUPS = ['reviews', 'assigned', 'pull_requests', 'mentions', 'results', 'shares', 'apps'] as const
export const NOTIFICATION_GROUPS = ['questions', 'completions', 'failures', ...INBOX_NOTIFICATION_GROUPS] as const
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number]

export const NOTIFICATION_CHANNELS = ['toast', 'sound', 'system'] as const
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number]

export const NOTIFICATION_MUTED_MAX = 500

export const notificationAlertSchema = z.enum(NOTIFICATION_ALERTS)

export const notificationSettingsSchema = z.object({
  channels: z.object({
    toast: z.boolean().default(true),
    sound: z.boolean().default(true),
    system: z.boolean().default(true),
  }).prefault({}),
  levels: z.preprocess((levels) => {
    if (z.util.isPlainObject(levels) && 'runs' in levels && !('failures' in levels)) {
      return { ...levels, failures: levels.runs }
    }
    return levels
  }, z.object({
    questions: notificationAlertSchema.default('quiet'),
    completions: notificationAlertSchema.default('none'),
    failures: notificationAlertSchema.default('quiet'),
    reviews: notificationAlertSchema.default('loud'),
    assigned: notificationAlertSchema.default('quiet'),
    pull_requests: notificationAlertSchema.default('quiet'),
    mentions: notificationAlertSchema.default('loud'),
    results: notificationAlertSchema.default('quiet'),
    shares: notificationAlertSchema.default('quiet'),
    apps: notificationAlertSchema.default('quiet'),
  } satisfies Record<NotificationGroup, z.ZodType>)).prefault({}),
  muted: z.array(z.string().min(1).max(1000)).max(NOTIFICATION_MUTED_MAX).default([]),
})
export type NotificationSettings = z.output<typeof notificationSettingsSchema>

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = notificationSettingsSchema.parse({})

interface NotificationKindRule<K extends string> {
  facts: z.ZodObject<{ kind: z.ZodLiteral<K> }>
  subjects: readonly NotificationSubjectKind[]
  asks: boolean | 'when_failed' | 'when_needs_you' | 'when_no_agent_watches' | 'when_changes_requested'
  group: NotificationGroup
  actorCanReceive: boolean
}

function defineNotificationKinds<const T extends { [K in keyof T]: NotificationKindRule<K & string> }>(kinds: T): T {
  return kinds
}

const jobStatusSchema = z.enum(['ready', 'failed'])
const reviewDecisionSchema = z.enum(['approved', 'changes_requested', 'commented'])
export type ReviewDecision = z.infer<typeof reviewDecisionSchema>

export const permissionAskSchema = z.object({
  kind: z.literal('permission'),
  tool: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string(), kind: z.enum(['allow', 'deny']) })),
  takesFeedback: z.boolean(),
})
export type PermissionAsk = z.infer<typeof permissionAskSchema>

export const questionAskSchema = z.object({
  kind: z.literal('question'),
  answer: z.object({ key: z.string(), options: z.array(z.string()), multiSelect: z.boolean() }).optional(),
})
export type QuestionAsk = z.infer<typeof questionAskSchema>

export const appActionInputValueSchema = z.json()

export const appNotificationActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  operation: z.string().min(1),
  input: z.record(z.string(), appActionInputValueSchema),
  resolves: z.boolean(),
})
export type AppNotificationAction = z.infer<typeof appNotificationActionSchema>

export const NOTIFICATION_KINDS = defineNotificationKinds({
  'session.answer_requested': {
    facts: z.object({ kind: z.literal('session.answer_requested'), request: z.discriminatedUnion('kind', [permissionAskSchema, questionAskSchema]) }),
    subjects: ['session'], asks: true, group: 'questions', actorCanReceive: false,
  },
  'session.approval_requested': {
    facts: z.object({ kind: z.literal('session.approval_requested'), request: permissionAskSchema }),
    subjects: ['session'], asks: true, group: 'questions', actorCanReceive: true,
  },
  'session.question_asked': {
    facts: z.object({ kind: z.literal('session.question_asked'), request: questionAskSchema }),
    subjects: ['session'], asks: true, group: 'questions', actorCanReceive: true,
  },
  'session.plan_ready': {
    facts: z.object({ kind: z.literal('session.plan_ready'), holdsRun: z.boolean() }),
    subjects: ['session'], asks: true, group: 'questions', actorCanReceive: true,
  },
  'session.failed': {
    facts: z.object({ kind: z.literal('session.failed') }),
    subjects: ['session'], asks: true, group: 'failures', actorCanReceive: true,
  },
  'session.finished': {
    facts: z.object({ kind: z.literal('session.finished') }),
    subjects: ['session'], asks: false, group: 'completions', actorCanReceive: true,
  },
  'session.shared': {
    facts: z.object({ kind: z.literal('session.shared'), role: shareRoleSchema, teamId: z.string().optional() }),
    subjects: ['session'], asks: false, group: 'shares', actorCanReceive: false,
  },
  'session.unshared': {
    facts: z.object({ kind: z.literal('session.unshared') }),
    subjects: ['session'], asks: false, group: 'shares', actorCanReceive: false,
  },
  'work.review_requested': {
    facts: z.object({ kind: z.literal('work.review_requested') }),
    subjects: ['work'], asks: true, group: 'reviews', actorCanReceive: false,
  },
  'work.review_decided': {
    facts: z.object({ kind: z.literal('work.review_decided'), decision: reviewDecisionSchema }),
    subjects: ['work'], asks: false, group: 'reviews', actorCanReceive: false,
  },
  mention: {
    facts: z.object({ kind: z.literal('mention') }),
    subjects: ['work', 'issue'], asks: false, group: 'mentions', actorCanReceive: false,
  },
  'issue.assigned': {
    facts: z.object({ kind: z.literal('issue.assigned') }),
    subjects: ['issue'], asks: true, group: 'assigned', actorCanReceive: false,
  },
  'pr.assigned': {
    facts: z.object({ kind: z.literal('pr.assigned') }),
    subjects: ['pull-request'], asks: true, group: 'assigned', actorCanReceive: false,
  },
  'pr.review_requested': {
    facts: z.object({ kind: z.literal('pr.review_requested') }),
    subjects: ['pull-request'], asks: true, group: 'reviews', actorCanReceive: false,
  },
  'pr.checks_failed': {
    facts: z.object({ kind: z.literal('pr.checks_failed'), agentWatches: z.boolean() }),
    subjects: ['pull-request'], asks: 'when_no_agent_watches', group: 'pull_requests', actorCanReceive: false,
  },
  'pr.conflicted': {
    facts: z.object({ kind: z.literal('pr.conflicted'), agentWatches: z.boolean() }),
    subjects: ['pull-request'], asks: 'when_no_agent_watches', group: 'pull_requests', actorCanReceive: false,
  },
  'pr.ready_to_merge': {
    facts: z.object({ kind: z.literal('pr.ready_to_merge'), agentWatches: z.boolean() }),
    subjects: ['pull-request'], asks: 'when_no_agent_watches', group: 'pull_requests', actorCanReceive: false,
  },
  'pr.review_received': {
    facts: z.object({
      kind: z.literal('pr.review_received'), decision: reviewDecisionSchema, author: z.string(), agentWatches: z.boolean(),
    }),
    subjects: ['pull-request'], asks: 'when_changes_requested', group: 'reviews', actorCanReceive: false,
  },
  'pr.commented': {
    facts: z.object({ kind: z.literal('pr.commented'), author: z.string() }),
    subjects: ['pull-request'], asks: false, group: 'pull_requests', actorCanReceive: false,
  },
  'pr.merged': {
    facts: z.object({ kind: z.literal('pr.merged') }),
    subjects: ['pull-request'], asks: false, group: 'pull_requests', actorCanReceive: false,
  },
  'pr.closed': {
    facts: z.object({ kind: z.literal('pr.closed') }),
    subjects: ['pull-request'], asks: false, group: 'pull_requests', actorCanReceive: false,
  },
  'pr.guide_ready': {
    facts: z.object({ kind: z.literal('pr.guide_ready'), status: jobStatusSchema }),
    subjects: ['pull-request'], asks: false, group: 'results', actorCanReceive: true,
  },
  'pr.lens_ready': {
    facts: z.object({ kind: z.literal('pr.lens_ready'), status: jobStatusSchema, lens: z.string().max(300).optional() }),
    subjects: ['pull-request'], asks: false, group: 'results', actorCanReceive: true,
  },
  'automation.finished': {
    facts: z.object({ kind: z.literal('automation.finished'), status: z.enum(['succeeded', 'failed', 'cancelled']) }),
    subjects: ['automation'], asks: 'when_failed', group: 'results', actorCanReceive: true,
  },
  'machine.deletion_planned': {
    facts: z.object({
      kind: z.literal('machine.deletion_planned'),
      deletesAt: z.number(),
      service: z.string().max(200),
      sessions: z.array(z.string().max(300)).max(MACHINE_SESSIONS_NAMED),
      otherSessions: z.number().int().min(0).optional(),
    }),
    subjects: ['machine'], asks: true, group: 'results', actorCanReceive: true,
  },
  'service.client_secret_rotated': {
    facts: z.object({ kind: z.literal('service.client_secret_rotated'), service: z.string().max(200) }),
    subjects: ['service'], asks: false, group: 'results', actorCanReceive: true,
  },
  'app.signal': {
    facts: z.object({
      kind: z.literal('app.signal'),
      signal: z.string().min(1).max(64),
      needsYou: z.boolean(),
      isPublished: z.boolean(),
      actions: z.array(appNotificationActionSchema),
    }),
    subjects: ['app'], asks: 'when_needs_you', group: 'apps', actorCanReceive: true,
  },
})
export type NotificationKind = keyof typeof NOTIFICATION_KINDS
export type NotificationFacts = z.infer<(typeof NOTIFICATION_KINDS)[NotificationKind]['facts']>
export type NotificationFactsOf<K extends NotificationKind> = Extract<NotificationFacts, { kind: K }>

const [firstFacts, ...otherFacts] = Object.values(NOTIFICATION_KINDS).map((rule) => rule.facts)
export const notificationFactsSchema = z.discriminatedUnion('kind', [firstFacts!, ...otherFacts])
export const notificationKindSchema = z.enum(keysIn(NOTIFICATION_KINDS))

type NotificationKindOn<S extends NotificationSubjectKind> = {
  [K in NotificationKind]: S extends (typeof NOTIFICATION_KINDS)[K]['subjects'][number] ? K : never
}[NotificationKind]

export type NotificationContent = {
  [S in NotificationSubjectKind]: { subject: NotificationSubjectOf<S>; facts: NotificationFactsOf<NotificationKindOn<S>> }
}[NotificationSubjectKind]

export type SubjectEventOf<S extends NotificationSubjectKind> = Omit<SubjectEvent, 'subject' | 'facts'> & Extract<NotificationContent, { subject: { kind: S } }>

export function isEventOn<S extends NotificationSubjectKind>(kind: S, event: SubjectEvent): event is SubjectEvent & SubjectEventOf<S> {
  const { subjects }: { subjects: readonly NotificationSubjectKind[] } = NOTIFICATION_KINDS[event.facts.kind]
  return event.subject.kind === kind && subjects.includes(kind)
}

export function asksForPerson(facts: NotificationFacts): boolean {
  const { asks } = NOTIFICATION_KINDS[facts.kind]
  switch (asks) {
    case 'when_failed': return 'status' in facts && facts.status === 'failed'
    case 'when_needs_you': return 'needsYou' in facts && facts.needsYou
    case 'when_no_agent_watches': return 'agentWatches' in facts && !facts.agentWatches
    case 'when_changes_requested': return 'decision' in facts && facts.decision === 'changes_requested' && 'agentWatches' in facts && !facts.agentWatches
    default: return asks
  }
}


export const subjectEventSchema = z.object({
  id: z.string(),
  subject: notificationSubjectSchema,
  facts: notificationFactsSchema,
  by: attributionSchema,
  text: z.string().max(NOTIFICATION_TEXT_MAX).nullable(),
  createdAt: z.number(),
  resolvedAt: z.number().nullable(),
})
export type SubjectEvent = z.infer<typeof subjectEventSchema>

export const solusNotificationSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  subjectKey: z.string(),
  title: z.string().max(NOTIFICATION_TITLE_MAX),
  head: subjectEventSchema,
  eventCount: z.number().int().positive(),
  ask: subjectEventSchema.nullable(),
  readAt: z.number().nullable(),
  doneAt: z.number().nullable(),
})
export type SolusNotification = z.infer<typeof solusNotificationSchema>


export const notificationViewSchema = z.enum(['needs_you', 'updates', 'done'])
  .meta({ description: '`needs_you` gives the notifications that wait for the caller. `updates` gives the other open notifications. `done` gives the notifications that the caller marked as done.' })
export type NotificationView = z.infer<typeof notificationViewSchema>

export const notificationListRequestSchema = z.object({
  view: notificationViewSchema,
  query: z.string().trim().max(500).optional(),
  unreadOnly: z.boolean().optional(),
  keepOpen: z.string().max(128).optional(),
  since: z.number().int().nonnegative().optional(),
  // Local calendar boundaries in descending order, including the oldest bucket.
  periods: z.array(z.number().int().nonnegative()).min(1).max(4)
    .refine(values => values.at(-1) === 0 && values.every((start, i) => !i || start < values[i - 1])).optional(),
  kinds: z.array(notificationKindSchema).min(1).optional(),
  cursor: z.string().max(2000).optional(),
  limit: z.number().int().min(1).max(NOTIFICATION_PAGE_MAX).default(NOTIFICATION_PAGE_DEFAULT),
})
export type NotificationListRequest = z.input<typeof notificationListRequestSchema>

export interface NotificationPeriod {
  start: number
  total: number
  unread: number
  cursor: string | null
}

export interface NotificationPage {
  periods?: NotificationPeriod[]
  items: SolusNotification[]
  cursor: string | null
}

export interface NotificationCount {
  needsYou: number
  unread: number
}

export const notificationEventsRequestSchema = z.object({ id: z.string().min(1) })
export type NotificationEventsRequest = z.infer<typeof notificationEventsRequestSchema>

export interface NotificationEvents {
  notification: SolusNotification
  events: SubjectEvent[]
}

export const notificationSetReadSchema = z.union([
  z.object({ id: z.string().min(1), read: z.boolean() }),
  z.object({ automationRunId: z.string().min(1), read: z.literal(true) }),
])
export type NotificationSetRead = z.infer<typeof notificationSetReadSchema>

export const notificationSetDoneSchema = z.object({ id: z.string().min(1), done: z.boolean() })
export type NotificationSetDone = z.infer<typeof notificationSetDoneSchema>

export const notificationRunActionSchema = z.object({ id: z.string().min(1), actionId: z.string().min(1) })
export type NotificationRunAction = z.infer<typeof notificationRunActionSchema>

export type NotificationStateResult =
  | { ok: true; notification: SolusNotification }
  | { ok: false; reason: 'not_found' }

export type NotificationRunActionResult = NotificationStateResult | { ok: false; reason: 'unavailable' }

export interface NotificationsChanged {
  added: string[]
}

export interface NotificationsCapability {
  version: number
}

export interface MachineNoticeRecipient {
  userId: string
  sessions: string[]
  otherSessions: number
}

export interface MachineDeletionNotice {
  organizationId: string
  recipients: MachineNoticeRecipient[]
  hostId: string
  machine: string
  service: string
  deletesAt: number | null
}

export interface ServiceSecretNotice {
  service: string
  installations: { organizationId: string; installationId: string; userId: string }[]
}

export const systemAlertTargetSchema = z.object({ sourceId: z.string().min(1), eventId: z.string().min(1) })
export type SystemAlertTarget = z.infer<typeof systemAlertTargetSchema>

export const systemAlertSchema = systemAlertTargetSchema.extend({ title: z.string(), body: z.string(), icon: z.string().startsWith('data:image/png;base64,').optional() })
export type SystemAlert = z.infer<typeof systemAlertSchema>
