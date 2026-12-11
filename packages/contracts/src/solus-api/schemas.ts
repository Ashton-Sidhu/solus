import { sessionExecutionSchema } from '../session-execution'
import { z } from 'zod'
import { activitySchema } from '../activity'
import { NOTIFICATION_COUNT_CAP, NOTIFICATION_EVENTS_KEPT, solusNotificationSchema, subjectEventSchema } from '../notifications'
import { resourceRoleSchema, shareSummarySchema } from '../sharing'
import { sessionPlaceSchema, sessionStarterSchema } from '../session-starter'
import { sessionAttachedFolderSchema } from '../projects'
import { agentIdSchema } from '../types'

const datetime = z.iso.datetime({ offset: true })
const nullableText = (max: number) => z.string().max(max).nullable()
const uniqueItems = <T>(items: T[]) => new Set(items).size === items.length
const page = <T extends z.ZodType>(item: T) => z.strictObject({
  items: z.array(item).max(200),
  nextCursor: z.string().max(2048).nullable(),
})

export const solusApiScopeSchema = z.enum(['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write', 'sessions:admit', 'insights:read', 'profile:read', 'integrations:read', 'integrations:write'])
export type SolusApiScope = z.infer<typeof solusApiScopeSchema>
export const CLIENT_SOLUS_API_SCOPES: SolusApiScope[] = ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write', 'insights:read']

export const workspaceIdSchema = z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/)
export type WorkspaceId = z.infer<typeof workspaceIdSchema>

export const workspaceVersionSchema = z.string().min(1).max(128)
  .meta({ description: 'Opaque resource version. Send its quoted value in If-Match. Never infer ordering from it.' })
export type WorkspaceVersion = z.infer<typeof workspaceVersionSchema>

export const workspaceRecordHomeSchema = z.union([
  z.strictObject({ kind: z.literal('local'), hostId: workspaceIdSchema }),
  z.strictObject({ kind: z.literal('organization'), serviceId: workspaceIdSchema, organizationId: workspaceIdSchema }),
]).meta({ description: 'The authority for this record. Local home is distinct from organization attribution. A Local record can have a saved organization without being published.' })
export type WorkspaceRecordHome = z.infer<typeof workspaceRecordHomeSchema>

export const workspaceActorSchema = z.strictObject({
  kind: z.enum(['user', 'agent', 'automation', 'system']),
  userId: workspaceIdSchema.nullable(),
  displayName: z.string().max(256),
  sessionId: workspaceIdSchema.nullable(),
})
export type WorkspaceActor = z.infer<typeof workspaceActorSchema>

export const workspaceErrorCodeSchema = z.enum(['INVALID_REQUEST', 'INVALID_CURSOR', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'MOVED', 'CONFLICT', 'STALE_VERSION', 'IDEMPOTENCY_CONFLICT', 'PAYLOAD_TOO_LARGE', 'RATE_LIMITED', 'CAPABILITY_UNAVAILABLE', 'READ_ONLY_RESOURCE', 'INTERNAL_ERROR'])
export type WorkspaceErrorCode = z.infer<typeof workspaceErrorCodeSchema>

export const workspaceErrorSchema = z.strictObject({
  error: z.strictObject({
    code: workspaceErrorCodeSchema,
    message: z.string().max(2048),
    requestId: workspaceIdSchema,
    issues: z.array(z.strictObject({
      path: z.array(z.union([z.string().max(128), z.number().int().min(0)])).max(20),
      message: z.string().max(1024),
    })).max(100).optional(),
  }),
}).meta({ examples: [{ error: { code: 'STALE_VERSION', message: 'Read the latest version before saving.', requestId: 'req_example' } }] })
export type WorkspaceError = z.infer<typeof workspaceErrorSchema>

const record = {
  id: workspaceIdSchema,
  home: workspaceRecordHomeSchema,
  organizationId: workspaceIdSchema.nullable(),
  ownerKey: workspaceIdSchema,
  role: resourceRoleSchema,
  version: workspaceVersionSchema,
  createdAt: datetime,
  updatedAt: datetime,
}


