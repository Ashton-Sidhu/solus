export function settingsHostOrder(connectedIds: readonly string[], leadIds: readonly (string | null | undefined)[]): string[] {
  const leads = leadIds.filter((serverId): serverId is string => !!serverId && connectedIds.includes(serverId))
  return [...new Set([...leads, ...connectedIds])]
}

export function chosenSettingsHostId(orderedIds: readonly string[], askedIds: readonly (string | null | undefined)[]): string | null {
  return askedIds.find((serverId): serverId is string => !!serverId && orderedIds.includes(serverId)) ?? orderedIds[0] ?? null
}
