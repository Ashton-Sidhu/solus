import { hostStallNotice } from '@solus/client-core/host-stall-notice'
import type { HostConnections } from '../../hosts/host-connections'
import type { KnownHost } from '@solus/client-core/known-host'

export function hostStallLine(connections: Pick<HostConnections, 'state' | 'connection' | 'nameOf'>, host: KnownHost): string | null {
  if (connections.state(host.id)?.readiness !== 'ready') return null
  const facts = connections.connection(host.id)?.facts
  if (!facts) return null
  facts.ensure('serverInfo')
  const notice = hostStallNotice(host.id, connections.nameOf(host.id) ?? host.id, facts.value('serverInfo')?.recentEventLoopStall)
  return notice ? `${notice.title}. ${notice.description}` : null
}