export const workspaceCapabilitiesSchema = z.strictObject({
  serviceId: workspaceIdSchema,
  mode: z.enum(['combined-host', 'solus-api']),
  apiVersion: z.string().max(32),
  capabilities: z.array(z.enum(['works', 'session-records', 'insights', 'notifications'])).max(4).refine(uniqueItems, 'Duplicate values are not allowed.').meta({ uniqueItems: true }),
  events: z.strictObject({ transport: z.literal('websocket'), relativePath: z.literal('/ws'), protocolVersion: z.number().int().min(1) }),
}).meta({ description: 'Features supported by this deployment, not permission grants. Insights currently requires organization context. HTTP works without a connected event socket.' })
export type WorkspaceCapabilities = z.infer<typeof workspaceCapabilitiesSchema>


const workType = z.enum(['doc', 'slides', 'artifact'])
const workExample = { id: 'work_example', home: { kind: 'local', hostId: 'host_example' }, organizationId: null, ownerKey: 'local:host_user_example', role: 'owner', version: 'v1-example', createdAt: '2026-09-28T16:00:00Z', updatedAt: '2026-09-28T16:00:00Z', title: 'API notes', type: 'doc', preview: 'Review notes', sessionIds: [], pinned: false, editable: true, cwd: '~', agentProvider: 'codex' }

export const workspaceWorkSummarySchema = z.strictObject({
  ...record,
  title: z.string().min(1).max(500),
  type: workType,
  preview: z.string().max(2000),
  sessionIds: z.array(workspaceIdSchema).max(200),
  pinned: z.boolean(),
  editable: z.boolean(),
  cwd: z.string().max(4096),
  agentProvider: agentIdSchema,
  share: shareSummarySchema.optional(),
}).meta({ description: 'Work metadata without the content. Read an individual work for its content.', examples: [workExample] })
export type WorkspaceWorkSummary = z.infer<typeof workspaceWorkSummarySchema>

const workspaceUserSchema = z.strictObject({
  id: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('account'), accountId: z.string().max(256) }),
    z.strictObject({ kind: z.literal('local'), localId: z.string().max(256) }),
    z.strictObject({ kind: z.literal('guest'), guestId: z.string().max(256) }),
  ]),
  displayName: z.string().max(500),
  email: z.string().max(500).optional(),
  avatarUrl: z.string().max(2048).optional(),
})

export const workspaceAttributionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('user'), user: workspaceUserSchema }),
  z.strictObject({ kind: z.literal('agent'), sessionId: z.string().max(256), provider: agentIdSchema.optional(), title: z.string().max(500).optional(), for: workspaceUserSchema.optional() }),
  z.strictObject({ kind: z.literal('automation'), automationId: z.string().max(256), name: z.string().max(500).optional(), for: workspaceUserSchema.optional() }),
  z.strictObject({ kind: z.literal('upstream'), provider: z.enum(['github', 'jira', 'linear']) }),
  z.strictObject({ kind: z.literal('system') }),
]).meta({ description: 'Who did something: a person, an agent\'s session and the person it worked for, an automation, an upstream system, or Solus itself.' })

export const workspaceWorkSchema = workspaceWorkSummarySchema.extend({
  content: z.string().max(4000000),
  contentVersion: z.number().int().min(0).meta({ description: 'The body\'s version. It advances once per accepted content change; equal content and metadata-only changes do not advance it. The record `version` (If-Match) covers the whole record and is not a content version or a history id.' }),
  contentHash: z.string().max(128).meta({ description: 'SHA-256 of `content`. Identifies identical bodies; it does not replace the `contentVersion` precondition.' }),
  contentAuthor: workspaceAttributionSchema.nullable().meta({ description: 'Who wrote the current body. Null is a body written before authors were recorded.' }),
})
  .meta({ description: 'Preserve existing ownership, parent-access and sharing rules. Organization membership alone does not bypass resource access.', examples: [{ ...workExample, content: '# API notes\nReview the contract.', contentVersion: 1, contentHash: 'a3f1c0de', contentAuthor: null }] })
export type WorkspaceWork = z.infer<typeof workspaceWorkSchema>

export const workspaceCreateWorkSchema = z.strictObject({
  id: workspaceIdSchema.optional(),
  title: z.string().min(1).max(500),
  type: workType,
  content: z.string().max(4000000),
  agentProvider: agentIdSchema.optional(),
  projectKey: nullableText(4096).optional(),
  originSessionId: workspaceIdSchema.nullable().optional(),
}).meta({ examples: [{ title: 'API notes', type: 'doc', content: '# API notes' }] })
export type WorkspaceCreateWork = z.infer<typeof workspaceCreateWorkSchema>

