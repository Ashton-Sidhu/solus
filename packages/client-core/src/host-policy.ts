import { serverConnections } from './server-connections'

export const hostPolicy = {
  isClientMachine(serverId: string | null | undefined): boolean {
    if (!serverId) return false
    const localServerId = serverConnections.localServerId()
    return !!localServerId && serverConnections.resolveId(serverId) === localServerId
  },
}
