import type { Integration } from '../integration-types'
import type { ProjectMcpServer } from '../shared-projects'
import { commandLineText } from './command-server'

export const PROJECT_SERVER_NAME_MAX = 100

export function projectServerName(name: string): string {
  return name.replace(/[^A-Za-z0-9_.-]+/g, ' ').replace(/^[^A-Za-z0-9]+/, '').slice(0, PROJECT_SERVER_NAME_MAX).trim() || 'server'
}

export function projectServerOf(integration: Integration): ProjectMcpServer | null {
  const { auth, launch, url } = integration
  const name = projectServerName(integration.name)
  if (integration.kind === 'mcp') return { kind: 'url', name, url, variables: auth.kind === 'headers' ? auth.names : [] }
  if (integration.kind === 'stdio' && launch) return { kind: 'command', name, command: launch.command, args: launch.args, variables: auth.kind === 'env' ? auth.names : [] }
  return null
}

export function serverTarget(server: ProjectMcpServer): string {
  return server.kind === 'url' ? server.url : commandLineText(server)
}

export function sameTarget(left: ProjectMcpServer, right: ProjectMcpServer): boolean {
  return serverTarget(left).replace(/\/+$/, '') === serverTarget(right).replace(/\/+$/, '')
}

export function isSameAddressOrigin(left: string, right: string): boolean {
  return URL.canParse(left) && URL.canParse(right) && new URL(left).origin === new URL(right).origin
}

export function servesProject(integration: Integration, server: ProjectMcpServer): boolean {
  if (integration.folderKey !== undefined || integration.projectId !== undefined) return false
  const own = projectServerOf(integration)
  return !!own && own.kind === server.kind && own.name.toLowerCase() === server.name.toLowerCase() && sameTarget(own, server)
    && [...own.variables].sort().join() === [...server.variables].sort().join()
}
