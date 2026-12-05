import type { AgentMetadata } from '@solus/contracts/types'
import type { HostConnection } from '../../hosts/host-connections'

export function hostAgents(connection: HostConnection): Promise<readonly AgentMetadata[] | null> {
  return connection.facts.when('machine').then((info) => info.agents ?? null, () => null)
}
