import type { RecordPublication } from '@solus/contracts/types'
import { solusApiId } from '@solus/contracts/uplink'

export interface SessionHomeConnections {
  serverIds(): string[]
  isCloudHost?(serverId: string): boolean
  savesSessionsToCloud?(organizationId: string): boolean
}

export function readsSessionsFromSolusApi(organizationId: string, connections: Pick<SessionHomeConnections, 'savesSessionsToCloud'>): boolean {
  return connections.savesSessionsToCloud?.(organizationId) !== false
}

export function answersForOwnSessions(machine: { serverId: string; organizationId: string | null }, connections: SessionHomeConnections): boolean {
  if (!connections.isCloudHost?.(machine.serverId) || !machine.organizationId) return true
  if (!readsSessionsFromSolusApi(machine.organizationId, connections)) return true
  return !connections.serverIds().includes(solusApiId(machine.organizationId))
}

export function sessionHomeId(
  machineServerId: string,
  session: { organizationId?: string | null; publication?: RecordPublication },
  connections: SessionHomeConnections,
): string {
  const { organizationId, publication } = session
  if (!organizationId || organizationId === 'local' || publication !== 'published' || !connections.isCloudHost?.(machineServerId)) return machineServerId
  if (!readsSessionsFromSolusApi(organizationId, connections)) return machineServerId
  const serviceId = solusApiId(organizationId)
  return connections.serverIds().includes(serviceId) ? serviceId : machineServerId
}
