import type { Integration } from '@solus/contracts/integration-types'
import { servesProject } from '@solus/contracts/integrations/project-server'
import { isForAllProjects } from '@solus/client-core/mcp-scope'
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

export function allProjectsServerCount(integrations: readonly Integration[], projectId: string | null, servers: readonly ProjectMcpServer[]): number {
  return integrations.filter((integration) => isForAllProjects(integration)
    && !(projectId && integration.offInProjects?.includes(projectId))
    && !servers.some((server) => servesProject(integration, server))).length
}

export function mcpStepDetail(allProjectsCount: number): string {
  if (allProjectsCount === 0) return 'Only for this project'
  const yours = allProjectsCount === 1 ? 'Your server for all projects works' : `Your ${allProjectsCount} servers for all projects work`
  return `Only for this project. ${yours} here already.`
}

export function projectServerLines(
  servers: readonly ProjectMcpServer[],
  integrations: readonly Integration[],
  projectId: string,
  attentionOf: (integration: Integration) => ProjectServerAttention,
  isConnected: (integration: Integration) => boolean,
  hostName: string,
): ProjectServerLine[] {
  return servers.map((server) => {
    const name = server.name.toLowerCase()
    const integration = integrations.find((each) => each.projectId === projectId && each.name.toLowerCase() === name)
      ?? integrations.find((each) => servesProject(each, server)) ?? null
    if (!integration) return { name: server.name, integration, state: `Not on ${hostName} yet`, action: null, needsValues: false }
    if ((integration.offInProjects ?? []).includes(projectId)) return { name: server.name, integration, state: 'Off for you', action: null, needsValues: false }
    const attention = attentionOf(integration)
    if (attention === 'Needs approval') return { name: server.name, integration, state: attention, action: 'approve', needsValues: integration.auth.kind === 'env' && !isConnected(integration) }
    if (attention === 'Needs sign-in') return { name: server.name, integration, state: attention, action: 'sign-in', needsValues: false }
    return { name: server.name, integration, state: new IntegrationSignIn(integration).needsConnection ? 'Signed in' : 'Ready', action: null, needsValues: false }
  })
}
