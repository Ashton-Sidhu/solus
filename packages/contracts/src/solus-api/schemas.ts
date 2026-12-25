import { reasoningEffortSchema } from '../reasoning-effort'
import { z } from 'zod'
import {
  NOTIFICATION_COUNT_CAP, NOTIFICATION_EVENTS_KEPT, NOTIFICATION_PAGE_MAX, solusNotificationSchema, subjectEventSchema,
} from '../notifications'
import { delegatedRequestSchema, sessionExecutionPhaseSchema, sessionTurnOutcomeSchema } from '../session-execution'
import { resourceRoleSchema, shareRoleSchema } from '../sharing'
import { sessionPlaceSchema, sessionStarterSchema } from '../session-starter'
import { sessionAttachedFolderSchema } from '../projects'
import { agentIdSchema } from '../types'
import { apiDatetimeSchema as datetime, apiPageSchema as page, apiVersionSchema } from '../api-fields'

const nullableText = (max: number) => z.string().max(max).nullable()
const count = z.int().min(0)

export const solusApiScopeSchema = z.enum(['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write', 'sessions:admit', 'runs:read', 'runs:write', 'insights:read'])
export type SolusApiScope = z.infer<typeof solusApiScopeSchema>
export const CLIENT_SOLUS_API_SCOPES: SolusApiScope[] = ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write', 'runs:read', 'runs:write', 'insights:read']

export const workspaceIdSchema = z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/)
export type WorkspaceId = z.infer<typeof workspaceIdSchema>

export const workspaceVersionSchema = apiVersionSchema
export type WorkspaceVersion = z.infer<typeof workspaceVersionSchema>

export const workspaceRecordHomeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), hostId: workspaceIdSchema }),
  z.object({ kind: z.literal('organization'), serviceId: workspaceIdSchema, organizationId: workspaceIdSchema }),
]).meta({ description: 'The server that holds the record: one host, or the Solus API of an organization. A record on a host can have an organization and not be in its Solus API.' })
export type WorkspaceRecordHome = z.infer<typeof workspaceRecordHomeSchema>

export const solusApiErrorCodeSchema = z.enum([
  'invalid_request', 'invalid_cursor', 'unauthenticated', 'forbidden', 'not_found', 'moved', 'conflict', 'idempotency_conflict',
  'stale_version', 'version_required', 'payload_too_large', 'rate_limited', 'internal_error', 'not_supported', 'unavailable',
  'run_session_not_found', 'run_session_conflict', 'run_session_busy', 'run_request_invalid', 'run_limit_reached', 'project_not_found', 'project_ambiguous',
])
export type SolusApiErrorCode = z.infer<typeof solusApiErrorCodeSchema>

const record = {
  id: workspaceIdSchema,
  home: workspaceRecordHomeSchema,
  organizationId: workspaceIdSchema.nullable().meta({ description: 'The organization of the record. It is null for a record of a person.' }),
  ownerKey: workspaceIdSchema,
  role: resourceRoleSchema.meta({ description: 'What the caller can do with the record.' }),
  version: workspaceVersionSchema,
  createdAt: datetime,
  updatedAt: datetime,
}

export const workspaceUserSchema = z.object({
  id: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('account'), accountId: z.string().max(256) }),
    z.object({ kind: z.literal('local'), localId: z.string().max(256) }),
    z.object({ kind: z.literal('guest'), guestId: z.string().max(256) }),
  ]),
  displayName: z.string().max(500),
  email: z.string().max(500).optional(),
  avatarUrl: z.string().max(2048).optional(),
}).meta({ description: 'A person, a user of one host, or a guest with a share link.' })

export const workspaceIssueProviderSchema = z.enum(['github', 'jira', 'linear'])

export const workspaceAttributionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), user: workspaceUserSchema }),
  z.object({ kind: z.literal('agent'), sessionId: z.string().max(256), provider: agentIdSchema.optional(), title: z.string().max(500).optional(), for: workspaceUserSchema.optional() }),
  z.object({ kind: z.literal('automation'), automationId: z.string().max(256), name: z.string().max(500).optional(), for: workspaceUserSchema.optional() }),
  z.object({ kind: z.literal('service'), installationId: z.string().max(256), name: z.string().max(500), for: workspaceUserSchema.optional() }),
  z.object({ kind: z.literal('upstream'), provider: workspaceIssueProviderSchema }),
  z.object({ kind: z.literal('system') }),
]).meta({ description: 'Who did something: a person, the agent of a session and the person it worked for, an automation, a service outside Solus, an upstream system, or Solus.' })

