import { agentProfileCloudRequests, type AgentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import type { CloudRequester } from './uplink-client'

export function desktopAgentProfileRequests(client: CloudRequester & { readonly isSignedIn: boolean }): AgentProfileCloudRequests {
  return agentProfileCloudRequests(async (request) => {
    if (!client.isSignedIn) return 'signed-out'
    return client.cloudRequest(request.path, {
      method: request.method,
      headers: request.body ? { 'content-type': 'application/json' } : {},
      body: request.body ? JSON.stringify(request.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    })
  })
}
