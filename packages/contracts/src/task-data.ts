import type { IssueAssigneeCandidate, IssueComment, IssueDetails } from './task-types'

export type TaskReactionContent =
  'THUMBS_UP' | 'THUMBS_DOWN' | 'LAUGH' | 'HOORAY' | 'CONFUSED' | 'HEART' | 'ROCKET' | 'EYES'
export interface TaskReaction {
  targetId: string
  content: TaskReactionContent
  count: number
  viewerHasReacted: boolean
}
export interface TaskProviderEvent {
  id: string
  at: number
  actor: string | null
  text: string
  link?: { url: string; label: string }
}
export interface TaskProviderPullRequest {
  url: string
  number: number
  title: string
  state: 'open' | 'closed' | 'merged' | 'unknown'
  closesIssue: boolean
}
export interface TaskProviderData {
  author: string | null
  assignees: IssueAssigneeCandidate[]
  commentsTruncated?: boolean
  reactions: TaskReaction[]
  events: TaskProviderEvent[]
  comments?: IssueComment[]
  historyCursor: string | null
  pullRequests: TaskProviderPullRequest[]
  capabilities: {
    history: boolean
    reactions: boolean
    multipleAssignees: boolean
    templates: boolean
  }
  unavailableReason?: string
}
export type TaskProviderMetadata = Pick<
  TaskProviderData, 'author' | 'assignees' | 'commentsTruncated' | 'reactions' | 'pullRequests' | 'capabilities' | 'unavailableReason'
> & Partial<Pick<TaskProviderData, 'events' | 'comments' | 'historyCursor'>>

export const GITHUB_PROVIDER_CAPABILITIES: TaskProviderData['capabilities'] = {
  history: true, reactions: true, multipleAssignees: true, templates: true
}

export function providerDataFromMetadata(metadata: TaskProviderMetadata): TaskProviderData {
  return {
    ...metadata,
    events: metadata.events ?? [],
    historyCursor: metadata.historyCursor ?? null
  }
}

export function withTaskProviderMetadata(
  timeline: TaskProviderData, metadata: TaskProviderMetadata
): TaskProviderData {
  const pullRequests = new Map([...timeline.pullRequests, ...metadata.pullRequests].map((pr) => [pr.url, pr]))
  return { ...timeline, ...metadata, pullRequests: [...pullRequests.values()] }
}
export interface TaskTemplate {
  id: string
  name: string
  description: string
  title: string
  body: string
  labels?: string[]
  assignees?: string[]
  url?: string
}
export interface TaskExternalIssue {
  details: IssueDetails
  inspection?: TaskProviderData
  readOnly: boolean
}
export type TaskInvolvement = 'all' | 'authored' | 'assigned' | 'mentioned'
