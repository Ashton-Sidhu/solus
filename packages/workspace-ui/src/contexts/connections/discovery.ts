import type { KnownHost } from '@solus/client-core/known-host'
import type { DiscoveredServer } from '@solus/contracts/types'

export interface DiscoveryFilterInput {
  discovered: DiscoveredServer[]
  knownHosts: readonly Pick<KnownHost, 'id' | 'hostId'>[]
  selfHostId?: string
}

export interface NearbyHost {
  server: DiscoveredServer
  lastSeenAt: number
}

export const NEARBY_HOST_TTL_MS = 90_000

export function discoveredServerUrl(server: Pick<DiscoveredServer, 'host' | 'port'>): string {
  return `http://${server.host}:${server.port}`
}

export function filterUnsavedDiscoveredServers(input: DiscoveryFilterInput): DiscoveredServer[] {
  const registered = new Set<string>()
  for (const server of input.knownHosts) {
    if (server.hostId) registered.add(server.hostId)
    registered.add(server.id)
  }

  const out: DiscoveredServer[] = []
  const seen = new Set<string>()
  for (const server of input.discovered) {
    if (!server.hostId) continue
    if (server.hostId === input.selfHostId) continue
    if (registered.has(server.hostId)) continue
    if (seen.has(server.hostId)) continue
    seen.add(server.hostId)
    out.push(server)
  }
  return out
}

export function compareNearbyHosts(a: NearbyHost, b: NearbyHost): number {
  return a.server.name.localeCompare(b.server.name)
}

export function mergeNearbyHosts(
  known: ReadonlyMap<string, NearbyHost>,
  scanned: DiscoveredServer[],
  now: number,
): NearbyHost[] {
  const merged = new Map<string, NearbyHost>()
  for (const [hostId, nearbyHost] of known) {
    if (now - nearbyHost.lastSeenAt < NEARBY_HOST_TTL_MS) {
      merged.set(hostId, nearbyHost)
    }
  }
  for (const server of scanned) {
    merged.set(server.hostId, { server, lastSeenAt: now })
  }
  return [...merged.values()].sort(compareNearbyHosts)
}
