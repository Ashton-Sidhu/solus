import { subscribeAllHosts } from '@solus/client-core/host-events'
import type { ConnectionProvider, ConnectionReason } from '@solus/contracts/connections'
import type { Integration } from '@solus/contracts/integration-types'


export interface AccountConnectRequest {
  kind: 'account'
  accountConnectionsUrl?: string
  serverId: string
  sessionId: string
  provider: ConnectionProvider
  reason: ConnectionReason
}

export interface IntegrationConnectRequest {
  kind: 'integration'
  serverId: string
  sessionId: string
  integrationId: string
  integrationName: string
  addedUrl?: string
}

export interface CustomServerConnectRequest {
  kind: 'custom-server'
  serverId: string
  sessionId: string
  name?: string
  url?: string
}

export type ConnectRequest = AccountConnectRequest | IntegrationConnectRequest | CustomServerConnectRequest

export function connectRequestKey(request: ConnectRequest): string {
  if (request.kind === 'custom-server') return 'custom-server'
  return request.kind === 'integration' ? `integration:${request.integrationId}` : `account:${request.provider}`
}

function sameSession(request: ConnectRequest, serverId: string | undefined, sessionId: string): boolean {
  return request.serverId === serverId && request.sessionId === sessionId
}

export class ConnectRequestStore {
  requests = $state<ConnectRequest[]>([])

  requestsFor(serverId: string | undefined, sessionId: string): ConnectRequest[] {
    return this.requests.filter((request) => sameSession(request, serverId, sessionId))
  }

  visibleFor(serverId: string | undefined, sessionId: string): boolean {
    return this.requests.some((request) => sameSession(request, serverId, sessionId))
  }

  dismiss(serverId: string | undefined, sessionId: string): void {
    for (let index = this.requests.length - 1; index >= 0; index--) {
      if (sameSession(this.requests[index], serverId, sessionId)) this.requests.splice(index, 1)
    }
  }

  customServerAdded(request: CustomServerConnectRequest, integration: Pick<Integration, 'id' | 'name' | 'url'>): void {
    const index = this.requests.findIndex((open) => open.kind === 'custom-server' && sameSession(open, request.serverId, request.sessionId))
    if (index === -1) return
    this.requests[index] = { kind: 'integration', serverId: request.serverId, sessionId: request.sessionId, integrationId: integration.id, integrationName: integration.name, addedUrl: integration.url }
  }

  requestIntegration(serverId: string, sessionId: string, integration: { integrationId: string; integrationName: string }): void {
    this.add({ kind: 'integration', serverId, sessionId, integrationId: integration.integrationId, integrationName: integration.integrationName })
  }

  private add(request: ConnectRequest): void {
    const key = connectRequestKey(request)
    const index = this.requests.findIndex(
      (open) => sameSession(open, request.serverId, request.sessionId) && connectRequestKey(open) === key,
    )
    if (index === -1) this.requests.push(request)
    else this.requests[index] = request
  }

  listen(): () => void {
    const stopAccounts = subscribeAllHosts('connection.connectNeeded', (serverId, event) => {
      this.add({
        kind: 'account',
        serverId,
        accountConnectionsUrl: event.accountConnectionsUrl,
        sessionId: event.sessionId,
        provider: event.provider,
        reason: event.reason,
      })
    })
    const stopIntegrations = subscribeAllHosts('integration.connectNeeded', (serverId, event) => {
      this.add({
        kind: 'integration',
        serverId,
        sessionId: event.sessionId,
        integrationId: event.integrationId,
        integrationName: event.integrationName,
      })
    })
    const stopCustomServers = subscribeAllHosts('integration.customServerNeeded', (serverId, event) => {
      this.add({ kind: 'custom-server', serverId, ...event })
    })
    return () => {
      stopAccounts()
      stopIntegrations()
      stopCustomServers()
    }
  }
}

export const connectRequestStore = new ConnectRequestStore()
