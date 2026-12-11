import type { IssueAssigneeCandidate, IssueList, IssueSourceState, IssueSummary } from '@solus/contracts/task-types'
import { assigneeKey } from './issue-selection'

export type IssueStateFilter = 'open' | 'closed' | 'all'
export type IssueSort = 'updated' | 'created'

export interface IssueAssigneeFilter {
  readonly login: string
  readonly name: string | null
}

export interface IssueListFilters {
  readonly labels: readonly string[]
  readonly assignee: IssueAssigneeFilter | null
}

export const NO_ISSUE_FILTERS: IssueListFilters = { labels: [], assignee: null }

export interface IssueListControls {
  readonly state: IssueStateFilter
  readonly planningStatus: string | null
  readonly sort: IssueSort
  readonly labels: readonly string[]
  readonly assignee: string | null
  readonly query: string
}

export interface HostIssues {
  readonly hostId: string
  readonly tasks: readonly IssueSummary[]
}

export interface IssueRow {
  readonly key: string
  readonly hostId: string
  readonly task: IssueSummary
}

export interface IssueSourceNotice {
  readonly key: string
  readonly label: string
  readonly health: IssueSourceState['health']
  readonly message: string | null
}

const MAX_ISSUE_QUERY_LENGTH = 200
const NO_ASSIGNEES: readonly IssueAssigneeCandidate[] = []
const assigneesByTask = new WeakMap<object, readonly IssueAssigneeCandidate[]>()
const rowsByTask = new WeakMap<IssueSummary, IssueRow>()

export function issueSearchQuery(typed: string): string {
  const trimmed = typed.trim()
  const before = trimmed.charCodeAt(MAX_ISSUE_QUERY_LENGTH - 1)
  const after = trimmed.charCodeAt(MAX_ISSUE_QUERY_LENGTH)
  const splitsPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
  return trimmed.slice(0, splitsPair ? MAX_ISSUE_QUERY_LENGTH - 1 : MAX_ISSUE_QUERY_LENGTH).trim()
}

export function issueRowKey(hostId: string, taskId: string): string {
  return `${hostId}\u0000${taskId}`
}

export function taskAssignees(task: Pick<IssueSummary, 'assignees' | 'assignee' | 'assigneeAvatarUrl'>): readonly IssueAssigneeCandidate[] {
  if (task.assignees) return task.assignees
  if (!task.assignee) return NO_ASSIGNEES
  const held = assigneesByTask.get(task)
  if (held) return held
  const assignees = [{ login: task.assignee, ...(task.assigneeAvatarUrl && { avatarUrl: task.assigneeAvatarUrl }) }]
  assigneesByTask.set(task, assignees)
  return assignees
}

export function planningStatusOf(task: IssueSummary): string | null {
  return task.providerId === 'github' && task.state.id ? task.state.name : null
}

export function assigneeFilterOf(person: IssueAssigneeCandidate): IssueAssigneeFilter {
  return { login: assigneeKey(person), name: person.accountId === undefined ? null : person.login }
}

export function assigneeOfFilter(filter: IssueAssigneeFilter): IssueAssigneeCandidate {
  return filter.name === null ? { login: filter.login } : { accountId: filter.login, login: filter.name }
}

function rowOf(hostId: string, task: IssueSummary): IssueRow {
  const held = rowsByTask.get(task)
  if (held?.hostId === hostId) return held
  const row = { key: issueRowKey(hostId, task.id), hostId, task }
  rowsByTask.set(task, row)
  return row
}

function isListed(task: IssueSummary, controls: IssueListControls, needle: string): boolean {
  if (!task.url) return false
  if (controls.state !== 'all' && (task.category === 'done') !== (controls.state === 'closed')) return false
  if (controls.assignee !== null && !taskAssignees(task).some((person) => assigneeKey(person) === controls.assignee)) return false
  if (!controls.labels.every((label) => task.labels.includes(label))) return false
  return needle.length === 0 || task.title.toLowerCase().includes(needle) || task.reference?.toLowerCase().includes(needle) === true
}

