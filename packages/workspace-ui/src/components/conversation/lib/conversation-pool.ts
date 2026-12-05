export const MAX_MOUNTED_CONVERSATIONS = 4

export function mountedConversationTabIds(
  recentTabIds: readonly string[],
  activeTabId: string | null,
  openTabIds: readonly string[],
  poolActive: boolean,
  surfaceVisible = true,
  limit = MAX_MOUNTED_CONVERSATIONS,
): string[] {
  if (!poolActive) return []
  const open = new Set(openTabIds)
  const mounted: string[] = []
  for (const tabId of surfaceVisible && activeTabId ? [activeTabId, ...recentTabIds] : recentTabIds) {
    if (mounted.length >= limit) break
    if (open.has(tabId) && !mounted.includes(tabId)) mounted.push(tabId)
  }
  return mounted
}