export const workspaceWorkTypeSchema = z.enum(['doc', 'slides', 'artifact'])
const workExample = { id: 'work_example', home: { kind: 'local' as const, hostId: 'host_example' }, organizationId: null, ownerKey: 'local:host_user_example', role: 'owner' as const, version: 'v1-example', createdAt: '2026-09-28T16:00:00Z', updatedAt: '2026-09-28T16:00:00Z', title: 'API notes', type: 'doc' as const, preview: 'Review notes', sessionIds: [], pinned: false, cwd: '~', agentProvider: 'codex' as const }

export const workspaceWorkShareSchema = z.object({
  named: count.meta({ description: 'The number of people and teams that the work is shared with by name.' }),
  organization: z.boolean().meta({ description: 'True when the full organization can open the work.' }),
  link: z.object({ role: shareRoleSchema, expiresAt: datetime.nullable() }).nullable(),
}).meta({ description: 'Who can open the work. It is absent when the caller cannot see it.' })

const workSummarySchema = z.object({
  ...record,
  title: z.string().min(1).max(500),
  type: workspaceWorkTypeSchema,
  preview: z.string().max(2000),
  sessionIds: z.array(workspaceIdSchema).max(200),
  pinned: z.boolean(),
  cwd: z.string().max(4096).meta({ description: 'The folder that the work was made in.' }),
  agentProvider: agentIdSchema,
  share: workspaceWorkShareSchema.optional(),
})
export const workspaceWorkSummarySchema = workSummarySchema
  .meta({ description: 'A work without its content.', examples: [workExample] })
export type WorkspaceWorkSummary = z.infer<typeof workspaceWorkSummarySchema>

export const workspaceWorkSchema = workSummarySchema.extend({
  content: z.string().max(4_000_000),
  contentVersion: count.meta({ description: 'The version of the content. It goes up by one each time the content changes. A new title does not change it.' }),
  contentHash: z.string().max(128).meta({ description: 'The SHA-256 of `content`.' }),
  contentAuthor: workspaceAttributionSchema.nullable().meta({ description: 'Who wrote the present content. It is null when Solus did not record the author.' }),
}).meta({ description: 'A document, a slide deck, or an artifact.', examples: [{ ...workExample, content: '# API notes\nReview the contract.', contentVersion: 1, contentHash: 'a3f1c0de', contentAuthor: null }] })
export type WorkspaceWork = z.infer<typeof workspaceWorkSchema>

export const workspaceCreateWorkSchema = z.strictObject({
  id: workspaceIdSchema.optional().meta({ description: 'The id of the new work. When it is absent, the server makes one.' }),
  title: z.string().min(1).max(500),
  type: workspaceWorkTypeSchema,
  content: z.string().max(4_000_000),
  agentProvider: agentIdSchema.optional(),
  cwd: nullableText(4096).optional(),
  originSessionId: workspaceIdSchema.nullable().optional().meta({ description: 'The session that makes the work. The people who can open the session can open the work.' }),
}).meta({ examples: [{ title: 'API notes', type: 'doc', content: '# API notes' }] })
export type WorkspaceCreateWork = z.infer<typeof workspaceCreateWorkSchema>

export const workspaceUpdateWorkSchema = z.strictObject({
  title: z.string().min(1).max(500).optional(),
  content: z.string().max(4_000_000).optional(),
}).refine(value => value.title !== undefined || value.content !== undefined, 'Give a title or a content.')
  .meta({ description: 'The fields to change. A field that is absent stays the same.', minProperties: 1 })
export type WorkspaceUpdateWork = z.infer<typeof workspaceUpdateWorkSchema>

export const workspaceRequestWorkReviewSchema = z.strictObject({
  reviewerIds: z.array(workspaceIdSchema).min(1).max(50),
  message: z.string().max(2000).optional(),
  expectedContentVersion: count.meta({ description: 'The `contentVersion` that the reviewers must look at. The server refuses the request when the content is newer.' }),
}).meta({ examples: [{ reviewerIds: ['user_123'], message: 'Please check the rollout plan.', expectedContentVersion: 4 }] })
export type WorkspaceRequestWorkReview = z.infer<typeof workspaceRequestWorkReviewSchema>

export const workspaceWorkReviewSchema = z.object({
  state: z.enum(['draft', 'in_review', 'changes_requested', 'approved']),
  reviewers: z.array(z.object({
    reviewerId: z.string().max(256),
    displayName: z.string().max(200),
    decision: z.enum(['approved', 'changes_requested', 'commented']).nullable(),
    isStale: z.boolean().meta({ description: 'True when the content changed after the decision.' }),
    isAwaiting: z.boolean().meta({ description: 'True when the reviewer did not answer yet.' }),
  })).max(200),
}).meta({ description: 'The state of the review of a work. A review does not stop a change or a publication.', examples: [{ state: 'in_review', reviewers: [{ reviewerId: 'user_123', displayName: 'Alice', decision: null, isStale: false, isAwaiting: true }] }] })
export type WorkspaceWorkReview = z.infer<typeof workspaceWorkReviewSchema>