export const workspaceRequestWorkReviewSchema = z.strictObject({
  reviewerIds: z.array(workspaceIdSchema).min(1).max(50),
  message: z.string().max(2000).optional(),
  expectedContentVersion: z.number().int().min(0).meta({ description: 'The `contentVersion` of the body the reviewers are asked about. A request against a later body is refused with STALE_VERSION.' }),
  requestId: z.string().min(1).max(128).optional().meta({ description: 'Names this request. A retry with the same id notifies no reviewer twice; omit it or send a new one to ask again.' }),
}).meta({ description: 'Asks members to review the work as it is at `expectedContentVersion`. Review is information only: it blocks nothing.', examples: [{ reviewerIds: ['user_123'], message: 'Please check the rollout plan.', expectedContentVersion: 4 }] })
export type WorkspaceRequestWorkReview = z.infer<typeof workspaceRequestWorkReviewSchema>

export const workspaceWorkReviewSchema = z.strictObject({
  state: z.enum(['draft', 'in_review', 'changes_requested', 'approved']),
  reviewers: z.array(z.strictObject({
    reviewerId: z.string().max(256),
    displayName: z.string().max(200),
    decision: z.enum(['approved', 'changes_requested', 'commented']).nullable(),
    isStale: z.boolean(),
    isAwaiting: z.boolean(),
  })).max(200),
}).meta({ examples: [{ state: 'in_review', reviewers: [{ reviewerId: 'user_123', displayName: 'Alice', decision: null, isStale: false, isAwaiting: true }] }] })
export type WorkspaceWorkReview = z.infer<typeof workspaceWorkReviewSchema>

export const workspaceUpdateWorkSchema = z.strictObject({
  title: z.string().min(1).max(500).optional(),
  content: z.string().max(4000000).optional(),
  expectedContentVersion: z.number().int().min(0).optional().meta({ description: 'The `contentVersion` the writer read, checked with If-Match in one transaction. A write against a later body is refused with STALE_VERSION. Required with `content`; a title-only write may omit it.' }),
}).refine(value => value.title !== undefined || value.content !== undefined, 'At least one of title or content is required.')
  .meta({ description: 'Cannot change type, owner, organization or upstream read-only status. Provider refresh/publish operations remain on their existing path.', minProperties: 1 })
export type WorkspaceUpdateWork = z.infer<typeof workspaceUpdateWorkSchema>

export const workspaceWorkSearchResultSchema = z.strictObject({
  items: z.array(z.strictObject({
    id: workspaceIdSchema,
    title: z.string().max(500),
    type: workType,
    updatedAt: datetime,
    snippet: z.string().max(2000),
  })).max(20),
}).meta({ description: 'The works the caller may open whose title or content matches, most relevant first. Access is checked for every hit; no cursor.', examples: [{ items: [{ id: 'work_example', title: 'API notes', type: 'doc', updatedAt: '2026-09-28T16:00:00Z', snippet: 'Review the API contract' }] }] })
export type WorkspaceWorkSearchResult = z.infer<typeof workspaceWorkSearchResultSchema>

export const workspaceWorkPageSchema = page(workspaceWorkSummarySchema)
export type WorkspaceWorkPage = z.infer<typeof workspaceWorkPageSchema>


export const workspaceSessionStateSchema = z.strictObject({
  autoSettleDisabledAt: z.number().int().optional(),
  settledAt: z.number().int().min(0).nullable(),
  settledBy: z.enum(['person', 'pull-request', 'issue', 'idle']).nullable(),
}).meta({ description: "Whether the session's pull requests or task finished its work. Every person sees the same state. A person's own settle is in their view." })

export const workspaceSessionViewSchema = z.strictObject({
  pinOrderKey: z.string().max(256).optional(),
  activeOrderKey: z.string().max(256).optional(),
  settledAt: z.number().int().min(0).nullable().default(null),
  archivedAt: z.number().int().min(0).nullable(),
  snoozedUntil: z.number().int().min(0).nullable(),
  snoozeNote: z.string().max(1000).nullable(),
  viewedAt: z.number().int().optional(),
}).meta({ description: "The caller's own view of the session. It changes the caller's list, and nobody else's." })
export type WorkspaceSessionView = z.infer<typeof workspaceSessionViewSchema>

