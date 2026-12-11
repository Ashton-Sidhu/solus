import { useApp, useListened } from '../../app/app-context'
import type { HostConnections } from './host-connections'

export function useHostApi(hostId: string) {
  const app = useApp()
  const readiness = useListened(app.connections.changes, () => app.connections.state(hostId)?.readiness)
  return readiness === 'ready' ? app.connections.existing(hostId)?.api ?? null : null
}

export function useHostConnection(connections: HostConnections, hostId: string | null) {
  return useListened(connections.changes, () => hostId === null ? null : connections.existing(hostId))
}
