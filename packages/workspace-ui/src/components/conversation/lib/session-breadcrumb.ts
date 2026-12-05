import type { SidebarStatus } from '../../session/lib/sidebar-rows'




export type BreadcrumbDraftMode = 'existing-task' | 'no-task' | null

export interface BreadcrumbTaskGroups<T> {
  open: T[]
  completed: T[]
}

export interface BreadcrumbLeafLabels {
  task: string | null
  session: string
}

export function breadcrumbTaskGroups<T extends { status: SidebarStatus }>(tasks: readonly T[]): BreadcrumbTaskGroups<T> {
  const open: T[] = []
  const completed: T[] = []
  for (const task of tasks) {
    if (task.status === 'done') completed.push(task)
    else open.push(task)
  }
  return { open, completed }
}

export interface CompletedSectionOverride {
  query: string
  expanded: boolean
}

export function completedSectionExpanded(
  override: CompletedSectionOverride | null,
  query: string,
  completedMatchCount: number,
): boolean {
  if (override?.query === query) return override.expanded
  return query.trim().length > 0 && completedMatchCount > 0
}

export function breadcrumbTaskMatches(label: string, query: string): boolean {
  return label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
}

export function breadcrumbLeafLabels(
  taskLabel: string | null,
  sessionLabel: string,
  draftMode: BreadcrumbDraftMode,
): BreadcrumbLeafLabels {
  if (draftMode === 'no-task') return { task: null, session: 'New session' }
  if (draftMode === 'existing-task') return { task: taskLabel ?? 'Issue', session: 'New session' }
  return { task: taskLabel, session: sessionLabel }
}

export function statusColor(status: SidebarStatus): string | null {
  switch (status) {
    case 'question':
    case 'approval':
      return 'var(--solus-status-permission)'
    case 'plan':
      return 'var(--solus-status-running)'
    case 'starting':
    case 'running':
    case 'background':
      return 'var(--solus-status-running-icon)'
    case 'limit':
      return 'var(--chart-2)'
    case 'error':
      return 'var(--solus-status-error)'
    default:
      return null
  }
}

export interface StatusNote {
  text: string
  color: string
}

const STATUS_TEXT = new Map<SidebarStatus, string>([
  ['question', 'Needs you'],
  ['approval', 'Needs approval'],
  ['plan', 'Plan ready'],
  ['error', 'Failed'],
  ['limit', 'Rate limited'],
  ['starting', 'Starting'],
  ['running', 'Running'],
  ['background', 'Background task'],
])

export function statusNote(status: SidebarStatus, needs?: string): StatusNote | null {
  const text = status === 'question' && needs ? needs : STATUS_TEXT.get(status)
  const color = statusColor(status)
  if (!text || !color) return null
  return { text, color }
}

export interface ProjectNote {
  text: string
  tone: 'primary' | 'destructive'
}

export function projectNote(waiting: number, failed: number): ProjectNote | null {
  if (waiting > 0) return { text: `${waiting} need${waiting === 1 ? 's' : ''} you`, tone: 'primary' }
  if (failed > 0) return { text: `${failed} failed`, tone: 'destructive' }
  return null
}
