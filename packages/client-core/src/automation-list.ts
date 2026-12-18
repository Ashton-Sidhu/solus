import type { Automation, AutomationTriggerType } from '@solus/contracts/types'

export const automationViews = [
  { value: 'all', label: 'All' },
  { value: 'starred', label: 'Starred' },
  { value: 'failed', label: 'Failed' },
  { value: 'running', label: 'Running' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'archived', label: 'Archived' },
] as const
export type AutomationView = typeof automationViews[number]['value']
export type AutomationSort = 'last' | 'next' | 'name' | 'recent'
export const automationSorts: { value: AutomationSort; label: string }[] = [
  { value: 'last', label: 'Last run' },
  { value: 'next', label: 'Next run' },
  { value: 'name', label: 'Name' },
  { value: 'recent', label: 'Recently created' },
]
export const automationTriggers: { value: AutomationTriggerType; label: string }[] = [
  { value: 'interval', label: 'Interval' },
  { value: 'cron', label: 'Cron' },
  { value: 'once', label: 'Once' },
  { value: 'manual', label: 'Manual' },
]

export interface AutomationListItem {
  automation: Automation
  project: string
  hostId: string
}

function inView(a: Automation, view: AutomationView): boolean {
  if (a.archivedAt) return view === 'archived'
  switch (view) {
    case 'all': return true
    case 'archived': return false
    case 'starred': return !!a.favorite
    case 'failed': return a.lastRunStatus === 'failed'
    case 'running': return a.lastRunStatus === 'running'
    case 'active': return a.enabled
    case 'paused': return !a.enabled
  }
}

function compare(a: Automation, b: Automation, sort: AutomationSort): number {
  switch (sort) {
    case 'name': return a.name.localeCompare(b.name)
    case 'recent': return b.createdAt.localeCompare(a.createdAt)
    case 'last': return (b.lastRunAt ?? '').localeCompare(a.lastRunAt ?? '')
    case 'next': return (a.enabled && a.nextRunAt || '9999').localeCompare(b.enabled && b.nextRunAt || '9999')
  }
}

export function automationList<T extends AutomationListItem>(
  items: T[], query: string, view: AutomationView, sort: AutomationSort,
  trigger?: AutomationTriggerType, hostId?: string,
) {
  const search = query.trim().toLowerCase()
  const counts = { all: 0, starred: 0, failed: 0, running: 0, active: 0, paused: 0, archived: 0 }
  const rows = items.filter(({ automation, project, hostId: host }) => {
    if (hostId && host !== hostId) return false
    if (trigger && automation.trigger.type !== trigger) return false
    if (search && ![automation.name, project, automation.action.cwd].some(text => text.toLowerCase().includes(search))) return false
    for (const { value } of automationViews) if (inView(automation, value)) counts[value]++
    return inView(automation, view)
  })
  rows.sort(({ automation: a }, { automation: b }) => compare(a, b, sort) || a.id.localeCompare(b.id))
  return { rows, counts }
}

export function automationNextRun(a: Automation, now: number): string {
  if (a.archivedAt) return 'Archived'
  if (!a.enabled) return 'Paused'
  if (!a.nextRunAt) return 'endsAt' in a.trigger && a.trigger.endsAt && Date.parse(a.trigger.endsAt) <= now ? 'Ended' : '—'
  const next = new Date(a.nextRunAt)
  const minutes = Math.ceil((next.getTime() - now) / 60000)
  if (minutes <= 0) return 'Due'
  if (minutes < 60) return 'In ' + minutes + ' min'
  const day = new Date(now)
  const time = next.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (day.toDateString() === next.toDateString()) return time
  day.setDate(day.getDate() + 1)
  if (day.toDateString() === next.toDateString()) return 'Tomorrow, ' + time
  return next.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + time
}

export function automationRunState(a: Automation) {
  return a.lastRunStatus === 'running' && 'lastRunQueued' in a && a.lastRunQueued ? 'queued' : a.lastRunStatus
}

export function automationRunLabel(a: Automation): string {
  const state = automationRunState(a)
  if (!state) return 'No runs'
  return state.charAt(0).toUpperCase() + state.slice(1) + (a.lastRunAt ? ' · ' + new Date(a.lastRunAt).toLocaleString() : '')
}

export async function updateAutomationSelection(
  rows: AutomationListItem[],
  field: 'enabled' | 'favorite',
  value: boolean,
  update: (row: AutomationListItem) => Promise<void>,
) {
  const failed = new Set<AutomationListItem>()
  for (const row of rows) {
    if (!!row.automation[field] === value) continue
    if (field === 'enabled' && row.automation.archivedAt) continue
    try {
      await update(row)
    } catch {
      failed.add(row)
    }
  }
  return failed
}

export async function deleteAutomationSelection<T>(
  rows: readonly T[],
  remove: (row: T) => Promise<boolean>,
): Promise<Set<T>> {
  const failed = new Set<T>()
  const remaining = rows.values()
  const workers = Array.from({ length: Math.min(rows.length, 4) }, async () => {
    for (const row of remaining) {
      try {
        if (!await remove(row)) failed.add(row)
      } catch {
        failed.add(row)
      }
    }
  })
  await Promise.all(workers)
  return failed
}