export const workspaceSessionPullRequestSchema = z.strictObject({
  sessionId: workspaceIdSchema,
  repository: z.string().min(1).max(512).meta({ description: '`host/owner/repo`, lower case.' }),
  number: z.number().int().min(1),
  url: z.string().max(2048),
  title: z.string().max(1000),
  source: z.enum(['branch', 'created', 'agent', 'manual']),
  createdBy: workspaceAttributionSchema.optional(),
  linkedAt: z.number().int().min(0),
  snapshot: z.strictObject({
    number: z.number().int().min(1),
    url: z.string().max(2048),
    title: z.string().max(1000),
    state: z.enum(['open', 'closed', 'merged']),
    draft: z.boolean(),
    updatedAt: z.string().max(64),
    baseRepo: z.strictObject({ host: z.string().max(256), owner: z.string().max(256), repo: z.string().max(256) }),
  }).optional(),
  missing: z.boolean().optional(),
  watch: z.strictObject({ startedAt: z.number().int().min(0) }).optional(),
}).meta({ description: 'A pull request the session works on.' })
export type WorkspaceSessionPullRequest = z.infer<typeof workspaceSessionPullRequestSchema>
const dismissedPullRequestsSchema = z.array(workspaceSessionPullRequestSchema.pick({ repository: true, number: true }))
export const workspaceSessionPullRequestListSchema = z.strictObject({
  items: z.array(workspaceSessionPullRequestSchema).max(500),
  dismissed: dismissedPullRequestsSchema.optional(),
})
export type WorkspaceSessionPullRequestList = z.infer<typeof workspaceSessionPullRequestListSchema>

export const workspaceSessionIssueSchema = z.strictObject({
  issueId: z.string().min(1).max(512).meta({ description: 'The task key.' }),
  providerId: z.enum(['github', 'jira', 'linear']),
  reference: z.string().max(512).optional().meta({ description: '`owner/repo#123` or `PROJ-12`.' }),
  title: z.string().max(1000),
  url: z.string().max(2048).nullable(),
  state: z.strictObject({ id: z.string().max(256).optional(), name: z.string().max(256), category: z.enum(['open', 'active', 'done']) }).nullable(),
  category: z.enum(['open', 'active', 'done']).nullable(),
  role: z.enum(['working', 'referenced']),
  source: z.enum(['manual', 'agent', 'system']),
  linkedAt: z.number().int().min(0),
}).meta({ description: 'An issue the session is linked to. State is null when the host has no copy of the task.' })
export type WorkspaceSessionIssue = z.infer<typeof workspaceSessionIssueSchema>

export const workspaceLinkSourceSchema = z.strictObject({ kind: z.enum(['issue', 'session']), id: workspaceIdSchema })
export type WorkspaceLinkSource = z.infer<typeof workspaceLinkSourceSchema>

export const workspaceLinkTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('work'), id: workspaceIdSchema }),
  z.strictObject({ kind: z.literal('plan'), sessionId: workspaceIdSchema, planId: z.string().min(1).max(256).meta({ description: 'The tool-use id of the plan in its session.' }) }),
  z.strictObject({ kind: z.literal('pr'), url: z.string().min(1).max(2048).meta({ description: "The pull request's URL." }) }),
  z.strictObject({ kind: z.literal('automation'), id: workspaceIdSchema, hostId: workspaceIdSchema.optional().meta({ description: 'The host that holds the automation, when this home does not.' }) }),
  z.strictObject({ kind: z.literal('session'), id: workspaceIdSchema }),
  z.strictObject({ kind: z.literal('file'), path: z.string().min(1).max(4096), hostId: workspaceIdSchema.meta({ description: 'The host that holds the file: the session\'s execution host.' }) }),
])
export type WorkspaceLinkTarget = z.infer<typeof workspaceLinkTargetSchema>

export const workspaceLinkSchema = z.strictObject({
  from: workspaceLinkSourceSchema,
  to: workspaceLinkTargetSchema,
  title: z.string().max(512).optional().meta({ description: 'A label. When omitted, it is read from the target.' }),
  role: z.enum(['working', 'referenced']).optional().meta({ description: "A task's session only: 'working' (the default) or 'referenced'." }),
  originSessionId: workspaceIdSchema.optional().meta({ description: 'The session whose agent makes the link. A pull request of a session that works on the task stays that session\'s link.' }),
}).meta({ examples: [{ from: { kind: 'session', id: 'ses_01' }, to: { kind: 'pr', url: 'https://github.com/acme/app/pull/7' } }] })
export type WorkspaceLink = z.infer<typeof workspaceLinkSchema>
export const workspaceLinkDeleteSchema = workspaceLinkSchema.pick({ from: true, to: true })
export type WorkspaceLinkDelete = z.infer<typeof workspaceLinkDeleteSchema>

