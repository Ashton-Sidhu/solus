import type { IssueLinkedIssue } from '@solus/contracts/task-types'
import { taskRef } from '../../lib/tasks-api'


export interface TaskLinkContext {
  serverId?: string
  conversationTaskId?: string | null
}

export function linkedTaskRef(task: Pick<IssueLinkedIssue, 'reference'>): string {
  return taskRef({ reference: task.reference, kind: task.reference ? 'issue' : 'draft' })
}

export type TaskLinkControlState =
  | { kind: 'unknown' }
  | { kind: 'none'; currentTask: TaskLinkedTaskSummary | null }
  | { kind: 'one'; task: IssueLinkedIssue; label: string }
  | { kind: 'many'; tasks: IssueLinkedIssue[]; label: string }

export type TaskLinkedTaskSummary = Pick<IssueLinkedIssue, 'issueId' | 'title' | 'category' | 'reference'>

export function taskLinkControlState(
  linked: IssueLinkedIssue[] | undefined,
  currentTask: TaskLinkedTaskSummary | null,
): TaskLinkControlState {
  if (!linked) return { kind: 'unknown' }
  if (linked.length === 0) return { kind: 'none', currentTask }
  if (linked.length === 1) {
    const [task] = linked
    return { kind: 'one', task, label: `Linked to ${linkedTaskRef(task)} · ${task.title}` }
  }
  return { kind: 'many', tasks: linked, label: `Linked to ${linked.length} issues` }
}

export function linkVerb(state: Extract<TaskLinkControlState, { kind: 'none' }>): string {
  return state.currentTask ? `Link to ${linkedTaskRef(state.currentTask)}` : 'Link to issue…'
}

export interface TaskLinkPickerRow extends TaskLinkedTaskSummary {
  linked: boolean
  current: boolean
}

export function taskLinkPickerRows(
  candidates: TaskLinkedTaskSummary[],
  linked: IssueLinkedIssue[],
  currentTaskId: string | null,
): TaskLinkPickerRow[] {
  const linkedIds = new Set(linked.map((edge) => edge.issueId))
  const seen = new Set<string>()
  const rows: TaskLinkPickerRow[] = []
  const push = (task: TaskLinkedTaskSummary) => {
    if (seen.has(task.issueId)) return
    seen.add(task.issueId)
    rows.push({
      issueId: task.issueId,
      title: task.title,
      category: task.category,
      reference: task.reference,
      linked: linkedIds.has(task.issueId),
      current: task.issueId === currentTaskId,
    })
  }
  const current = candidates.find((task) => task.issueId === currentTaskId)
  if (current) push(current)
  for (const task of candidates) push(task)
  for (const edge of linked) push(edge)
  return rows
}
