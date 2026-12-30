


import type { AgentId, WorkType } from './types'
import type { Attribution } from './user'
import type { Activity } from './activity'
import type { IssueSource, IssueStatusCategory } from './task-sources'
import type { TaskProviderMetadata } from './task-data'

export type IssueProviderId = 'github' | 'jira' | 'linear'

export type IssueKind = 'issue' | 'draft'

export type IssueSessionRole = 'working' | 'referenced'

export interface IssueState {
  id?: string
  name: string
  category: IssueStatusCategory
}

export interface IssueColumn {
  id: string
  name: string
  category: IssueStatusCategory
}

export interface IssuePlacement {
  sourceKey: string
  columnId: string | null
}

export type IssueField = 'title' | 'body' | 'labels' | 'assignee' | 'priority' | 'dueDate'

export interface IssueEpic {
  provider: IssueProviderId
  externalId: string
  url: string
  title: string
  body: string
}

export interface IssueAssigneeCandidate {
  accountId?: string
  login: string
  avatarUrl?: string
}

export function assigneeKey(person: IssueAssigneeCandidate): string {
  return person.accountId ?? person.login
}

export type IssuePriority = 'urgent' | 'high' | 'medium' | 'low'

export interface IssuePr {
  url: string
  number: number
}

export interface IssuePrSnapshot {
  number: number
  url: string
  title: string
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  updatedAt: string
  baseRepo: { host: string; owner: string; repo: string }
}

export interface IssueSidebarPrLink {
  snapshot?: IssuePrSnapshot
  missing?: boolean
  number: number
  url?: string
  title?: string
  targetScope?: string
  createdBy?: Attribution
  originSessionId?: string
  ownerSessionId?: string
}

export interface Issue {
  id: string
  providerId: IssueProviderId
  kind: IssueKind
  reference?: string
  title: string
  body: string
  url: string | null
  state: IssueState
  category: IssueStatusCategory
  placements: IssuePlacement[]
  assignees?: IssueAssigneeCandidate[]
  assignee?: string
  assigneeAvatarUrl?: string
  author?: IssueAssigneeCandidate
  commentCount?: number
  labels: string[]
  epic?: IssueEpic
  dueDate?: string
  priority?: IssuePriority
  pr?: IssuePr
  writableFields: IssueField[]
  createdAt?: number
  updatedAt: number
  lastReadAt?: number
}

export interface IssueCreateInput {
  source: IssueSource
  title: string
  body?: string
  columnId?: string
  assignees?: string[]
  assignee?: string | null
  dueDate?: string | null
  priority?: IssuePriority | null
  labels?: string[]
}

export interface IssueUpdatePatch {
  title?: string
  body?: string
  assignees?: string[]
  assignee?: string | null
  dueDate?: string | null
  priority?: IssuePriority | null
  labels?: string[]
}

export type IssueMoveTarget =
  | { sourceKey: string; columnId: string }
  | { category: IssueStatusCategory }
  | { statusId: string }

export const ISSUE_COMMENT_AUDIENCES = ['internal', 'public'] as const
export type IssueCommentAudience = typeof ISSUE_COMMENT_AUDIENCES[number]
export type IssueCommentInput =
  | string
  | { body: string; audience: IssueCommentAudience }
  | { draft: { body: string; audience?: IssueCommentAudience } }

export interface IssueComment {
  audience?: IssueCommentAudience
  providerCommentId?: string
  id: string
  issueId: string
  author?: Attribution
  externalAuthor?: string | null
  originSessionId?: string | null
  body: string
  createdAt: number
  unsent?: boolean
  sendError?: string
}

export type IssueLinkKind = 'work' | 'plan' | 'pr' | 'automation'

export interface IssueLink {
  issueId: string
  kind: IssueLinkKind
  targetScope: string
  targetKey: string
  title: string
  url?: string | null
  liveTitle?: string
  liveStatus?: string
  createdBy: Attribution
  originSessionId?: string
  ownerSessionId?: string
  linkedAt: number
  pinned?: boolean
  missing?: boolean
}

export interface IssueLinkTarget {
  kind: IssueLinkKind
  targetScope: string
  targetKey: string
}

export interface IssueLinkedIssue extends IssueLinkTarget {
  issueId: string
  title: string
  category: IssueStatusCategory
  reference?: string
}

export interface IssueLinkInput {
  kind: IssueLinkKind
  targetScope?: string
  targetKey: string
  title?: string
  url?: string | null
  automatic?: boolean
  originSessionId?: string | null
  pinned?: boolean
}