export const workspaceSessionLinkListSchema = z.strictObject({
  items: z.array(z.strictObject({
    target: z.discriminatedUnion('kind', [
      ...workspaceLinkTargetSchema.options,
      z.strictObject({ kind: z.literal('issue'), id: workspaceIdSchema }),
    ]),
    title: z.string(),
    state: z.string().optional(),
    source: z.string().optional(),
    reference: z.string().optional(),
    url: z.string().optional(),
  })),
})
export type WorkspaceSessionLinkList = z.infer<typeof workspaceSessionLinkListSchema>

export const workspaceUpdateSessionSchema = z.strictObject({
  pinOrderKey: z.string().min(1).max(256).optional(),
  activeOrderKey: z.string().min(1).max(256).optional(),
  autoSettle: z.boolean().optional(),
  settled: z.boolean().optional().meta({ description: "Settle the session in the caller's list, or make a settled one active again. An editor's unsettle also clears a settle by the session's pull requests or task." }),
  archived: z.boolean().optional().meta({ description: "Take the session out of the caller's list, or return it." }),
  snoozedUntil: z.number().int().min(0).nullable().optional().meta({ description: 'Snooze until this time (ms); null wakes it now.' }),
  snoozeNote: z.string().max(1000).optional(),
})
export type WorkspaceUpdateSession = z.infer<typeof workspaceUpdateSessionSchema>
export const workspaceSessionChangedSchema = z.strictObject({
  state: workspaceSessionStateSchema.optional().meta({ description: 'The shared state it leaves, when the change made the session active again.' }),
  view: workspaceSessionViewSchema.optional().meta({ description: "The caller's view it leaves, when the change settled, unsettled, archived, returned, or snoozed the session." }),
})
export type WorkspaceSessionChanged = z.infer<typeof workspaceSessionChangedSchema>

export const workspaceSessionSchema = z.strictObject({
  ...record,
  provider: agentIdSchema,
  earlierProviders: agentIdSchema.array().optional(),
  title: nullableText(500),
  customTitle: nullableText(500),
  projectPath: z.string().max(4096),
  projectRemote: nullableText(4096),
  runnerHostId: workspaceIdSchema.nullable(),
  head: z.string().nullable().optional(),
  syncedTurn: z.number().int().min(0).optional(),
  lastRunHostId: workspaceIdSchema.nullable().optional(),
  runningHostId: workspaceIdSchema.nullable().optional(),
  status: z.enum(['idle', 'running', 'interrupted']),
  execution: sessionExecutionSchema.optional(),
  model: nullableText(256),
  reasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode']).nullable(),
  parentSessionId: workspaceIdSchema.nullable(),
  rootSessionId: workspaceIdSchema.nullable(),
  publication: z.enum(['local', 'published']),
  size: z.number().int().min(0),
  cwd: nullableText(4096),
  slug: nullableText(500),
  isWorktree: z.boolean(),
  branch: nullableText(256),
  projectRoot: nullableText(4096),
  delegation: z.strictObject({
    messageId: z.string().max(256),
    depth: z.number().int().min(0),
    createdAt: z.number().int().min(0),
  }).nullable(),
  place: sessionPlaceSchema.nullable(),
  startedBy: sessionStarterSchema.nullable(),
  codebaseId: nullableText(200),
  attachedFolders: z.array(sessionAttachedFolderSchema).max(512),
  state: workspaceSessionStateSchema.nullable(),
  view: workspaceSessionViewSchema.nullable(),
  listed: z.boolean(),
  sharedBy: workspaceIdSchema.optional(),
  grantedAt: z.number().int().min(0).optional(),
  pullRequests: z.array(workspaceSessionPullRequestSchema).max(500),
  dismissedPullRequests: dismissedPullRequestsSchema.optional(),
  issues: z.array(workspaceSessionIssueSchema).max(500).optional(),
  hasPendingQuestion: z.literal(true).optional(),
}).meta({ description: 'Storage and organization do not grant visibility. Explicit sharing or a verified parent relationship may grant access. `updatedAt` is the last activity.', examples: [{ id: 'session_example', home: { kind: 'organization', serviceId: 'api_example', organizationId: 'org_example' }, organizationId: 'org_example', ownerKey: 'user_example', role: 'owner', version: 'v1-example', createdAt: '2026-09-28T16:00:00Z', updatedAt: '2026-09-28T16:00:00Z', provider: 'codex', title: 'Review the API', customTitle: null, projectPath: 'project-example', projectRemote: null, runnerHostId: 'host_example', status: 'idle', model: null, reasoningEffort: null, parentSessionId: null, rootSessionId: null, publication: 'published', size: 0, cwd: '/home/example/project', slug: null, isWorktree: false, branch: 'main', projectRoot: '/home/example/project', delegation: null, place: 'project', startedBy: { kind: 'person', personKey: 'user_example' }, codebaseId: null, attachedFolders: [], state: null, view: null, listed: true, pullRequests: [] }] })
export type WorkspaceSession = z.infer<typeof workspaceSessionSchema>

