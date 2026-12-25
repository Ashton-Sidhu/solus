import { z } from 'zod'
import { solusAgentToolName } from '@solus/contracts/agent-tools'

export function mcpToolLabel(name: string): string | null {
  if (name === 'codex_apps.sound.generate_audio') return 'Sound · Generate audio'
  if (name === 'codex_apps.sound.extend_audio') return 'Sound · Extend audio'
  if (name === 'codex_apps.sound.get_audio_result') return 'Sound · Retrieve audio'
  const rest = name.startsWith('mcp__solus__') ? name.slice('mcp__solus__'.length) : name.startsWith('mcp__') ? name.slice('mcp__'.length) : null
  if (!rest) return null
  const split = rest.indexOf('__')
  if (split <= 0 || split + 2 >= rest.length) return null
  return `${rest.slice(0, split)} · ${rest.slice(split + 2)}`
}

const INTEGRATION_AGENT_TOOLS = new Set(['list_integration_resources', 'read_integration_resource', 'watch_integration_resource', 'connect_integration', 'solus_mcp_server_add', 'solus_mcp_servers_read', 'solus_mcp_server_update'])

const integrationInputSchema = z.object({
  server: z.string().optional(),
  uri: z.string().optional(),
  watching: z.boolean().optional(),
  service: z.string().optional(),
  custom: z.boolean().optional(),
  name: z.string().optional(),
})

const scopeSchema = z.enum(['project', 'all_projects'])

const mcpServerInputSchema = z.object({
  name: z.string().optional(),
  scope: scopeSchema.optional(),
  server: z.object({ enabled: z.boolean().optional(), move_to: scopeSchema.optional(), url: z.string().optional(), command: z.string().optional() }).nullable().optional(),
})

function mcpServerInput(input: string | null | undefined): z.infer<typeof mcpServerInputSchema> {
  try {
    return (input && mcpServerInputSchema.safeParse(JSON.parse(input)).data) || {}
  } catch {
    return {}
  }
}

function readServersLabel(input: string | null | undefined): string {
  return mcpServerInput(input).scope === 'all_projects' ? 'Read the MCP servers of all projects' : 'Read the MCP servers of the project'
}

function updateServerLabel(input: string | null | undefined): string {
  const { name, scope, server } = mcpServerInput(input)
  const where = scope === 'all_projects' ? 'all projects' : 'the project'
  if (!name) return 'Change an MCP server'
  if (server === null) return `Remove ${name} from ${where}`
  if (server?.move_to) return server.move_to === 'all_projects' ? `Make ${name} available in all projects` : `Limit ${name} to the project`
  if (server && server.url === undefined && server.command === undefined && server.enabled !== undefined) return `Turn ${name} ${server.enabled ? 'on' : 'off'} in the project`
  return `Set ${name} for ${where}`
}

function integrationInput(input: string | null | undefined): z.infer<typeof integrationInputSchema> {
  if (!input) return {}
  try {
    return integrationInputSchema.safeParse(JSON.parse(input)).data ?? {}
  } catch {
    return {}
  }
}

export function integrationAgentToolLabel(name: string, input?: string | null): string | null {
  const bare = solusAgentToolName(name) ?? (name.startsWith('mcp__solus__') ? name.slice('mcp__solus__'.length) : name)
  if (!INTEGRATION_AGENT_TOOLS.has(bare)) return null
  const { server, uri, watching, service, custom, name: serverName } = integrationInput(input)
  const onServer = (action: string) => (server ? `${server} · ${action}` : action[0].toUpperCase() + action.slice(1))
  switch (bare) {
    case 'list_integration_resources':
      return onServer('list resources')
    case 'read_integration_resource':
      return onServer(uri ? `read ${uri}` : 'read resource')
    case 'watch_integration_resource':
      return onServer(`${watching === false ? 'stop watching' : 'watch'} ${uri ?? 'resource'}`)
    case 'solus_mcp_server_add':
      return `Add ${serverName ?? 'an MCP server'} for every agent`
    case 'solus_mcp_servers_read':
      return readServersLabel(input)
    case 'solus_mcp_server_update':
      return updateServerLabel(input)
    default:
      return service ? `Connect ${service}` : custom ? 'Connect a server' : 'Connect a service'
  }
}

export function toolServerName(name: string, input?: string | null): string | null {
  if (integrationAgentToolLabel(name)) return integrationInput(input).server ?? null
  const label = mcpToolLabel(name)
  return label ? label.slice(0, label.indexOf(' · ')) : null
}
