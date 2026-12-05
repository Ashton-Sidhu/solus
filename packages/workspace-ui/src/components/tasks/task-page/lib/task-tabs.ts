
export type TaskTabId = 'overview' | 'linked' | 'sessions' | 'activity'

export interface TaskTabSpec {
  id: TaskTabId
  label: string
  count?: number
}

export interface TaskTabCounts {
  linked: number
  sessions: number
  activity: number
}

export function taskTabs(counts: TaskTabCounts): TaskTabSpec[] {
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'linked', label: 'Linked', count: counts.linked },
    { id: 'sessions', label: 'Sessions', count: counts.sessions },
    { id: 'activity', label: 'Activity', count: counts.activity },
  ]
}
