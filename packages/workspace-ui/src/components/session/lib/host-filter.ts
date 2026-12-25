export type HostFilterChange = { serverId: string; isShown: boolean } | { allShown: boolean }

export function isHostShown(serverId: string | null | undefined, hiddenHostIds: ReadonlySet<string>): boolean {
  return !serverId || !hiddenHostIds.has(serverId)
}

export function hiddenHostsAfterToggle(
  hiddenHostIds: ReadonlySet<string>,
  hostIds: readonly string[],
  change: HostFilterChange,
): string[] {
  if ('allShown' in change) return change.allShown ? [] : [...new Set([...hiddenHostIds, ...hostIds])]
  const next = new Set(hiddenHostIds)
  if (change.isShown) next.delete(change.serverId)
  else next.add(change.serverId)
  return [...next]
}

export function projectFilterAfterHostChange(
  savedFilter: string | null,
  previousHidden: ReadonlySet<string>,
  nextHidden: ReadonlySet<string>,
  hostIds: readonly string[],
  projectHostIds: readonly string[],
): string | null {
  if (!savedFilter || hostIds.every((id) => nextHidden.has(id))) return savedFilter
  const wasShown = projectHostIds.some((id) => !previousHidden.has(id))
  const isShown = projectHostIds.some((id) => !nextHidden.has(id))
  return wasShown && !isShown ? null : savedFilter
}

export function hostFilterLabel(shownLabels: readonly string[], hostCount: number): string {
  if (shownLabels.length >= hostCount) return 'All hosts'
  if (shownLabels.length === 0) return 'No hosts'
  if (shownLabels.length === 1) return shownLabels[0]!
  return `${shownLabels.length} hosts`
}