export const workspaceWorkPageSchema = page(workspaceWorkSummarySchema)
export type WorkspaceWorkPage = z.infer<typeof workspaceWorkPageSchema>

export const workspaceWorkSearchHitSchema = z.object({
  id: workspaceIdSchema,
  title: z.string().max(500),
  type: workspaceWorkTypeSchema,
  updatedAt: datetime,
  snippet: z.string().max(2000),
}).meta({ description: 'A work that has the words, with the text around them.' })
export const workspaceWorkSearchPageSchema = page(workspaceWorkSearchHitSchema)
export type WorkspaceWorkSearchPage = z.infer<typeof workspaceWorkSearchPageSchema>


export const workspaceSessionStateSchema = z.object({
  autoSettleDisabledAt: datetime.optional(),
  settledAt: datetime.nullable(),
  settledBy: z.enum(['person', 'pull-request', 'issue', 'idle']).nullable(),
}).meta({ description: 'The state that all people see. The session settles when its pull requests or issues end.' })
export type WorkspaceSessionState = z.infer<typeof workspaceSessionStateSchema>

export const workspaceSessionViewSchema = z.object({
  pinOrderKey: z.string().max(256).optional(),
  activeOrderKey: z.string().max(256).optional(),
  settledAt: datetime.nullable(),
  archivedAt: datetime.nullable(),
  snoozedUntil: datetime.nullable(),
  snoozeNote: z.string().max(1000).nullable(),
  viewedAt: datetime.optional(),
  readState: z.object({
    unread: z.enum(['finished', 'failed', 'marked']).nullable(),
    turnId: z.string().nullable(),
    revision: z.int().nonnegative(),
  }).optional(),
}).meta({ description: 'The place of the session in the caller’s list. Other people do not see it.' })
export type WorkspaceSessionView = z.infer<typeof workspaceSessionViewSchema>

export const workspacePullRequestIdentitySchema = z.object({
  repository: z.string().min(1).max(512).meta({ description: 'The repository, as `host/owner/repo` in lower case.' }),
  number: z.int().min(1),
}).meta({ description: 'A pull request of a repository.' })

export const workspaceSessionPullRequestSchema = workspacePullRequestIdentitySchema.extend({
  sessionId: workspaceIdSchema,
  url: z.string().max(2048),
  title: z.string().max(1000),
  source: z.enum(['branch', 'created', 'agent', 'manual']).meta({ description: 'How the pull request came to the session.' }),
  createdBy: workspaceAttributionSchema.optional(),
  linkedAt: datetime,
  snapshot: z.object({
    number: z.int().min(1),
    url: z.string().max(2048),
    title: z.string().max(1000),
    state: z.enum(['open', 'closed', 'merged']),
    draft: z.boolean(),
    updatedAt: z.string().max(64),
    baseRepo: z.object({ host: z.string().max(256), owner: z.string().max(256), repo: z.string().max(256) }),
  }).optional().meta({ description: 'The last state that Solus read from the provider.' }),
  missing: z.boolean().optional().meta({ description: 'True when the provider does not have the pull request.' }),
  watch: z.object({ startedAt: datetime }).optional().meta({ description: 'Present while the session watches the pull request.' }),
}).meta({ description: 'A pull request of a session.' })
export type WorkspaceSessionPullRequest = z.infer<typeof workspaceSessionPullRequestSchema>

export const workspaceIssueCategorySchema = z.enum(['open', 'active', 'done'])
export const workspaceIssueRoleSchema = z.enum(['working', 'referenced']).meta({ description: '`working` when the session does the work of the issue.' })
export const workspaceSessionIssueSchema = z.object({
  issueId: z.string().min(1).max(512).meta({ description: 'The issue key.' }),
  providerId: workspaceIssueProviderSchema,
  reference: z.string().max(512).optional().meta({ description: 'The short name at the provider: `owner/repo#123` or `PROJ-12`.' }),
  title: z.string().max(1000),
  url: z.string().max(2048).nullable(),
  state: z.object({ id: z.string().max(256).optional(), name: z.string().max(256), category: workspaceIssueCategorySchema }).nullable()
    .meta({ description: 'It is null when the server has no copy of the issue.' }),
  category: workspaceIssueCategorySchema.nullable(),
  role: workspaceIssueRoleSchema,
  source: z.enum(['manual', 'agent', 'system']),
  linkedAt: datetime,
}).meta({ description: 'An issue of a session.' })
export type WorkspaceSessionIssue = z.infer<typeof workspaceSessionIssueSchema>

