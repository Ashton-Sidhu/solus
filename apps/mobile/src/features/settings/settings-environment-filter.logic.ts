export function toggleSettingsHost(
  selected: ReadonlySet<string> | null,
  availableHostIds: readonly string[],
  toggledId: string,
  knownHostIds: readonly string[] = availableHostIds,
): ReadonlySet<string> | null {
  if (!availableHostIds.includes(toggledId)) return selected;
  const next = new Set(selected ?? knownHostIds);
  if (next.has(toggledId)) next.delete(toggledId);
  else next.add(toggledId);
  return knownHostIds.every((id) => next.has(id)) ? null : next;
}
