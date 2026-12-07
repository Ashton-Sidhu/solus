function nextAfterWrapping<T>(
  items: readonly T[],
  current: T,
  isEligible: (item: T) => boolean,
): T | null {
  const index = items.indexOf(current)
  const ordered = index === -1 ? items : [...items.slice(index + 1), ...items.slice(0, index)]
  return ordered.find(isEligible) ?? null
}

export function nextOpenSidebarTabAfterClose(
  sidebarTabIds: string[],
  openTabIds: string[],
  closingTabIds: string[],
  activeTabId: string,
): string | null {
  const eligible = new Set(openTabIds.filter((tabId) => !closingTabIds.includes(tabId)))
  if (!eligible.size) return null
  const orderedTabIds = sidebarTabIds.includes(activeTabId) ? sidebarTabIds : openTabIds
  return nextAfterWrapping(orderedTabIds, activeTabId, (tabId) => eligible.has(tabId))
}

export function nextTaskAfterLeaving<T extends { id: string }>(
  tasks: readonly T[],
  currentTaskId: string,
  leavingTaskIds: ReadonlySet<string>,
): T | null {
  const current = tasks.find((task) => task.id === currentTaskId)
  if (!current) return null
  return nextAfterWrapping(tasks, current, (task) =>
    task.id !== currentTaskId && !leavingTaskIds.has(task.id),
  )
}

export function replySuccessors(rows: readonly { id: string; lifecycle: string }[], sourceId: string): string[] {
  const index = rows.findIndex((row) => row.id === sourceId)
  if (index < 0) return []
  return rows.slice(index + 1).filter((row) => row.lifecycle === 'active').map((row) => row.id)
}
