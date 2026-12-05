import { connectionsStore } from '../../../contexts'
import { atlassianStore } from '../../../contexts/atlassian/atlassian.store.svelte'
import type { ConnectRequest } from '../../../contexts/connections/connect-request.store.svelte'
import { mcpStore } from '../../../contexts/mcp'

export type ConnectRequestStatus = 'pending' | 'connected' | 'external'

export function connectRequestStatus(request: ConnectRequest): ConnectRequestStatus {
  if (request.kind === 'integration') {
    const state = mcpStore.integrations.states.get(request.serverId)
    if (state?.facts.get(request.integrationId)?.needsApproval) return 'pending'
    const integration = state?.integrations?.find((item) => item.id === request.integrationId)
    if (integration?.auth.kind === 'none') return 'connected'
    return mcpStore.integrations.connection(request.serverId, request.integrationId)?.status === 'connected' ? 'connected' : 'pending'
  }
  if (request.kind === 'custom-server') return 'pending'
  if (request.accountConnectionsUrl) return 'external'
  if (request.provider === 'atlassian') return atlassianStore.connected(request.serverId) ? 'connected' : 'pending'
  if (request.provider === 'github')
    return connectionsStore.providerLoaded && connectionsStore.providerStatus?.connected ? 'connected' : 'pending'
  return 'pending'
}