export const workspaceSessionAdmissionRequestSchema = z.strictObject({
  sessionId: workspaceIdSchema,
  record: z.strictObject({
    provider: agentIdSchema,
    projectPath: z.string().max(4096),
    cwd: z.string().max(4096).nullable(),
    privateToOwner: z.boolean(),
  }).optional().meta({ description: 'The first facts of the session. The API writes the session record with the admission; the host sends later facts in its delivery.' }),
}).meta({ description: 'The Solus session id of the run the credential was issued for. Any other id is refused.', examples: [{ sessionId: 'session_example' }] })
export type WorkspaceSessionAdmissionRequest = z.infer<typeof workspaceSessionAdmissionRequestSchema>

export const workspaceSessionAdmissionSchema = z.strictObject({
  sessionId: workspaceIdSchema,
  organizationId: workspaceIdSchema,
  ownerKey: workspaceIdSchema,
  hostId: workspaceIdSchema,
  admittedAt: datetime,
}).meta({ description: 'The durable acceptance of a new organization session before its provider starts. The owner is the person whose run authority asked; the execution host reports the session record under this admission. Repeating the request answers the same admission.', examples: [{ sessionId: 'session_example', organizationId: 'org_example', ownerKey: 'user_example', hostId: 'host_example', admittedAt: '2026-09-28T16:00:00Z' }] })
export type WorkspaceSessionAdmission = z.infer<typeof workspaceSessionAdmissionSchema>

const indexing = z.boolean().meta({ description: 'True while the host is still reading its sessions into its index for the first time. The answer is then incomplete; ask again later.' })

export const workspaceSessionPageSchema = page(workspaceSessionSchema).extend({ indexing })
export type WorkspaceSessionPage = z.infer<typeof workspaceSessionPageSchema>

const workspaceSessionSearchHitSchema = z.strictObject({
  reason: z.strictObject({ field: z.enum(['id', 'title', 'branch', 'pullRequest', 'messages']), text: z.string() }).optional(),
  target: z.strictObject({ sourceSessionId: z.string(), messageId: z.string().nullable(), role: z.string(), timestamp: z.number(), text: z.string().max(256) }).optional(),
  snippet: z.string().max(2000),
  timestamp: z.number().int().min(0),
  messageId: z.number().int().min(0),
  rank: z.number(),
})

export const workspaceSessionSearchResultSchema = z.strictObject({
  items: z.array(workspaceSessionSearchHitSchema.partial({ snippet: true, messageId: true }).extend({
    session: workspaceSessionSchema,
    additionalMatches: z.array(workspaceSessionSearchHitSchema).max(2),
  })).max(50),
  total: z.number().int().min(0),
  indexing,
}).meta({ description: 'The sessions the caller may open that match, best match first, one page at a time, with up to three passages each. A session that matched by its name alone has no passage. Access is checked for every hit.' })
export type WorkspaceSessionSearchResult = z.infer<typeof workspaceSessionSearchResultSchema>

