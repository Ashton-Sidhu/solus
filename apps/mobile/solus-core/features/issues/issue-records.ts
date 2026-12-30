import type { HostApi } from '@solus/client-core/host-api'
import type { LinkedSession } from '@solus/contracts/linked-sessions'
import type { Permission } from '@solus/contracts/permissions'
import type { PrFilterChoice } from '@solus/contracts/providers'
import { providerDataFromMetadata, withTaskProviderMetadata, type TaskProviderData, type TaskProviderMetadata } from '@solus/contracts/task-data'
import type { Issue, IssueAssigneeCandidate, IssueComment, IssueCommentAudience, IssueDetails, IssueUpdatePatch } from '@solus/contracts/task-types'
import type { IpcContext } from '@solus/contracts/types'
import { HostQuery, shownValue, type HostQueryCache, type HostRead } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import { settle } from '../../lib/settle'
import type { HostConnection } from '../hosts/host-connections'
import type { IssueDirectory } from './issue-directory'
import { followIssueEvents } from './lib/issue-events'
import { issueRowKey } from './lib/issue-list'
import { noIssuePicks, type IssuePicks } from './lib/issue-selection'
import { summaryOf, withHeldProviderFacts, withOlderActivity, type IssueTarget, type IssueView } from './lib/issue-view'

export const ISSUE_WRITE_REFUSED = new Error('This device is not allowed to change issues on this host.')
export const ISSUE_HOST_CHANGED = new Error('The connection to this host changed. Try again.')
const ISSUE_HOST_UNREACHABLE = new Error('Connect to this host to change its issues.')

export function isIssueWriteRefused(error: unknown): boolean {
  return error === ISSUE_WRITE_REFUSED
}

export interface IssueRecordsDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  cache: HostQueryCache<IssueTarget>['store']
  resumed?: Pick<Listeners, 'subscribe'>
  may(hostId: string, permission: Permission): boolean
  context(projectPath: string): IpcContext
  directory: Pick<IssueDirectory, 'applyTask'>
  now?: () => number
}

interface Writer {
  readonly connection: HostConnection
  isCurrent(): boolean
}

export class IssuePickLists<T> {
  private readonly picks = new Map<string, IssuePicks<T>>()

  of(key: string): IssuePicks<T> {
    return this.picks.get(key) ?? noIssuePicks()
  }

  set(key: string, picks: IssuePicks<T>): void {
    this.picks.set(key, picks)
  }

  forgetHost(hostId: string): void {
    const prefix = issueRowKey(hostId, '')
    for (const key of Array.from(this.picks.keys())) {
      if (key.startsWith(prefix)) this.picks.delete(key)
    }
  }
}

async function readProvider(connection: HostConnection, taskId: string, cursor: string | undefined, metadata: TaskProviderMetadata | undefined): Promise<TaskProviderData> {
  const answer = await connection.api.issuesGet(taskId, {
    section: 'provider',
    ...(cursor && { cursor }),
    ...(metadata && { timelineOnly: true as const }),
  })
  if ('task' in answer) throw new Error('Update the host to read the activity of an issue.')
  return answer
}

function withoutSendFailure(comment: IssueComment): IssueComment {
  const { unsent: _unsent, sendError: _sendError, ...sending } = comment
  return sending
}

export class IssueRecords {
  readonly changes = new Listeners()
  readonly issue: HostQuery<IssueTarget, IssueView>
  readonly assignees: HostQuery<{ readonly taskId: string; readonly query: string }, IssueAssigneeCandidate[]>
  readonly labels: HostQuery<{ readonly projectPath: string; readonly query: string }, PrFilterChoice[]>
  readonly sessions: HostQuery<{ readonly taskId: string }, LinkedSession[]>
  readonly labelPicks = new IssuePickLists<string>()
  readonly assigneePicks = new IssuePickLists<IssueAssigneeCandidate>()
  private readonly changedOnHost = new Set<string>()
  private readonly lanes = new Map<string, Promise<void>>()
  private readonly olderLoads = new Set<string>()
  private readonly olderErrors = new Map<string, Error>()
  private pendingComments = 0

