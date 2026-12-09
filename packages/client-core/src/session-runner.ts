import type { HostReadiness } from './host-readiness'
import { serverConnections } from './server-connections'
import { hostCatalog } from './host-catalog'
import type { KnownHost } from './known-host'

export function knownRunnerFor(
  runnerHostId: string,
  known: readonly Pick<KnownHost, 'id' | 'uplink'>[] = hostCatalog.hosts(),
  localServerOf: (hostId: string) => string | null = (hostId) => hostCatalog.localServerOf(hostId),
): string | null {
  return known.find((host) => host.uplink?.hostId === runnerHostId)?.id ?? localServerOf(runnerHostId)
}

export function connectedRunnerFor(
  runnerHostId: string,
  known: readonly Pick<KnownHost, 'id' | 'uplink'>[] = hostCatalog.hosts(),
  readinessFor: (serverId: string) => HostReadiness = (serverId) => serverConnections.readinessFor(serverId).readiness,
): string | null {
  const runnerId = knownRunnerFor(runnerHostId, known)
  return runnerId && readinessFor(runnerId) === 'ready' ? runnerId : null
}
