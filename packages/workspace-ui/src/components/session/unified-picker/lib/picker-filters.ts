import type { Issue } from '@solus/contracts/task-types'
import type { AgentId } from '@solus/contracts/types'
import { isDone } from '../../../tasks/lib/tasks-list-view'

export type PickerUpdatedFilter = 'any' | 'day' | 'week' | 'month'
export type PickerStatusFilter = 'any' | 'open' | 'done'
export type PickerAgentFilter = 'any' | Extract<AgentId, 'claude-code' | 'codex'>
export type PickerHostFilter = 'any' | (string & {})
export type PickerArchiveFilter = 'any' | 'archived'

export interface PickerFilters {
  updated: PickerUpdatedFilter
  status: PickerStatusFilter
  agent: PickerAgentFilter
  host: PickerHostFilter
  archive: PickerArchiveFilter
}

export const NO_PICKER_FILTERS: PickerFilters = { updated: 'any', status: 'any', agent: 'any', host: 'any', archive: 'any' }

export const PICKER_UPDATED_LABELS = {
  any: 'Any time',
  day: 'Past 24 hours',
  week: 'Past 7 days',
  month: 'Past 30 days',
} satisfies Record<PickerUpdatedFilter, string>

export const PICKER_STATUS_LABELS = {
  any: 'Any status',
  open: 'Open',
  done: 'Done',
} satisfies Record<PickerStatusFilter, string>

export const PICKER_ARCHIVE_LABELS = {
  any: 'Any session',
  archived: 'Archived only',
} satisfies Record<PickerArchiveFilter, string>

export const PICKER_AGENT_LABELS = {
  any: 'Any agent',
  'claude-code': 'Claude',
  codex: 'Codex',
} satisfies Record<PickerAgentFilter, string>

const DAY_MS = 86_400_000
const UPDATED_WINDOW_MS = { day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS } satisfies Record<Exclude<PickerUpdatedFilter, 'any'>, number>

export function activeSince(filters: PickerFilters, now: number): number | undefined {
  return filters.updated === 'any' ? undefined : now - UPDATED_WINDOW_MS[filters.updated]
}

export function activeFilterCount(filters: PickerFilters): number {
  return (filters.updated !== 'any' ? 1 : 0) + (filters.status !== 'any' ? 1 : 0) + (filters.agent !== 'any' ? 1 : 0)
    + (filters.host !== 'any' ? 1 : 0) + (filters.archive !== 'any' ? 1 : 0)
}

export function keepsTask(task: Issue, filters: PickerFilters, since: number | undefined): boolean {
  if (since !== undefined && task.updatedAt < since) return false
  return filters.status === 'any' || (filters.status === 'done') === isDone(task)
}

export function keepsSession(
  session: { provider?: AgentId | null; serverId?: string | null; archived?: boolean },
  lastActivityAt: number,
  filters: PickerFilters,
  since: number | undefined,
): boolean {
  if (since !== undefined && lastActivityAt < since) return false
  if (!keepsHost(session.serverId, filters) || !keepsArchive(session.archived, filters)) return false
  return filters.agent === 'any' || !session.provider || session.provider === filters.agent
}

export function keepsArchive(archived: boolean | undefined, filters: PickerFilters): boolean {
  return filters.archive === 'any' || archived === true
}

export function keepsHost(serverId: string | null | undefined, filters: PickerFilters): boolean {
  return filters.host === 'any' || serverId === filters.host
}
