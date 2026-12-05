export type PickerResultType = 'all' | 'sessions' | 'tasks' | 'works' | 'pullRequests' | 'automations' | 'projects'

export type PickerRecordResultType = Exclude<PickerResultType, 'all' | 'sessions' | 'tasks'>

export const PICKER_RESULT_TYPES: readonly PickerResultType[] = ['all', 'sessions', 'tasks', 'works', 'pullRequests', 'automations', 'projects']

export const GUEST_PICKER_RESULT_TYPES: readonly PickerResultType[] = ['all', 'sessions']

export const PICKER_RESULT_LABELS = {
  all: 'All',
  sessions: 'Sessions',
  tasks: 'Issues',
  works: 'Works',
  pullRequests: 'Pull requests',
  automations: 'Automations',
  projects: 'Projects',
} satisfies Record<PickerResultType, string>

export const PICKER_RESULT_PLACEHOLDERS = {
  all: 'Search',
  sessions: 'Search sessions',
  tasks: 'Search issues',
  works: 'Search works',
  pullRequests: 'Search pull requests',
  automations: 'Search automations',
  projects: 'Search projects',
} satisfies Record<PickerResultType, string>

export function isRecordResultType(type: PickerResultType | undefined): type is PickerRecordResultType {
  return type === 'works' || type === 'pullRequests' || type === 'automations' || type === 'projects'
}

export function listsSessions(type: PickerResultType): boolean {
  return type === 'all' || type === 'sessions'
}

export function listsTasks(type: PickerResultType): boolean {
  return type === 'all' || type === 'tasks'
}

export function listsRecords(type: PickerResultType, recordType: PickerRecordResultType): boolean {
  return type === 'all' || type === recordType
}

export function adjacentResultType(types: readonly PickerResultType[], current: PickerResultType, step: 1 | -1): PickerResultType {
  const index = types.indexOf(current)
  return types[(Math.max(index, 0) + step + types.length) % types.length] ?? 'all'
}

export function typeStepOf(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>): 1 | -1 | 0 {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return 0
  return event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
}