export const workspaceSessionExecutionSchema = z.object({
  revision: z.int().positive(),
  current: z.object({
    runId: z.string(),
    phase: sessionExecutionPhaseSchema,
    startedAt: datetime,
    waitingForAgents: z.literal(true).optional(),
    rateLimitResetsAt: datetime.optional(),
  }).nullable(),
  lastTurn: z.object({
    runId: z.string(),
    outcome: sessionTurnOutcomeSchema,
    startedAt: datetime,
    endedAt: datetime,
  }).nullable(),
  hasPendingQuestion: z.literal(true).optional(),
  needsUserAction: z.literal(true).optional(),
  awaitingApproval: z.literal(true).optional(),
  delegatedRequest: delegatedRequestSchema.optional(),
}).meta({ description: 'The turn that runs now and the last turn that ended.' })
export type WorkspaceSessionExecution = z.infer<typeof workspaceSessionExecutionSchema>

const publicationSchema = z.enum(['local', 'published'])

export const workspaceSessionSchema = z.object({
  ...record,
  provider: agentIdSchema,
  earlierProviders: agentIdSchema.array().optional().meta({ description: 'Present when `include` has `earlierProviders`.' }),
  title: nullableText(500),
  customTitle: nullableText(500).meta({ description: 'The title that a person gave.' }),
  projectId: nullableText(200),
  projectPath: z.string().max(4096).meta({ description: 'The folder of the session, in the form that the provider uses for its files.' }),
  projectRemote: nullableText(4096).meta({ description: 'The repository of the project, as `host/owner/repo`.' }),
  projectRoot: nullableText(4096),
  cwd: nullableText(4096),
  branch: nullableText(256),
  isWorktree: z.boolean(),
  attachedFolders: z.array(sessionAttachedFolderSchema).max(512),
  slug: nullableText(500),
  place: sessionPlaceSchema.nullable(),
  startedBy: sessionStarterSchema.nullable(),
  parentSessionId: workspaceIdSchema.nullable(),
  rootSessionId: workspaceIdSchema.nullable(),
  delegation: z.object({ messageId: z.string().max(256), depth: count, createdAt: datetime }).nullable(),
  status: z.enum(['idle', 'running', 'interrupted']),
  execution: workspaceSessionExecutionSchema.optional(),
  model: nullableText(256),
  reasoningEffort: reasoningEffortSchema.nullable(),
  publication: publicationSchema,
  size: count,
  runnerHostId: workspaceIdSchema.nullable().meta({ description: 'The host that runs the session.' }),
  head: z.string().nullable().optional().meta({ description: 'The commit of the copy of the session in Solus Cloud.' }),
  syncedTurn: count.optional().meta({ description: 'The number of turns in the copy of the session in Solus Cloud.' }),
  lastRunHostId: workspaceIdSchema.nullable().optional(),
  runningHostId: workspaceIdSchema.nullable().optional(),
  state: workspaceSessionStateSchema.nullable(),
  view: workspaceSessionViewSchema.nullable(),
  listed: z.boolean().meta({ description: 'True when the session is in the caller’s list.' }),
  hasPendingQuestion: z.literal(true).optional(),
  sharedBy: workspaceIdSchema.optional(),
  grantedAt: datetime.optional(),
  pullRequests: z.array(workspaceSessionPullRequestSchema).max(500),
  dismissedPullRequests: z.array(workspacePullRequestIdentitySchema).optional().meta({ description: 'Present when `include` has `dismissedPullRequests`.' }),
  issues: z.array(workspaceSessionIssueSchema).max(500).optional(),
}).meta({ description: 'The record of a conversation with an agent. `updatedAt` is the time of the last activity.', examples: [{ id: 'session_example', home: { kind: 'organization', serviceId: 'api_example', organizationId: 'org_example' }, organizationId: 'org_example', ownerKey: 'user_example', role: 'owner', version: 'v1-example', createdAt: '2026-09-28T16:00:00Z', updatedAt: '2026-09-28T16:00:00Z', provider: 'codex', title: 'Review the API', customTitle: null, projectId: null, projectPath: 'project-example', projectRemote: null, projectRoot: '/home/example/project', cwd: '/home/example/project', branch: 'main', isWorktree: false, attachedFolders: [], slug: null, place: 'project', startedBy: { kind: 'person', personKey: 'user_example' }, parentSessionId: null, rootSessionId: null, delegation: null, status: 'idle', model: null, reasoningEffort: null, publication: 'published', size: 0, runnerHostId: 'host_example', state: null, view: null, listed: true, pullRequests: [] }] })
export type WorkspaceSession = z.infer<typeof workspaceSessionSchema>