export function listedIssues(
  hosts: readonly HostIssues[],
  controls: IssueListControls,
): { readonly rows: readonly IssueRow[]; readonly planningStatuses: readonly string[] } {
  const needle = controls.query.trim().toLowerCase()
  const listedUrls = new Set<string>()
  const statuses = new Set<string>()
  const rows: IssueRow[] = []
  for (const { hostId, tasks } of hosts) {
    for (const task of tasks) {
      if (!isListed(task, controls, needle) || listedUrls.has(task.url!)) continue
      listedUrls.add(task.url!)
      const status = planningStatusOf(task)
      if (status !== null) statuses.add(status)
      if (controls.planningStatus === null || status === controls.planningStatus) rows.push(rowOf(hostId, task))
    }
  }
  const time = controls.sort === 'created'
    ? (task: IssueSummary) => task.createdAt ?? task.updatedAt
    : (task: IssueSummary) => task.updatedAt
  rows.sort((left, right) => time(right.task) - time(left.task))
  return { rows, planningStatuses: [...statuses].sort((left, right) => left.localeCompare(right)) }
}

export function issueFilterCandidates(hosts: readonly HostIssues[]): {
  readonly labels: readonly string[]
  readonly assignees: readonly IssueAssigneeCandidate[]
} {
  const labels = new Set<string>()
  const assignees = new Map<string, IssueAssigneeCandidate>()
  for (const { tasks } of hosts) {
    for (const task of tasks) {
      if (!task.url) continue
      for (const label of task.labels) labels.add(label)
      for (const person of taskAssignees(task)) {
        const key = assigneeKey(person)
        if (!assignees.has(key)) assignees.set(key, person)
      }
    }
  }
  return {
    labels: [...labels].sort((left, right) => left.localeCompare(right)),
    assignees: [...assignees.values()].sort((left, right) => left.login.localeCompare(right.login)),
  }
}

export function unofferedIssueFilters(
  filters: IssueListFilters,
  offered: { readonly labels: readonly string[]; readonly assignees: readonly IssueAssigneeCandidate[] },
): IssueListFilters {
  const login = filters.assignee?.login
  return {
    labels: filters.labels.filter((name) => !offered.labels.includes(name)),
    assignee: offered.assignees.some((person) => assigneeKey(person) === login) ? null : filters.assignee,
  }
}

export function issueSourceNotices(sources: readonly IssueSourceState[] | undefined): readonly IssueSourceNotice[] {
  return (sources ?? []).flatMap((source) => source.health === 'ok'
    ? []
    : [{ key: source.sourceKey, label: source.label, health: source.health, message: source.message ?? null }])
}

export function nextSourceToContinue(list: IssueList | null): IssueSourceState | null {
  return list?.sources?.find((source) => typeof source.nextCursor === 'string' && source.nextCursor.length > 0) ?? null
}

export function retainTasks(next: IssueSummary[], shown: IssueSummary[]): IssueSummary[] {
  const held = new Map(shown.map((task) => [task.id, task]))
  let isSame = next.length === shown.length
  const tasks = next.map((task, index) => {
    const before = held.get(task.id)
    const kept = before && before.updatedAt === task.updatedAt && JSON.stringify(before) === JSON.stringify(task) ? before : task
    if (kept !== shown[index]) isSame = false
    return kept
  })
  return isSame ? shown : tasks
}

export function retainIssueList(next: IssueList, shown: IssueList): IssueList {
  const tasks = retainTasks(next.tasks, shown.tasks)
  const { tasks: _next, ...nextFacts } = next
  const { tasks: _shown, ...shownFacts } = shown
  if (tasks === shown.tasks && JSON.stringify(nextFacts) === JSON.stringify(shownFacts)) return shown
  return { ...next, tasks }
}