export type IssueEventKind =
  | 'created'
  | 'status_changed'
  | 'priority_changed'
  | 'assignee_changed'
  | 'due_date_changed'
  | 'title_changed'
  | 'labels_changed'
  | 'linked'
  | 'unlinked'
  | 'session_started'



export interface IssueDetails {
  task: Issue
  commentAudiences?: boolean
  providerMetadata?: TaskProviderMetadata
  statusOptions?: IssueStatusOptions
  comments: IssueComment[]
  links: IssueLink[]
  activity: Activity[]
  fromCache?: boolean
}

export interface IssueStatusOptions {
  columns: IssueColumn[]
  canSetStatus: boolean
}

export type IssueAttachments = Pick<IssueDetails, 'links' | 'activity'>

export interface IssueForSessionResult {
  task: Issue
  attempts: IssueSessionLink[]
}

export interface PrepareSessionIssueRequest {
  issueId: string
  includeSnapshot?: boolean
}

export interface PrepareSessionIssueResult {
  task: Issue | null
  snapshot: IssueSnapshot | null
}

interface LinkedItemSnapshotBase {
  key: string
  scope: string
  title: string
  content: string
  updatedAt?: string
}

export type IssueLinkedItemSnapshot =
  | (LinkedItemSnapshotBase & {
    kind: 'work'
    workType: WorkType
    contentVersion: number
  })
  | (LinkedItemSnapshotBase & { kind: 'plan' })

export interface IssueSnapshot {
  details: IssueDetails
  sessions: IssueSessionLink[]
  linked?: IssueLinkedItemSnapshot[]
}

export type IssueSummary = Omit<Issue, 'body' | 'epic'>

export interface IssueList {
  sources?: IssueSourceState[]
  tasks: IssueSummary[]
  sessionsByTask: Record<string, IssueSessionLink[]>
  prLinkListsByTask?: Record<string, IssueSidebarPrLink[]>
  revision?: string
  changedTaskIds?: string[]
}

export interface IssueCommentSearchQuery {
  query: string
  projectKey?: string
}

export interface IssueCommentHit {
  issueId: string
  commentId: string
  snippet: string
  createdAt: number
}

export interface IssueListRequest {
  sources?: IssueSource[]
  refresh?: 'stale' | 'force'
  loadMore?: string
  issueIds?: string[]
  since?: string
}

export const MAX_SIDEBAR_ISSUE_IDS = 200

export type IssueSourceHealth = 'ok' | 'not_connected' | 'reconnect' | 'no_access' | 'error'

export interface IssueSourceState {
  sourceKey: string
  source: IssueSource
  label: string
  columns: IssueColumn[]
  health: IssueSourceHealth
  message?: string
  fetchedAt?: number
  truncated?: boolean
  nextCursor?: string | null
  refreshing?: boolean
}

export interface IssueSourceOptions {
  linear?: { connected: boolean; account?: string; workspaceId?: string; teams: Array<{ id: string; key: string; name: string }>; error?: string }
  github: {
    connected: boolean
    login?: string
    hasProjectScope?: boolean
    repositories: Array<{ owner: string; repo: string }>
    projectRepositories?: Array<{
      owner: string
      repo: string
      isFork?: boolean
    }>
    projects: Array<{ owner: string; number: number; title: string }>
  }
  jira: {
    connected: boolean
    cloudId?: string
    siteUrl?: string
    projects: Array<{ projectKey: string; name: string }>
    boards: Array<{ boardId: number; name: string; projectKey?: string }>
    boardsError?: string
  }
}

export const ISSUES_AUTH_ERROR_PREFIX = '[tasks-auth] '

export interface SessionExecutionHost {
  serverId: string
  provider?: string
  projectRoot?: string | null
}

export interface IssueSessionLink {
  issueId?: string
  sessionId: string
  sessionTitle: string | null
  agentSessionId?: string
  provider: AgentId | null
  model: string | null
  startedAt: number | null
  lastActivityAt: number | null
  executionServerId?: string | null
  role?: IssueSessionRole
  branch?: string
  checkoutPath?: string
  projectRoot?: string
  isolatedCheckout?: boolean
  linkedAt: number
  startedBy?: Attribution
}

export interface SessionIssueLink {
  issueId: string
  providerId: IssueProviderId
  reference?: string
  title: string
  url: string | null
  state: IssueState | null
  category: IssueStatusCategory | null
  role: IssueSessionRole
  source: 'manual' | 'agent' | 'system'
  linkedAt: number
}
