import type { HostReadinessAction } from '@solus/client-core/host-readiness'
import { serversStore } from '../../../contexts/connections/servers.store.svelte'

export function runHostReadinessAction(serverId: string, action: HostReadinessAction): void {
  if (action === 'retry') serversStore.retry(serverId)
  else if (action === 'start') void serversStore.startManagedHost(serverId)
  else serversStore.openAddServer(serversStore.servers.find((server) => server.id === serverId)?.url ?? '')
}