export const SESSION_TREE_MAX = 1000

export const workspaceSessionCompletionSchema = z.object({
  completed: z.array(z.object({ sessionId: workspaceIdSchema, view: workspaceSessionViewSchema })),
  remote: z.array(z.object({
    sessionId: workspaceIdSchema, runnerHostId: workspaceIdSchema, organizationId: workspaceIdSchema, publication: publicationSchema,
  })),
}).meta({ description: 'The completed sessions, or the children to complete on other hosts before trying again.' })
export type WorkspaceSessionCompletion = z.infer<typeof workspaceSessionCompletionSchema>

export const SESSION_LIST_ACTION_MAX = 100
export const workspaceSessionListActionSchema = z.strictObject({
  sessionIds: z.array(workspaceIdSchema).min(1).max(SESSION_LIST_ACTION_MAX),
  action: z.enum(['complete', 'reopen', 'archive', 'restore', 'snooze', 'orderActive', 'orderPinned']),
  completedRemoteIds: z.array(workspaceIdSchema).max(SESSION_TREE_MAX).optional().meta({ description: 'For complete, the child sessions already completed on other hosts.' }),
  orderKeys: z.array(z.string().min(1).max(256)).max(SESSION_LIST_ACTION_MAX).optional().meta({ description: 'For ordering, one key per session in the same order as sessionIds.' }),
  snoozedUntil: datetime.nullable().optional(),
  snoozeNote: z.string().max(1000).optional(),
}).refine(input => {
  if (new Set(input.sessionIds).size !== input.sessionIds.length) return false
  if (input.action !== 'complete' && input.completedRemoteIds !== undefined) return false
  const ordered = input.action === 'orderActive' || input.action === 'orderPinned'
  if (ordered ? input.orderKeys?.length !== input.sessionIds.length : input.orderKeys !== undefined) return false
  return input.action === 'snooze' ? input.snoozedUntil !== undefined : input.snoozedUntil === undefined && input.snoozeNote === undefined
})
  .meta({ description: 'Apply one action to selected sessions. For snooze, send a time or null to wake the sessions.' })
export type WorkspaceSessionListAction = z.infer<typeof workspaceSessionListActionSchema>

export const workspaceSessionListResultSchema = z.object({
  items: z.array(z.object({
    sessionId: workspaceIdSchema,
    completion: workspaceSessionCompletionSchema.optional(),
    view: workspaceSessionViewSchema.optional(),
    state: workspaceSessionStateSchema.optional(),
  })),
}).meta({ description: 'The result for each accessible session. Completion includes the children of each selected session.' })
export type WorkspaceSessionListResult = z.infer<typeof workspaceSessionListResultSchema>

export const workspaceUpdateSessionSchema = z.strictObject({
  organizationId: workspaceIdSchema.optional().meta({ description: 'Move the caller’s personal session to this organization. It must be the organization of the request.' }),
  settled: z.boolean().optional().meta({ description: 'Settle the session in the caller’s list, or make it active again. When an editor makes it active again, the state that all people see also changes.' }),
  archived: z.boolean().optional().meta({ description: 'Take the session out of the caller’s list, or put it back.' }),
  snoozedUntil: datetime.nullable().optional().meta({ description: 'Hide the session until this time. Null shows it again now.' }),
  snoozeNote: z.string().max(1000).optional(),
  pinOrderKey: z.string().min(1).max(256).optional(),
  activeOrderKey: z.string().min(1).max(256).optional(),
  autoSettle: z.boolean().optional().meta({ description: 'False keeps the session active when its pull requests or issues end.' }),
}).meta({ description: 'The fields to change. A field that is absent stays the same.', minProperties: 1, examples: [{ settled: true }] })
export type WorkspaceUpdateSession = z.infer<typeof workspaceUpdateSessionSchema>

const indexing = z.boolean().meta({ description: 'True while the host reads its sessions for the first time. The list is then not complete. Ask again later.' })

export const workspaceSessionPageSchema = page(workspaceSessionSchema).extend({ indexing })
export type WorkspaceSessionPage = z.infer<typeof workspaceSessionPageSchema>

export const workspaceSessionSearchMatchSchema = z.object({
  snippet: z.string().max(2000),
  timestamp: datetime,
  messagePosition: count.meta({ description: 'The place of the message in the session.' }),
  rank: z.number(),
  target: z.object({
    sourceSessionId: z.string(), messageId: z.string().nullable(), role: z.string(), timestamp: datetime, text: z.string().max(256),
  }).optional().meta({ description: 'The message to open.' }),
}).meta({ description: 'One place in a session that has the words.' })
export type WorkspaceSessionSearchMatch = z.infer<typeof workspaceSessionSearchMatchSchema>

