import type { HostApi } from '@solus/client-core/host-api'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import { isSolusApiId } from '@solus/contracts/uplink'
import { serversStore } from '../connections/servers.store.svelte'
import { hosts } from '../hosts/hosts.svelte'


export interface CodebaseMachine {
  serverId: string
  installationId: string | null
  label: string
  isReady: boolean
}

export type CodebaseHostApi = Pick<HostApi, 'codebaseList' | 'codebaseSave' | 'codebaseMembers' | 'codebaseScanFolder'>

export interface CodebaseHostAccess {
  machines(): CodebaseMachine[]
  resolveId(installationId: string): string
  api(serverId: string): CodebaseHostApi
  onReadinessChange(listener: (serverId: string, isReady: boolean) => void): () => void
  onCodebasesChanged(listener: (serverId: string) => void): () => void
}

function installationIdOf(serverId: string): string | null {
  const serverInfo = hosts.get(serverId).serverInfo
  if (serverInfo.state === 'ready') return serverInfo.value.installationId
  const listed = serversStore.hostFor(serverId)
  return listed && 'installationId' in listed ? listed.installationId ?? null : null
}

export const liveCodebaseHostAccess: CodebaseHostAccess = {
  machines: () => {
    void serversStore.servers
    return serverConnections.serverIds()
      .filter((serverId) => !isSolusApiId(serverId) && hosts.hasExecution(serverId))
      .map((serverId) => ({
        serverId,
        installationId: installationIdOf(serverId),
        label: serversStore.hostFor(serverId)?.label ?? serverConnections.connectionFor(serverId)?.target.label ?? serverId,
        isReady: serversStore.readinessFor(serverId).readiness === 'ready',
      }))
  },
  resolveId: (installationId) => serverConnections.resolveId(installationId),
  api: (serverId) => serverConnections.apiFor(serverId),
  onReadinessChange: (listener) =>
    serverConnections.onReadinessChange((serverId, readiness) => listener(serverConnections.resolveId(serverId), readiness === 'ready')),
  onCodebasesChanged: (listener) => subscribeAllHosts('codebases.changed', (serverId) => listener(serverId)),
}