  constructor(private readonly deps: IssueRecordsDeps) {
    const { connectionFor, connectionChanges, scope, resumed } = deps
    this.issue = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      resumed,
      cache: { store: deps.cache, key: (input) => `issues:record:${JSON.stringify(input)}` },
      follow: (connection, changed) => followIssueEvents(connection, { followsSources: false }, (taskIds) => {
        const isChanged = (input: IssueTarget) => 'taskId' in input && (taskIds === null || taskIds.has(input.taskId))
        for (const { input } of this.issue.shownOf(connection.hostId)) {
          if ('taskId' in input && isChanged(input)) this.changedOnHost.add(issueRowKey(connection.hostId, input.taskId))
        }
        changed(isChanged)
      }),
      read: this.readIssue,
    })
    this.assignees = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      staleTimeMs: 300_000,
      read: (connection, input) => connection.api.issuesListAssigneeCandidates({ issueId: input.taskId, query: input.query }),
    })
    this.labels = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      staleTimeMs: 300_000,
      read: (connection, input) => connection.api.prFilterOptions(deps.context(input.projectPath), 'label', input.query),
    })
    this.sessions = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      resumed,
      follow: (connection, changed) => {
        const stops = [
          connection.events.subscribe('issues.invalidated', ({ issueId }) => changed((input) => issueId === undefined || issueId === input.taskId)),
          connection.events.subscribe('session.viewChanged', () => changed()),
          connection.events.subscribe('share.changed', () => changed()),
          connection.events.subscribe('session.titleChanged', () => changed()),
          connection.events.subscribe('session.stateChanged', () => changed()),
        ]
        return () => { for (const stop of stops) stop() }
      },
      read: (connection, input) => connection.api.linkedSessions({ kind: 'issue', taskId: input.taskId }),
    })
  }

  isLoadingOlder = (key: string): boolean => this.olderLoads.has(key)

  olderErrorOf = (key: string): Error | null => this.olderErrors.get(key) ?? null

  refresh(hostId: string, target: IssueTarget): Promise<void> {
    if ('taskId' in target) this.changedOnHost.delete(issueRowKey(hostId, target.taskId))
    return this.issue.refresh(this.issue.key(hostId, target))
  }

  async loadOlderActivity(hostId: string, taskId: string): Promise<void> {
    const key = this.issue.key(hostId, { taskId })
    const view = shownValue(this.issue.stateOf(key))
    const held = view?.provider
    if (!view || !held?.historyCursor || this.olderLoads.has(key)) return
    if (this.deps.connectionFor(hostId)?.state.readiness !== 'ready') {
      this.olderErrors.set(key, ISSUE_HOST_UNREACHABLE)
      this.changes.notify()
      return
    }
    const writer = this.reader(hostId)
    this.olderLoads.add(key)
    this.olderErrors.delete(key)
    this.changes.notify()
    const page = await settle(() => readProvider(writer.connection, taskId, held.historyCursor ?? undefined, view.details.providerMetadata))
    this.olderLoads.delete(key)
    if (writer.isCurrent()) {
      if (page.ok) this.issue.patch(key, (shown) => shown.provider === held ? { ...shown, provider: withOlderActivity(held, page.value) } : shown)
      else this.olderErrors.set(key, page.error instanceof Error ? page.error : new Error(String(page.error)))
    }
    this.changes.notify()
  }

  async update(hostId: string, taskId: string, patch: IssueUpdatePatch): Promise<Issue> {
    const written = await this.write(this.writer(hostId), taskId, (api) => api.issuesUpdate(taskId, patch))
    this.applyTask(hostId, written.value, written.isCurrent)
    return written.value
  }

  async move(hostId: string, taskId: string, columnId: string): Promise<Issue> {
    const writer = this.writer(hostId)
    const options = shownValue(this.issue.stateOf(this.issue.key(hostId, { taskId })))?.details.statusOptions
    if (!options?.canSetStatus || !options.columns.some((column) => column.id === columnId)) throw new Error('This issue cannot move to that status.')
    const written = await this.write(writer, taskId, (api) => api.issuesMove(taskId, { statusId: columnId }))
    this.applyTask(hostId, written.value, written.isCurrent)
    return written.value
  }

  async comment(hostId: string, taskId: string, body: string, audience?: IssueCommentAudience): Promise<void> {
    const writer = this.writer(hostId)
    const key = this.issue.key(hostId, { taskId })
    const pending: IssueComment = {
      id: `pending:${++this.pendingComments}`,
      issueId: taskId,
      body,
      createdAt: (this.deps.now ?? Date.now)(),
      ...(audience && { audience }),
    }
    this.patchComments(key, (comments) => [...comments, pending])
    try {
      const details = await this.write(writer, taskId, (api) => api.issuesComment(taskId, { draft: { body, ...(audience && { audience }) } }))
      if (details.isCurrent) this.applyDetails(key, details.value)
    } finally {
      this.patchComments(key, (comments) => comments.includes(pending) ? comments.filter((comment) => comment !== pending) : comments)
    }
  }

  async retryComment(hostId: string, taskId: string, commentId: string): Promise<void> {
    const writer = this.writer(hostId)
    const key = this.issue.key(hostId, { taskId })
    const failed = shownValue(this.issue.stateOf(key))?.details.comments.find((comment) => comment.id === commentId)
    const sending = failed && withoutSendFailure(failed)
    if (sending) this.patchComments(key, (comments) => comments.map((comment) => comment === failed ? sending : comment))
    try {
      const details = await this.write(writer, taskId, (api) => api.issuesRetryComment(taskId, commentId))
      if (details.isCurrent) this.applyDetails(key, details.value)
    } catch (error) {
      if (failed) this.patchComments(key, (comments) => comments.map((comment) => comment === sending ? failed : comment))
      throw error
    }
  }

  async discardComment(hostId: string, taskId: string, commentId: string): Promise<void> {
    const writer = this.writer(hostId)
    const key = this.issue.key(hostId, { taskId })
    const discarded = shownValue(this.issue.stateOf(key))?.details.comments.find((comment) => comment.id === commentId)
    if (discarded) this.patchComments(key, (comments) => comments.filter((comment) => comment !== discarded))
    try {
      const details = await this.write(writer, taskId, (api) => api.issuesDeleteComment(taskId, commentId))
      if (details.isCurrent) this.applyDetails(key, details.value)
    } catch (error) {
      if (discarded) this.patchComments(key, (comments) => comments.some((comment) => comment.id === commentId) ? comments : [...comments, discarded])
      throw error
    }
  }

  forgetHost(hostId: string): void {
    this.issue.forgetHost(hostId)
    this.assignees.forgetHost(hostId)
    this.labels.forgetHost(hostId)
    this.sessions.forgetHost(hostId)
    this.labelPicks.forgetHost(hostId)
    this.assigneePicks.forgetHost(hostId)
  }

  forgetScope(): void {
    this.issue.forgetScope()
    this.assignees.forgetScope()
    this.labels.forgetScope()
    this.sessions.forgetScope()
    this.olderErrors.clear()
  }

  private readIssue: HostRead<IssueTarget, IssueView> = async (connection, input, { previous, show }) => {
    if ('url' in input) {
      const external = await connection.api.issuesResolve(input.url, { detailsOnly: true })
      return { details: external.details, provider: external.inspection ?? null, providerError: null, isReadOnly: true }
    }
    if (this.changedOnHost.delete(issueRowKey(connection.hostId, input.taskId)) && previous) {
      const fresh = await connection.api.issuesGet(input.taskId, { section: 'details', cached: true })
      return { ...previous, details: withHeldProviderFacts(fresh, previous.details) }
    }
    const details = await connection.api.issuesGet(input.taskId)
    const metadata = details.providerMetadata
    if (metadata?.events) return { details, provider: providerDataFromMetadata(metadata), providerError: null, isReadOnly: false }
    show({ details, provider: previous?.provider ?? null, providerError: null, isReadOnly: false })
    const provider = await settle(() => readProvider(connection, input.taskId, undefined, metadata))
    if (provider.ok) {
      return { details, provider: metadata ? withTaskProviderMetadata(provider.value, metadata) : provider.value, providerError: null, isReadOnly: false }
    }
    const message = provider.error instanceof Error ? provider.error.message : String(provider.error)
    return { details, provider: previous?.provider ?? null, providerError: message, isReadOnly: false }
  }

  private reader(hostId: string): Writer {
    const connection = this.deps.connectionFor(hostId)
    if (!connection || connection.state.readiness !== 'ready') throw ISSUE_HOST_UNREACHABLE
    const generation = connection.state.sessionGeneration
    const scope = this.deps.scope()
    return {
      connection,
      isCurrent: () => this.deps.connectionFor(hostId) === connection
        && connection.state.readiness === 'ready'
        && connection.state.sessionGeneration === generation
        && this.deps.scope() === scope,
    }
  }

  private writer(hostId: string): Writer {
    if (!this.deps.may(hostId, 'host.use')) throw ISSUE_WRITE_REFUSED
    return this.reader(hostId)
  }

  private write<T>(writer: Writer, taskId: string, run: (api: HostApi) => Promise<T>): Promise<{ value: T; isCurrent: boolean }> {
    const laneKey = issueRowKey(writer.connection.hostId, taskId)
    const written = (this.lanes.get(laneKey) ?? Promise.resolve()).then(async () => {
      if (!writer.isCurrent()) throw ISSUE_HOST_CHANGED
      const value = await run(writer.connection.api)
      return { value, isCurrent: writer.isCurrent() }
    })
    const lane = written.then(() => {}, () => {})
    this.lanes.set(laneKey, lane)
    void lane.then(() => {
      if (this.lanes.get(laneKey) === lane) this.lanes.delete(laneKey)
    })
    return written
  }

  private applyTask(hostId: string, task: Issue, isCurrent: boolean): void {
    if (!isCurrent) return
    this.issue.patch(this.issue.key(hostId, { taskId: task.id }), (view) => ({ ...view, details: { ...view.details, task } }))
    this.deps.directory.applyTask(hostId, summaryOf(task))
  }

  private applyDetails(key: string, details: IssueDetails): void {
    this.issue.patch(key, (view) => ({ ...view, details: withHeldProviderFacts(details, view.details) }))
  }

  private patchComments(key: string, update: (comments: IssueComment[]) => IssueComment[]): void {
    this.issue.patch(key, (view) => {
      const comments = update(view.details.comments)
      return comments === view.details.comments ? view : { ...view, details: { ...view.details, comments } }
    })
  }
}