export const workspaceSessionSearchHitSchema = z.object({
  session: workspaceSessionSchema,
  rank: z.number(),
  timestamp: datetime,
  reason: z.object({ field: z.enum(['id', 'title', 'branch', 'pullRequest', 'issue', 'linkedPullRequest', 'messages']), text: z.string() }).optional()
    .meta({ description: 'The field of the session that has the words.' }),
  matches: z.array(workspaceSessionSearchMatchSchema).max(3).meta({ description: 'The best matches in the messages, the best one first. It is empty when only a name has the words.' }),
}).meta({ description: 'A session that has the words.' })
export type WorkspaceSessionSearchHit = z.infer<typeof workspaceSessionSearchHitSchema>

export const workspaceSessionSearchPageSchema = page(workspaceSessionSearchHitSchema).extend({ total: count, indexing })
export type WorkspaceSessionSearchPage = z.infer<typeof workspaceSessionSearchPageSchema>

export const workspaceTranscriptPartSchema = z.object({
  messageId: workspaceIdSchema,
  role: z.enum(['user', 'assistant', 'system', 'tool']),
  timestamp: datetime,
  content: z.string().max(65536),
  contentOffset: count.meta({ description: 'The position of this part in the message, in Unicode code points.' }),
  isLastPart: z.boolean(),
  toolName: nullableText(256),
  parentToolUseId: workspaceIdSchema.nullable(),
}).meta({ description: 'A text message, or a part of a long one. Join the parts of one `messageId` to get the full message. Tool inputs and attachments are not here.' })
export type WorkspaceTranscriptPart = z.infer<typeof workspaceTranscriptPartSchema>

export const workspaceTranscriptPageSchema = page(workspaceTranscriptPartSchema)
  .meta({ examples: [{ items: [{ messageId: 'message_example', role: 'user', timestamp: '2026-09-28T16:00:00Z', content: 'Review the API.', contentOffset: 0, isLastPart: true, toolName: null, parentToolUseId: null }], nextCursor: null }] })
export type WorkspaceTranscriptPage = z.infer<typeof workspaceTranscriptPageSchema>

export const workspaceTurnIndexSchema = z.coerce.number().int().min(0)


export const workspaceSessionReferenceSchema = z.strictObject({ kind: z.literal('session'), id: workspaceIdSchema }).meta({ description: 'A session, named by its id.' })
export const workspaceLinkSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('issue'), id: z.string().min(1).max(512).meta({ description: 'The issue key.' }) }),
  workspaceSessionReferenceSchema,
]).meta({ description: 'The record that has the link.' })
export type WorkspaceLinkSource = z.infer<typeof workspaceLinkSourceSchema>

export const workspaceLinkTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('work'), id: workspaceIdSchema }),
  z.strictObject({ kind: z.literal('plan'), sessionId: workspaceIdSchema, planId: z.string().min(1).max(256) }),
  z.strictObject({ kind: z.literal('pr'), url: z.string().min(1).max(2048) }),
  z.strictObject({ kind: z.literal('automation'), id: workspaceIdSchema, hostId: workspaceIdSchema.optional().meta({ description: 'The host that has the automation.' }) }),
  workspaceSessionReferenceSchema,
  z.strictObject({ kind: z.literal('file'), path: z.string().min(1).max(4096), hostId: workspaceIdSchema.meta({ description: 'The host that has the file. It is the host that runs the session.' }) }),
]).meta({ description: 'The item that the link points to. An issue can link to a work, a plan, a pull request, an automation, or a session. A session can link to a work, a file, a pull request, or an automation.' })
export type WorkspaceLinkTarget = z.infer<typeof workspaceLinkTargetSchema>

const linkEndFields = { from: workspaceLinkSourceSchema, to: workspaceLinkTargetSchema }
export const workspaceLinkEndsSchema = z.strictObject(linkEndFields)
export type WorkspaceLinkEnds = z.infer<typeof workspaceLinkEndsSchema>

export const workspaceCreateLinkSchema = workspaceLinkEndsSchema.extend({
  title: z.string().max(512).optional().meta({ description: 'A name for the link. When it is absent, the name comes from the item.' }),
  role: workspaceIssueRoleSchema.optional().meta({ description: 'For a link from an issue to a session. The default is `working`.' }),
  originSessionId: workspaceIdSchema.optional().meta({ description: 'The session that makes the link.' }),
}).meta({ examples: [{ from: { kind: 'session', id: 'ses_01' }, to: { kind: 'pr', url: 'https://github.com/acme/app/pull/7' } }] })
export type WorkspaceCreateLink = z.infer<typeof workspaceCreateLinkSchema>

