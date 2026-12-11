const ACP_REGISTRY_CDN_HOSTNAME = 'cdn.agentclientprotocol.com'

export function resolveOfficialAcpRegistryIconUrl(icon: string | null | undefined): string | null {
  if (!icon) return null
  try {
    const url = new URL(icon)
    if (
      url.protocol !== 'https:' ||
      url.hostname !== ACP_REGISTRY_CDN_HOSTNAME ||
      url.port !== '' ||
      url.username !== '' ||
      url.password !== ''
    ) {
      return null
    }
    return url.href
  } catch {
    return null
  }
}
