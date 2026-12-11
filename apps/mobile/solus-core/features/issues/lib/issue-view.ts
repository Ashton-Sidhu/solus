import { mergeTaskComments } from '@solus/client-core/task-data'
import type { TaskProviderData, TaskProviderEvent, TaskProviderPullRequest } from '@solus/contracts/task-data'
import type { IssueColumn, IssueComment, IssueDetails, IssueSummary } from '@solus/contracts/task-types'
import { attributionLabel } from '@solus/contracts/user'

export type IssueTarget = { readonly taskId: string } | { readonly url: string }

export interface IssueView {
  readonly details: IssueDetails
  readonly provider: TaskProviderData | null
  readonly providerError: string | null
  readonly isReadOnly: boolean
}

export type IssueTimelineItem =
  | { readonly kind: 'comment'; readonly key: string; readonly at: number; readonly comment: IssueComment }
  | { readonly kind: 'event'; readonly key: string; readonly at: number; readonly event: TaskProviderEvent }

export interface IssueTimeline {
  readonly items: readonly IssueTimelineItem[]
  readonly commentCount: number
}

export interface IssueAccess {
  readonly isWritable: boolean
  readonly canComment: boolean
  readonly comment: boolean
  readonly title: boolean
  readonly body: boolean
  readonly labels: boolean
  readonly assignees: boolean
  readonly columns: readonly IssueColumn[]
}

const NO_COLUMNS: readonly IssueColumn[] = []
const NO_PULL_REQUESTS: readonly TaskProviderPullRequest[] = []
const timelines = new WeakMap<IssueView, IssueTimeline>()
const accesses = new WeakMap<IssueView, { mayWrite: boolean; access: IssueAccess }>()

export function withHeldProviderFacts(fresh: IssueDetails, held: IssueDetails | null): IssueDetails {
  if (!held) return fresh
  return {
    ...fresh,
    ...(fresh.statusOptions === undefined && held.statusOptions && { statusOptions: held.statusOptions }),
    ...(fresh.providerMetadata === undefined && held.providerMetadata && { providerMetadata: held.providerMetadata }),
    ...(fresh.commentAudiences === undefined && held.commentAudiences !== undefined && { commentAudiences: held.commentAudiences }),
  }
}

export function withOlderActivity(held: TaskProviderData, page: TaskProviderData): TaskProviderData {
  const events = new Map([...page.events, ...held.events].map((event) => [event.id, event]))
  const pullRequests = new Map([...page.pullRequests, ...held.pullRequests].map((pullRequest) => [pullRequest.url, pullRequest]))
  const comments = held.comments || page.comments ? mergeTaskComments(held.comments ?? [], page.comments ?? []) : undefined
  return {
    ...held,
    events: [...events.values()].sort((left, right) => left.at - right.at),
    ...(comments && { comments }),
    historyCursor: page.historyCursor,
    pullRequests: [...pullRequests.values()],
  }
}

export function commentKey(comment: IssueComment): string {
  return comment.providerCommentId ?? comment.id
}

export function commentAuthor(comment: IssueComment): string | null {
  return comment.externalAuthor ?? (comment.author ? attributionLabel(comment.author) : null)
}

export function issueTimeline(view: IssueView): IssueTimeline {
  const held = timelines.get(view)
  if (held) return held
  const timelineComments = view.provider?.comments
  const comments = timelineComments?.length ? mergeTaskComments(view.details.comments, timelineComments) : view.details.comments
  const items: IssueTimelineItem[] = comments.map((comment) => ({
    kind: 'comment',
    key: `c:${commentKey(comment)}`,
    at: comment.createdAt,
    comment,
  }))
  for (const event of view.provider?.events ?? view.details.providerMetadata?.events ?? []) {
    items.push({ kind: 'event', key: `e:${event.id}`, at: event.at, event })
  }
  items.sort((left, right) => left.at - right.at)
  const timeline = { items, commentCount: comments.length }
  timelines.set(view, timeline)
  return timeline
}

export function issuePullRequests(view: IssueView): readonly TaskProviderPullRequest[] {
  return view.provider?.pullRequests ?? view.details.providerMetadata?.pullRequests ?? NO_PULL_REQUESTS
}

export function issueAccess(view: IssueView, mayWrite: boolean): IssueAccess {
  const held = accesses.get(view)
  if (held?.mayWrite === mayWrite) return held.access
  const { task, statusOptions, commentAudiences } = view.details
  const writable = view.isReadOnly ? [] : task.writableFields
  const canSetStatus = !view.isReadOnly && statusOptions?.canSetStatus === true
  const canComment = !view.isReadOnly && task.providerId === 'jira' && commentAudiences !== undefined
  const isWritable = canComment || writable.length > 0 || canSetStatus
  const may = mayWrite && isWritable
  const access: IssueAccess = {
    isWritable,
    canComment,
    comment: may && canComment,
    title: may && writable.includes('title'),
    body: may && writable.includes('body'),
    labels: may && writable.includes('labels'),
    assignees: may && writable.includes('assignee'),
    columns: may && canSetStatus
      ? statusOptions?.columns.filter((column) => task.state.id === undefined ? column.name !== task.state.name : column.id !== task.state.id) ?? NO_COLUMNS
      : NO_COLUMNS,
  }
  accesses.set(view, { mayWrite, access })
  return access
}

export function summaryOf(task: IssueDetails['task']): IssueSummary {
  const { body: _body, epic: _epic, ...summary } = task
  return summary
}

export function repositoryOfIssue(task: Pick<IssueSummary, 'providerId' | 'url'>): { readonly key: string; readonly name: string } | null {
  if (task.providerId !== 'github' || !task.url || !URL.canParse(task.url)) return null
  const url = new URL(task.url)
  const name = url.pathname.match(/^\/([^/]+\/[^/]+)\/issues\//)?.[1]
  return name ? { key: `${url.host}/${name}`.toLowerCase(), name } : null
}

export function relatedIssueLabels(lists: readonly (readonly IssueSummary[])[], task: Pick<IssueSummary, 'providerId' | 'url' | 'placements' | 'labels'>): readonly string[] {
  const repositoryKey = repositoryOfIssue(task)?.key
  const sourceKeys = new Set(task.placements.map((placement) => placement.sourceKey))
  const labels = new Set(task.labels)
  for (const tasks of lists) {
    for (const other of tasks) {
      if (other.providerId !== task.providerId) continue
      const isRelated = repositoryKey === undefined
        ? other.placements.some((placement) => sourceKeys.has(placement.sourceKey))
        : repositoryOfIssue(other)?.key === repositoryKey
      if (isRelated) for (const label of other.labels) labels.add(label)
    }
  }
  return [...labels].sort((left, right) => left.localeCompare(right))
}