export const workspaceTranscriptPartSchema = z.strictObject({
  messageId: workspaceIdSchema,
  role: z.enum(['user', 'assistant', 'system', 'tool']),
  timestamp: datetime,
  content: z.string().max(65536),
  contentOffset: z.number().int().min(0),
  isLastPart: z.boolean(),
  toolName: nullableText(256),
  parentToolUseId: workspaceIdSchema.nullable(),
}).meta({ description: 'A stored text message or consecutive fragment. contentOffset is a zero-based Unicode code-point offset. Adjacent parts reconstruct the message exactly. This text projection does not include provider payloads, tool inputs or attachment bytes.' })
export type WorkspaceTranscriptPart = z.infer<typeof workspaceTranscriptPartSchema>

export const workspaceTranscriptPageSchema = page(workspaceTranscriptPartSchema)
  .meta({ description: 'Chronological stored text, ordered by persisted message sequence then content offset. At most 200 parts per page; messages appended later follow on the next page.', examples: [{ items: [{ messageId: 'message_example', role: 'user', timestamp: '2026-09-28T16:00:00Z', content: 'Review the API.', contentOffset: 0, isLastPart: true, toolName: null, parentToolUseId: null }], nextCursor: null }] })
export type WorkspaceTranscriptPage = z.infer<typeof workspaceTranscriptPageSchema>


export const workspaceInsightWindowSchema = z.strictObject({ since: datetime, until: datetime })
  .meta({ description: 'Effective startedAt range, inclusive since and exclusive until. Fixed across pages; at most 31 days.' })
export type WorkspaceInsightWindow = z.infer<typeof workspaceInsightWindowSchema>

const insightAttributeValueSchema = z.union([z.string(), z.number(), z.boolean()])
export const workspaceInsightAttributesSchema = z.record(z.string().max(128), insightAttributeValueSchema)
  .meta({ description: "The turn's recorded attributes: counts, timings, tokens, and short labels. The prompt is cut to 200 characters; the system prompt and response are not present. The turn's tree has every attribute." })

export const workspaceInsightSchema = z.strictObject({
  id: z.string().min(1).max(1024),
  traceId: workspaceIdSchema,
  sessionId: workspaceIdSchema.nullable(),
  hostId: workspaceIdSchema,
  userId: workspaceIdSchema.nullable(),
  userEmail: z.email().max(320).nullable(),
  provider: nullableText(64),
  model: nullableText(256),
  startedAt: datetime,
  endedAt: datetime.nullable(),
  durationMs: z.number().int().min(0),
  status: z.string().max(64),
  costUsd: z.number().min(0).nullable(),
  inputTokens: z.number().int().min(0).nullable(),
  outputTokens: z.number().int().min(0).nullable(),
  name: z.string().max(256),
  service: z.string().max(128),
  origin: nullableText(64),
  projectRoot: nullableText(4096),
  attrs: workspaceInsightAttributesSchema,
}).meta({ description: 'One agent-turn observation, identified by an opaque host-and-trace ID within the verified organization. Organization Insights policy governs both list and individual reads. This does not authorize session transcripts. Unknown costs/tokens are null.', examples: [{ id: 'WyJob3N0X2V4YW1wbGUiLCJ0cmFjZV9leGFtcGxlIl0', traceId: 'trace_example', sessionId: 'session_example', hostId: 'host_example', userId: 'user_example', userEmail: null, provider: 'codex', model: null, startedAt: '2026-09-28T16:00:00Z', endedAt: '2026-09-28T16:00:01Z', durationMs: 1000, status: 'ok', costUsd: null, inputTokens: 120, outputTokens: 60, name: 'turn', service: 'solus.sessions', origin: 'typed', projectRoot: null, attrs: { toolCallCount: 3 } }] })
export type WorkspaceInsight = z.infer<typeof workspaceInsightSchema>

export const workspaceInsightPageSchema = page(workspaceInsightSchema).extend({ window: workspaceInsightWindowSchema })
  .meta({ description: 'Bounded records only. No total count, cost sum, raw SQL or arbitrary aggregation. Stable order: startedAt DESC, hostId DESC, traceId DESC. The window is fixed on the first page.', examples: [{ items: [], nextCursor: null, window: { since: '2026-09-21T16:00:00Z', until: '2026-09-28T16:00:00Z' } }] })
export type WorkspaceInsightPage = z.infer<typeof workspaceInsightPageSchema>