export const workspaceLinkIdSchema = z.string().min(1).max(8000).regex(/^[A-Za-z0-9_-]+$/)
export const workspaceLinkSchema = z.object({
  id: workspaceLinkIdSchema.meta({ description: 'The id of the link. The same two ends always have the same id.' }),
  ...linkEndFields,
}).meta({ description: 'A link from an issue or a session to an item.' })
export type WorkspaceLink = z.infer<typeof workspaceLinkSchema>

export const workspaceSessionLinkSchema = workspaceLinkSchema.extend({
  title: z.string(),
  state: z.enum(['open', 'draft', 'closed', 'merged', 'missing', 'active', 'done', 'unknown']).optional()
    .meta({ description: 'The last state of a pull request or an issue. `unknown` when Solus did not read it yet.' }),
  source: z.enum(['branch', 'created', 'agent', 'manual', 'system']).optional(),
  reference: z.string().optional().meta({ description: 'The short name of an issue at its provider.' }),
  url: z.string().optional(),
}).meta({ description: 'A link of a session, with the name and the state of the item.' })
export type WorkspaceSessionLink = z.infer<typeof workspaceSessionLinkSchema>
export const workspaceSessionLinkPageSchema = page(workspaceSessionLinkSchema)
export type WorkspaceSessionLinkPage = z.infer<typeof workspaceSessionLinkPageSchema>


export const workspaceAdmitSessionSchema = z.strictObject({
  record: z.strictObject({
    provider: agentIdSchema,
    projectPath: z.string().max(4096),
    cwd: z.string().max(4096).nullable(),
    privateToOwner: z.boolean(),
  }).optional().meta({ description: 'The first facts of the session. The server writes the session record with the admission.' }),
}).meta({ examples: [{}] })
export type WorkspaceAdmitSession = z.infer<typeof workspaceAdmitSessionSchema>

export const workspaceSessionAdmissionSchema = z.object({
  sessionId: workspaceIdSchema,
  organizationId: workspaceIdSchema,
  ownerKey: workspaceIdSchema,
  hostId: workspaceIdSchema,
  admittedAt: datetime,
}).meta({ description: 'The permission for a host to run a session of the organization.', examples: [{ sessionId: 'session_example', organizationId: 'org_example', ownerKey: 'user_example', hostId: 'host_example', admittedAt: '2026-09-28T16:00:00Z' }] })
export type WorkspaceSessionAdmission = z.infer<typeof workspaceSessionAdmissionSchema>


const insightAttributeValueSchema = z.union([z.string(), z.number(), z.boolean()])
export const workspaceInsightAttributesSchema = z.record(z.string().max(128), insightAttributeValueSchema)
  .meta({ description: 'The recorded counts, times, and labels. In a list, the prompt has its first 200 characters only.' })

export const workspaceInsightIdSchema = z.string().min(1).max(1024)
const insightSchema = z.object({
  id: workspaceInsightIdSchema,
  traceId: workspaceIdSchema,
  sessionId: workspaceIdSchema.nullable(),
  hostId: workspaceIdSchema,
  userId: workspaceIdSchema.nullable(),
  userEmail: z.email().max(320).nullable(),
  provider: nullableText(64),
  model: nullableText(256),
  startedAt: datetime,
  endedAt: datetime.nullable(),
  durationMs: count,
  status: z.string().max(64),
  costUsd: z.number().min(0).nullable(),
  inputTokens: count.nullable(),
  outputTokens: count.nullable(),
  name: z.string().max(256),
  service: z.string().max(128),
  origin: nullableText(64),
  projectRoot: nullableText(4096),
  attributes: workspaceInsightAttributesSchema,
})
export const workspaceInsightSchema = insightSchema
  .meta({ description: 'The measurements of one agent turn. A cost or a token count that is not known is null.', examples: [{ id: 'WyJob3N0X2V4YW1wbGUiLCJ0cmFjZV9leGFtcGxlIl0', traceId: 'trace_example', sessionId: 'session_example', hostId: 'host_example', userId: 'user_example', userEmail: null, provider: 'codex', model: null, startedAt: '2026-09-28T16:00:00Z', endedAt: '2026-09-28T16:00:01Z', durationMs: 1000, status: 'ok', costUsd: null, inputTokens: 120, outputTokens: 60, name: 'turn', service: 'solus.sessions', origin: 'typed', projectRoot: null, attributes: { toolCallCount: 3 } }] })
export type WorkspaceInsight = z.infer<typeof workspaceInsightSchema>

export const workspaceInsightPageSchema = page(workspaceInsightSchema).extend({
  window: z.object({ since: datetime, until: datetime })
    .meta({ description: 'The range of start times that the list has, at most 31 days. `since` is inclusive and `until` is exclusive. All pages have the same range.' }),
})
export type WorkspaceInsightPage = z.infer<typeof workspaceInsightPageSchema>

