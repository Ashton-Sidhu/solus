import type { TaskInvolvement } from '@solus/contracts/task-data'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import type { IssueAssigneeCandidate, IssueList, IssueSummary } from '@solus/contracts/task-types'
import { HostQuery, shownValue, type HostQueryCache } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { followIssueEvents } from './lib/issue-events'
import { nextSourceToContinue, NO_ISSUE_FILTERS, retainIssueList, retainTasks, type IssueListFilters } from './lib/issue-list'

export interface IssueListInput {
  readonly sources: readonly IssueSource[]
}

export interface IssueSearchInput extends IssueListInput {
  readonly query: string
  readonly involvement: TaskInvolvement
}

export interface IssueAssigneeSearchInput {
  readonly source: IssueSource
  readonly query: string
}

export interface IssueDirectoryDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  cache: HostQueryCache<IssueListInput>['store']
  resumed?: Pick<Listeners, 'subscribe'>
}

function readList(connection: HostConnection, input: IssueListInput, refresh: 'stale' | 'force'): Promise<IssueList> {
  return connection.api.issuesList(input.sources.length > 0 ? { sources: [...input.sources], refresh } : undefined)
}

export class IssueDirectory {
  readonly changes = new Listeners()
  readonly list: HostQuery<IssueListInput, IssueList>
  readonly search: HostQuery<IssueSearchInput, IssueSummary[]>
  readonly assigneeSearch: HostQuery<IssueAssigneeSearchInput, IssueAssigneeCandidate[]>
  private filterValues = NO_ISSUE_FILTERS
  private readonly continuing = new Set<string>()
  private readonly continueErrors = new Map<string, Error>()

  constructor(deps: IssueDirectoryDeps) {
    const { connectionFor, connectionChanges, scope, resumed } = deps
    const follow = (connection: HostConnection, changed: () => void) =>
      followIssueEvents(connection, { followsSources: true }, () => changed())
    this.list = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      resumed,
      follow,
      retain: retainIssueList,
      cache: { store: deps.cache, key: (input) => `issues:list:${JSON.stringify(input.sources.map(issueSourceKey))}` },
      read: (connection, input) => readList(connection, input, 'stale'),
    })
    this.search = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      resumed,
      follow,
      retain: retainTasks,
      read: (connection, input) => connection.api.issuesSearch([...input.sources], input.query, input.involvement),
    })
    this.assigneeSearch = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      staleTimeMs: 300_000,
      read: (connection, input) => connection.api.issuesListAssigneeCandidates(input),
    })
  }

  filters = (): IssueListFilters => this.filterValues

  setFilters(filters: IssueListFilters): void {
    this.filterValues = filters
    this.changes.notify()
  }

  isContinuing = (hostId: string): boolean => this.continuing.has(hostId)

  continueErrorOf = (hostId: string): Error | null => this.continueErrors.get(hostId) ?? null

  refresh(hostId: string, input: IssueListInput): Promise<void> {
    return this.list.readWith(this.list.key(hostId, input), (connection, asked) => readList(connection, asked, 'force'))
  }

  async loadMore(hostId: string, input: IssueListInput): Promise<void> {
    const key = this.list.key(hostId, input)
    const source = nextSourceToContinue(shownValue(this.list.stateOf(key)))
    if (!source || this.continuing.has(hostId)) return
    this.continuing.add(hostId)
    this.continueErrors.delete(hostId)
    this.changes.notify()
    let failure: Error | null = null
    await this.list.readWith(key, async (connection, asked, { previous }) => {
      try {
        return await connection.api.issuesList({ sources: [...asked.sources], loadMore: source.sourceKey })
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error))
        if (previous === null) throw failure
        return previous
      }
    })
    this.continuing.delete(hostId)
    if (failure) this.continueErrors.set(hostId, failure)
    this.changes.notify()
  }

  listed(hostId: string, taskId: string): IssueSummary | null {
    for (const { value } of this.list.shownOf(hostId)) {
      const task = value.tasks.find((candidate) => candidate.id === taskId)
      if (task) return task
    }
    for (const { value } of this.search.shownOf(hostId)) {
      const task = value.find((candidate) => candidate.id === taskId)
      if (task) return task
    }
    return null
  }

  applyTask(hostId: string, task: IssueSummary): void {
    const replace = (tasks: IssueSummary[]) => {
      const index = tasks.findIndex((candidate) => candidate.id === task.id)
      return index === -1 ? tasks : tasks.with(index, task)
    }
    this.list.patchHost(hostId, (value) => {
      const tasks = replace(value.tasks)
      return tasks === value.tasks ? value : { ...value, tasks }
    })
    this.search.patchHost(hostId, replace)
  }

  forgetHost(hostId: string): void {
    this.list.forgetHost(hostId)
    this.search.forgetHost(hostId)
    this.assigneeSearch.forgetHost(hostId)
    this.continueErrors.delete(hostId)
  }

  forgetScope(): void {
    this.list.forgetScope()
    this.search.forgetScope()
    this.assigneeSearch.forgetScope()
    this.continueErrors.clear()
  }
}
