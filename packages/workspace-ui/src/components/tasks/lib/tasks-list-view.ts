import type { Issue } from '@solus/contracts/task-types'
import type { IssueStatusCategory } from '@solus/contracts/task-sources'
import {
  absoluteTime,
  compactRelativeTime,
  personFrom,
  type ListChipSpec,
  type ListGroupSpec,
  type ListPerson,
  type ListRowPlace,
  type ListRowSource,
  type ListRowSpec,
} from '../../ui/list-page/list-page'
import { PROVIDER_NAMES, taskRef, type BoardColumn } from './tasks-api'

export function openColumnIds(columns: readonly Pick<BoardColumn<Issue>, 'id' | 'category'>[]): string[] {
  return columns.filter((column) => column.category !== 'done').map((column) => column.id)
}

export function isOpenColumnFilter(
  columns: readonly Pick<BoardColumn<Issue>, 'id' | 'category'>[],
  selected: readonly string[],
): boolean {
  const open = openColumnIds(columns)
  return selected.length === open.length && open.every((id) => selected.includes(id))
}

function sourceFor(task: Issue): ListRowSource {
  const provider = PROVIDER_NAMES[task.providerId]
  return {
    id: task.providerId,
    title: task.reference ? `${provider} · ${task.reference}` : `${provider} · draft item`,
  }
}


export type TaskHomeLabel = (taskId: string) => string | null

export type TaskPlaceFor = (taskId: string) => ListRowPlace | undefined

function chipsFor(task: Issue, now: number, homeFor?: TaskHomeLabel): ListChipSpec[] {
  const chips: ListChipSpec[] = []
  const home = homeFor?.(task.id)
  if (home) chips.push({ label: home })
  const label = task.labels[0]
  if (label) chips.push({ label, labelColor: 'var(--solus-accent)' })
  const urgency = urgencyChip(task, now)
  if (urgency) chips.push(urgency)
  return chips
}

function urgencyChip(task: Issue, now: number): ListChipSpec | null {
  const overdue =
    task.dueDate && task.category !== 'done'
      ? Date.parse(`${task.dueDate}T23:59:59`) < now
      : false
  if (overdue) return { label: 'overdue', tint: 'failure' }
  if (task.priority === 'urgent') return { label: 'urgent', tint: 'failure' }
  if (task.priority === 'high') return { label: 'high', tint: 'warning' }
  return null
}

function assigneesOf(task: Issue): ListPerson[] {
  if (task.assignees && task.assignees.length > 0) {
    return task.assignees.map((assignee) => personFrom(assignee.login, undefined, assignee.avatarUrl))
  }
  return task.assignee ? [personFrom(task.assignee, undefined, task.assigneeAvatarUrl)] : []
}

function metaFor(task: Issue, activeSessions: number): string {
  if (activeSessions > 0) return `agent · ${activeSessions} session${activeSessions === 1 ? '' : 's'}`
  if (task.category === 'done') return task.pr ? `closed · #${task.pr.number}` : 'closed'
  if (task.pr) return `PR #${task.pr.number}`
  return ''
}

export const TASK_LIST_ROW_HEIGHT = 62
export const TASK_LIST_SPLIT_ROW_HEIGHT = 76

const ROW_LABELS_SHOWN = 3

export interface TaskRowSpec extends ListRowSpec {
  category: IssueStatusCategory
  labels: string[]
  moreLabels: number
}

export function taskRow(task: Issue, activeSessions: number, now: number, placeFor?: TaskPlaceFor): TaskRowSpec {
  const urgency = urgencyChip(task, now)
  return {
    key: task.id,
    ident: taskRef(task),
    source: sourceFor(task),
    title: task.title,
    category: task.category,
    chips: urgency ? [urgency] : [],
    labels: task.labels.slice(0, ROW_LABELS_SHOWN),
    moreLabels: Math.max(0, task.labels.length - ROW_LABELS_SHOWN),
    place: placeFor?.(task.id),
    meta: metaFor(task, activeSessions),
    people: assigneesOf(task),
    time: compactRelativeTime(task.updatedAt, now),
    timeTitle: absoluteTime(task.updatedAt),
  }
}

export interface BoardCardSpec {
  key: string
  ident: string
  source: ListRowSource
  category: IssueStatusCategory
  title: string
  dimmed: boolean
  status: string
  live: boolean
  chips: ListChipSpec[]
  people: ListPerson[]
  time: string
  timeTitle?: string
}

export function taskBoardCard(task: Issue, activeSessions: number, now: number, homeFor?: TaskHomeLabel): BoardCardSpec {
  return {
    key: task.id,
    ident: taskRef(task),
    source: sourceFor(task),
    category: task.category,
    title: task.title,
    dimmed: task.category === 'done',
    status: metaFor(task, activeSessions),
    live: activeSessions > 0,
    chips: chipsFor(task, now, homeFor),
    people: assigneesOf(task),
    time: compactRelativeTime(task.updatedAt, now),
    timeTitle: absoluteTime(task.updatedAt),
  }
}

export function taskGroups(
  columns: readonly BoardColumn<Issue>[],
  runningSessionsFor: (taskId: string) => number,
  now: number,
  placeFor?: TaskPlaceFor,
): ListGroupSpec<TaskRowSpec>[] {
  return columns
    .filter((column) => column.tasks.length > 0)
    .map((column) => ({
      key: column.id,
      label: column.label,
      rows: column.tasks.map((task) => taskRow(task, runningSessionsFor(task.id), now, placeFor)),
    }))
}

export function isDone(task: Pick<Issue, 'category'>): boolean {
  return task.category === 'done'
}
