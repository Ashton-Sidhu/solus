import type { Integration } from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import type { ProjectMcpServer } from '@solus/contracts/shared-projects'

export type ProjectServerAttention = 'Needs approval' | 'Needs sign-in' | null

export interface ProjectServerLine {
  name: string
  integration: Integration | null
  state: string
  action: 'approve' | 'sign-in' | null
  needsValues: boolean
}

export function projectServerLines(
  servers: readonly ProjectMcpServer[],
  integrations: readonly Integration[],
  codebaseId: string,
  attentionOf: (integration: Integration) => ProjectServerAttention,
  isConnected: (integration: Integration) => boolean,
  hostName: string,
): ProjectServerLine[] {
  const records = new Map<string, Integration>()
  for (const integration of integrations) {
    if (integration.projectServer && integration.codebaseId === codebaseId) records.set(integration.name.toLowerCase(), integration)
  }
  return servers.map((server) => {
    const integration = records.get(server.name.toLowerCase()) ?? null
    if (!integration) return { name: server.name, integration, state: `Not on ${hostName} yet`, action: null, needsValues: false }
    if ((integration.offInCodebases ?? []).includes(codebaseId)) return { name: server.name, integration, state: 'Off in this project', action: null, needsValues: false }
    const attention = attentionOf(integration)
    if (attention === 'Needs approval') return { name: server.name, integration, state: attention, action: 'approve', needsValues: integration.auth.kind === 'env' && !isConnected(integration) }
    if (attention === 'Needs sign-in') return { name: server.name, integration, state: attention, action: 'sign-in', needsValues: false }
    return { name: server.name, integration, state: new IntegrationSignIn(integration).needsConnection ? 'Signed in' : 'Ready', action: null, needsValues: false }
  })
}