export const workspaceInsightSpanSchema = z.strictObject({
  spanId: workspaceIdSchema,
  parentSpanId: workspaceIdSchema.nullable(),
  traceId: workspaceIdSchema,
  kind: z.string().max(64),
  name: z.string().max(256),
  service: z.string().max(128),
  sessionId: workspaceIdSchema.nullable(),
  provider: nullableText(64),
  model: nullableText(256),
  projectRoot: nullableText(4096),
  origin: nullableText(64),
  userId: workspaceIdSchema.nullable(),
  userEmail: z.email().max(320).nullable(),
  startedAt: z.number().int(),
  endedAt: z.number().int(),
  status: z.string().max(64),
  attrs: workspaceInsightAttributesSchema,
})
export type WorkspaceInsightSpan = z.infer<typeof workspaceInsightSpanSchema>

export const workspaceInsightLogEventSchema = z.strictObject({
  spanId: workspaceIdSchema,
  occurredAt: z.number().int(),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  name: z.string().max(256),
  tag: z.string().max(256),
  file: z.string().max(1024),
  attrs: workspaceInsightAttributesSchema,
})
export type WorkspaceInsightLogEvent = z.infer<typeof workspaceInsightLogEventSchema>

export const workspaceInsightTreeSchema = z.strictObject({
  spans: z.array(workspaceInsightSpanSchema),
  events: z.array(workspaceInsightLogEventSchema),
}).meta({ description: "Every span and log event of one turn in the organization, with all recorded attributes. Times are epoch milliseconds." })
export type WorkspaceInsightTree = z.infer<typeof workspaceInsightTreeSchema>


export const workspaceActivityListSchema = z.strictObject({
  items: z.array(activitySchema).max(200),
}).meta({ description: 'What happened to records people read: a stop, a decision, a rename, a task change, a mention. Oldest first. Only records the caller may open are answered.', examples: [{ items: [{ id: '01J0000000000000000000000A', subject: { kind: 'work', id: 'work_example' }, at: 1759075200000, by: { kind: 'user', user: { id: { kind: 'account', accountId: 'user_example' }, displayName: 'Alice' } }, kind: 'mentioned', userId: { kind: 'account', accountId: 'user_other' } }] }] })
export type WorkspaceActivityList = z.infer<typeof workspaceActivityListSchema>


export const workspaceNotificationSchema = solusNotificationSchema

export const workspaceNotificationPageSchema = z.strictObject({
  items: z.array(workspaceNotificationSchema).max(100),
  nextCursor: z.string().max(2048).nullable(),
}).meta({ description: "One view of the caller's notifications at this home, newest event first. Each notification is one subject. Subjects that the caller may no longer open are left out before the page is cut." })
export type WorkspaceNotificationPage = z.infer<typeof workspaceNotificationPageSchema>

export const workspaceNotificationEventsSchema = z.strictObject({
  notification: workspaceNotificationSchema,
  events: z.array(subjectEventSchema).max(NOTIFICATION_EVENTS_KEPT),
}).meta({ description: 'One notification and its events, newest first. A home keeps the newest events only.' })
export type WorkspaceNotificationEvents = z.infer<typeof workspaceNotificationEventsSchema>

export const workspaceNotificationCountSchema = z.strictObject({
  needsYou: z.number().int().min(0).max(NOTIFICATION_COUNT_CAP),
  unread: z.number().int().min(0).max(NOTIFICATION_COUNT_CAP),
}).meta({ description: 'Notifications in the Inbox that need the caller, and notifications in the Inbox that the caller did not read. Only subjects that the caller may open count. Each count stops at its cap.' })

export const workspaceNotificationReadSchema = z.strictObject({ read: z.boolean() })
  .meta({ description: 'Set the read fact of a notification and all its events. Setting it again keeps the same state; it never touches the done fact.' })
export type WorkspaceNotificationRead = z.infer<typeof workspaceNotificationReadSchema>

export const workspaceNotificationDoneSchema = z.strictObject({ done: z.boolean() })
  .meta({ description: 'Remove a notification from the Inbox, or return it. A new event returns it too. Setting it again keeps the same state; it never touches the read fact.' })
export type WorkspaceNotificationDone = z.infer<typeof workspaceNotificationDoneSchema>

export const workspaceNotificationActionSchema = z.strictObject({ actionId: z.string().min(1).max(256) })
  .meta({ description: 'Run one action of a notification that an app made. The id in the path is the id of the event that offers the action. The app ran its declared operation with the stored input when this answers. An action that is gone, or an event that is resolved, answers 409.' })
export type WorkspaceNotificationAction = z.infer<typeof workspaceNotificationActionSchema>
