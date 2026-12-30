import type { TaskInvolvement, TaskProviderMetadata } from '@solus/contracts/task-data'
import type { z } from 'zod'
import type { IssueRef, IssueSource, IssueStatusCategory } from '@solus/contracts/task-sources'
import type {
  IssueAssigneeCandidate,
  IssueColumn,
  IssueCommentAudience,
  IssueEpic,
  IssueField,
  IssueKind,
  IssuePriority,
  IssueSourceHealth,
  IssueState,
  IssueStatusOptions,
  IssueUpdatePatch,
} from '@solus/contracts/task-types'
import type { AtlassianRequest } from '../../../atlassian/api'
import type { GitHubClient } from '../../../providers/github/octokit'
import type { AssetReference } from '../task-assets'




export interface GitHubBoardItem {
  projectId: string
  itemId: string
  priority?: { fieldId: string; options: Array<{ id: string; name: string }> }
  dueFieldId?: string
}

export interface JiraTransition {
  id: string
  to: { id: string; name: string; statusCategory: { key: string } }
}

export type TaskHome =
  | {
    provider: 'github'; kind: 'issue'; owner: string; repo: string; number: number
    boardItems?: GitHubBoardItem[]; canSetStatus?: boolean
  }
  | { provider: 'github'; kind: 'draft'; projectId: string; itemId: string }
  | { provider: 'jira'; cloudId: string; key: string; transitions?: JiraTransition[]; commentAudiences?: boolean }
  | { provider: 'linear'; workspaceId: string; issueId: string; teamId: string }

export interface ProviderTask {
  ref: IssueRef
  kind: IssueKind
  reference?: string
  url: string | null
  title: string
  body: string
  state: IssueState
  stateId?: string
  assignees?: IssueAssigneeCandidate[]
  assignee?: string
  assigneeAvatarUrl?: string
  author?: IssueAssigneeCandidate
  commentCount?: number
  labels: string[]
  priority?: IssuePriority
  dueDate?: string
  epic?: IssueEpic
  writableFields: IssueField[]
  home: TaskHome
  createdAt?: number
  updatedAt: number
}

export interface ProviderComment {
  audience?: IssueCommentAudience
  id: string
  author: string | null
  body: string
  createdAt: number
}

export interface ProviderTaskDetails {
  task: ProviderTask
  comments: ProviderComment[]
  commentsTruncated: boolean
  providerMetadata?: TaskProviderMetadata
  statusOptions?: IssueStatusOptions
}

export interface SourceItem {
  task: ProviderTask
  columnId: string | null
  itemId: string | null
}

export type SourceWriteState =
  | { kind: 'github-project'; projectId: string; statusFieldId: string | null }
  | {
    kind: 'jira-board'
    projectKey: string | null
    columns: Array<{ columnId: string; statusIds: string[] }>
  }

export interface SourceRead {
  label: string
  columns: IssueColumn[]
  writeState: SourceWriteState | null
  items: SourceItem[]
  truncated: boolean
  nextCursor?: string | null
}

export type SourceReadHeld = Pick<SourceRead, 'label' | 'columns' | 'writeState'>

export const MAX_SOURCE_TASKS = 200

export interface TaskDraft {
  title: string
  body?: string
  columnId?: string
  assignees?: string[]
  assignee?: string | null
  dueDate?: string | null
  priority?: IssuePriority | null
  labels?: string[]
}

export interface SourceMove {
  source: IssueSource
  writeState: SourceWriteState | null
  home: TaskHome
  itemId: string | null
  columnId: string
  current: ProviderTask
}

export interface TaskSourceAdapter {
  readonly kind: IssueSource['kind']
  read(source: IssueSource, cursor?: string, held?: SourceReadHeld): Promise<SourceRead>
  search(source: IssueSource, query: string, involvement?: TaskInvolvement): Promise<ProviderTask[]>
  create(input: { source: IssueSource; writeState: SourceWriteState | null; draft: TaskDraft }): Promise<SourceItem>
  move(input: SourceMove): Promise<ProviderTask | null>
  assignees(source: IssueSource, query?: string): Promise<IssueAssigneeCandidate[]>
}

export interface TaskProviderAdapter {
  readonly id: IssueRef['provider']
  fetch(ref: IssueRef, options?: { providerMetadata?: boolean }): Promise<ProviderTaskDetails>

  update(home: TaskHome, patch: IssueUpdatePatch, current: ProviderTask): Promise<ProviderTask>
  setState(home: TaskHome, category: IssueStatusCategory, current: ProviderTask): Promise<ProviderTask>
  setNamedStatus?(home: TaskHome, statusId: string, current: ProviderTask): Promise<ProviderTask>
  comment(home: TaskHome, body: string, audience?: IssueCommentAudience): Promise<ProviderComment>
  assignees(home: TaskHome, query?: string): Promise<IssueAssigneeCandidate[]>
  publishAssets(home: TaskHome, body: string): Promise<string>
  unpublishableAssets(home: TaskHome, body: string): AssetReference[]
  remove(home: TaskHome): Promise<void>
}

export class TaskProviderError extends Error {
  constructor(readonly health: Exclude<IssueSourceHealth, 'ok'>, message: string) {
    super(message)
    this.name = 'TaskProviderError'
  }
}

export type GithubRun = <Result>(
  operation: string,
  run: (client: GitHubClient) => Promise<Result>,
) => Promise<Result>

export class JiraRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'JiraRequestError'
  }
}

export interface JiraTransport {
  request<Schema extends z.ZodType>(
    request: Omit<AtlassianRequest, 'product' | 'failure'>,
    schema: Schema,
  ): Promise<z.infer<Schema>>
  siteUrl(cloudId: string): Promise<string | null>
}
