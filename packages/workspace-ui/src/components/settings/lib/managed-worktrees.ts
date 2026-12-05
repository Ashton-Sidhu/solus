import { managedWorktreeState, type ManagedWorktree, type ManagedWorktreeGroup, type ManagedWorktreeState } from '@solus/contracts/git-types'
import { formatResourceBytes } from '@solus/client-core/host-resource-watch'
import { idleSessions } from '@solus/client-core/managed-worktrees'
import { relativeTime } from '../../../lib/relative-time'

export type WorktreeStatusFilter = 'all' | ManagedWorktreeState

export const WORKTREE_STATUS_FILTERS: ReadonlyArray<{ value: WorktreeStatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'safe', label: 'Safe to delete' },
  { value: 'unsaved', label: 'Unsaved work' },
  { value: 'in_use', label: 'In use' },
]

const STATE_ORDER = { safe: 0, unsaved: 1, in_use: 2 } satisfies Record<ManagedWorktreeState, number>

export interface WorktreeGroupView {
  group: ManagedWorktreeGroup
  all: ManagedWorktree[]
  shown: ManagedWorktree[]
}

const matchesStatus = (worktree: ManagedWorktree, status: WorktreeStatusFilter) =>
  status === 'all' || managedWorktreeState(worktree) === status

export function worktreeGroups(worktrees: readonly ManagedWorktree[], groupKey: string, status: WorktreeStatusFilter): WorktreeGroupView[] {
  const groups = new Map<string, WorktreeGroupView>()
  for (const worktree of worktrees) {
    if (groupKey !== 'all' && worktree.group.key !== groupKey) continue
    let view = groups.get(worktree.group.key)
    if (!view) groups.set(worktree.group.key, view = { group: worktree.group, all: [], shown: [] })
    view.all.push(worktree)
    if (matchesStatus(worktree, status)) view.shown.push(worktree)
  }
  for (const view of groups.values()) {
    view.shown.sort((a, b) => STATE_ORDER[managedWorktreeState(a)] - STATE_ORDER[managedWorktreeState(b)])
  }
  return [...groups.values()].filter((view) => status === 'all' || view.shown.length > 0)
}

export function visibleWorktreeGroups(groups: readonly WorktreeGroupView[], limit: number): WorktreeGroupView[] {
  const visible: WorktreeGroupView[] = []
  for (const view of groups) {
    if (limit <= 0) break
    visible.push(view.shown.length <= limit ? view : { ...view, shown: view.shown.slice(0, limit) })
    limit -= view.shown.length
  }
  return visible
}

export function worktreeGroupOptions(worktrees: readonly ManagedWorktree[]): Array<ManagedWorktreeGroup & { count: number }> {
  const options = new Map<string, ManagedWorktreeGroup & { count: number }>()
  for (const worktree of worktrees) {
    const option = options.get(worktree.group.key)
    if (option) option.count++
    else options.set(worktree.group.key, { ...worktree.group, count: 1 })
  }
  return [...options.values()]
}

export function statusCount(worktrees: readonly ManagedWorktree[], groupKey: string, status: WorktreeStatusFilter): number {
  return worktrees.filter((worktree) => (groupKey === 'all' || worktree.group.key === groupKey) && matchesStatus(worktree, status)).length
}

export interface WorktreeFilterOption<T extends string> {
  value: T
  label: string
  count: number
}

export function projectFilterOptions(worktrees: readonly ManagedWorktree[]): WorktreeFilterOption<string>[] {
  return [
    { value: 'all', label: 'All projects', count: worktrees.length },
    ...worktreeGroupOptions(worktrees).map((option) => ({ value: option.key, label: option.name, count: option.count })),
  ]
}

export function statusFilterOptions(worktrees: readonly ManagedWorktree[], groupKey: string): WorktreeFilterOption<WorktreeStatusFilter>[] {
  return WORKTREE_STATUS_FILTERS.map((filter) => ({ ...filter, count: statusCount(worktrees, groupKey, filter.value) }))
}

export function lastUsedText(worktree: ManagedWorktree, now = Date.now()): string {
  return worktree.lastModified ? `last used ${relativeTime(worktree.lastModified, now)}` : ''
}

export function totalSize(worktrees: readonly ManagedWorktree[], sizes: ReadonlyMap<string, number | null>): number | null {
  let total: number | null = null
  for (const worktree of worktrees) {
    const bytes = sizes.get(worktree.path)
    if (bytes !== undefined && bytes !== null) total = (total ?? 0) + bytes
  }
  return total
}

export function deleteSummaryText(worktrees: readonly ManagedWorktree[], sizes: ReadonlyMap<string, number | null>): string {
  const one = worktrees.length === 1
  const unsaved = worktrees.filter((worktree) => managedWorktreeState(worktree) === 'unsaved').length
  const bytes = totalSize(worktrees, sizes)
  const sentences = [
    unsaved === 0 ? 'No work is lost.' : one ? 'Its unsaved work is lost.' : `The unsaved work in ${unsaved} of them is lost.`,
    worktrees.some((worktree) => worktree.branch) ? (one ? 'Its branch is deleted.' : 'Their branches are deleted.') : null,
    worktrees.some((worktree) => idleSessions(worktree).length > 0) ? 'Open sessions keep their conversations.' : null,
    bytes !== null ? `Frees ${formatResourceBytes(bytes)}.` : null,
  ]
  return sentences.filter(Boolean).join(' ')
}
