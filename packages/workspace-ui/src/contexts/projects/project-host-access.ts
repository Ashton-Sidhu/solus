import type { HostApi } from '@solus/client-core/host-api'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import { isSolusApiId } from '@solus/contracts/uplink'
import { serversStore } from '../connections/servers.store.svelte'
import { hosts } from '../hosts/hosts.svelte'
import { knownHostsAreAuthoritative } from '../workspace/machine-references'


export interface ProjectMachine {
  serverId: string
  hostId: string | null
  label: string
  isReady: boolean
}

export type ProjectHostApi = Pick<HostApi, 'projectList' | 'projectSave' | 'projectMemberFolders' | 'projectScanFolder'>

export interface ProjectHostAccess {
  machines(): ProjectMachine[]
  resolveId(hostId: string): string
  isGone(hostId: string): boolean
  api(serverId: string): ProjectHostApi
  onReadinessChange(listener: (serverId: string, isReady: boolean) => void): () => void
  onProjectsChanged(listener: (serverId: string) => void): () => void
}

function hostIdOf(serverId: string): string | null {
  const serverInfo = hosts.get(serverId).serverInfo
  if (serverInfo.state === 'ready') return serverInfo.value.hostId
  const listed = serversStore.hostFor(serverId)
  return listed && 'hostId' in listed ? listed.hostId ?? null : null
}

export const liveProjectHostAccess: ProjectHostAccess = {
  machines: () => {
    void serversStore.servers
    return serverConnections.serverIds()
      .filter((serverId) => !isSolusApiId(serverId) && hosts.hasExecution(serverId))
      .map((serverId) => ({
        serverId,
        hostId: hostIdOf(serverId),
        label: hosts.get(serverId).name ?? serverId,
        isReady: serversStore.readinessFor(serverId).readiness === 'ready',
      }))
  },
  resolveId: (hostId) => serverConnections.resolveId(hostId),
  isGone: (hostId) => {
    void serversStore.servers
    return knownHostsAreAuthoritative() && hosts.get(serverConnections.resolveId(hostId)).presence === 'gone'
  },
  api: (serverId) => serverConnections.apiFor(serverId),
  onReadinessChange: (listener) =>
    serverConnections.onReadinessChange((serverId, readiness) => listener(serverConnections.resolveId(serverId), readiness === 'ready')),
  onProjectsChanged: (listener) => subscribeAllHosts('projects.changed', (serverId) => listener(serverId)),
}