export const workspaceInsightSpanSchema = z.object({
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
  startedAt: datetime,
  endedAt: datetime.nullable(),
  status: z.string().max(64),
  attributes: workspaceInsightAttributesSchema,
}).meta({ description: 'One step of a turn.' })
export type WorkspaceInsightSpan = z.infer<typeof workspaceInsightSpanSchema>

export const workspaceInsightEventSchema = z.object({
  spanId: workspaceIdSchema,
  occurredAt: datetime,
  level: z.enum(['debug', 'info', 'warn', 'error']),
  name: z.string().max(256),
  tag: z.string().max(256),
  file: z.string().max(1024),
  attributes: workspaceInsightAttributesSchema,
}).meta({ description: 'One log entry of a step.' })

export const workspaceInsightDetailSchema = insightSchema.extend({
  spans: z.array(workspaceInsightSpanSchema),
  events: z.array(workspaceInsightEventSchema),
}).meta({ description: 'The measurements of one agent turn, with all its steps and log entries.' })
export type WorkspaceInsightDetail = z.infer<typeof workspaceInsightDetailSchema>

export const workspaceNotificationEventSchema = subjectEventSchema.extend({
  by: workspaceAttributionSchema,
  createdAt: datetime,
  resolvedAt: datetime.nullable().meta({ description: 'The time when the event stopped to wait for a person. It is null when the event waits, and when it did not ask for something.' }),
}).meta({ description: 'One thing that happened to the subject of a notification.' })
export type WorkspaceNotificationEvent = z.infer<typeof workspaceNotificationEventSchema>

const notificationSchema = solusNotificationSchema.extend({
  id: workspaceIdSchema.meta({ description: 'The id of the newest event.' }),
  organizationId: record.organizationId,
  subjectKey: z.string().meta({ description: 'The name of the subject. It stays the same when a new event comes.' }),
  head: workspaceNotificationEventSchema.meta({ description: 'The newest event.' }),
  ask: workspaceNotificationEventSchema.nullable().meta({ description: 'The newest event that waits for the caller, or null.' }),
  readAt: datetime.nullable(),
  doneAt: datetime.nullable().meta({ description: 'The time when the caller marked the notification as done. A new event makes it null again.' }),
})
export const workspaceNotificationSchema = notificationSchema
  .meta({ description: 'What happened to one subject, such as a session, a work, or a pull request.' })
export type WorkspaceNotification = z.infer<typeof workspaceNotificationSchema>

export const workspaceNotificationPageSchema = page(workspaceNotificationSchema).extend({ items: z.array(workspaceNotificationSchema).max(NOTIFICATION_PAGE_MAX) })
export type WorkspaceNotificationPage = z.infer<typeof workspaceNotificationPageSchema>

export const workspaceNotificationDetailSchema = notificationSchema.extend({
  events: z.array(workspaceNotificationEventSchema).max(NOTIFICATION_EVENTS_KEPT).meta({ description: 'The events that the server keeps, newest first.' }),
}).meta({ description: 'A notification with its events.' })
export type WorkspaceNotificationDetail = z.infer<typeof workspaceNotificationDetailSchema>

export const workspaceNotificationCountSchema = z.object({
  needsYou: count.max(NOTIFICATION_COUNT_CAP).meta({ description: 'The number of notifications that wait for the caller.' }),
  unread: count.max(NOTIFICATION_COUNT_CAP).meta({ description: 'The number of open notifications that the caller did not read.' }),
}).meta({ description: 'The open notifications of the caller. Each count stops at its largest value.', examples: [{ needsYou: 2, unread: 5 }] })
export type WorkspaceNotificationCount = z.infer<typeof workspaceNotificationCountSchema>

export const workspaceUpdateNotificationSchema = z.strictObject({
  read: z.boolean().optional(),
  done: z.boolean().optional().meta({ description: '`true` removes the notification from the open ones. `false` returns it.' }),
}).refine(value => value.read !== undefined || value.done !== undefined, 'Give read or done.')
  .meta({ description: 'The marks to change. A mark that is absent stays the same.', minProperties: 1, examples: [{ read: true }] })
export type WorkspaceUpdateNotification = z.infer<typeof workspaceUpdateNotificationSchema>

export const workspaceRunNotificationActionSchema = z.strictObject({ actionId: z.string().min(1).max(256) })
  .meta({ description: 'The action to run.', examples: [{ actionId: 'approve' }] })
export type WorkspaceRunNotificationAction = z.infer<typeof workspaceRunNotificationActionSchema>
