import { PROJECT_MCP_SERVERS_MAX, projectMcpServerSchema, type ProjectMcpServer } from '@solus/contracts/shared-projects'
import type { CatalogEntry, FoundServer, Integration } from '@solus/contracts/integration-types'
import { splitCommandLine } from '@solus/contracts/integrations/command-line'
import { suggestedCommandName } from '@solus/contracts/integrations/command-server'
import { isSameAddressOrigin, PROJECT_SERVER_NAME_MAX, projectServerName, projectServerOf, sameTarget, serverTarget } from '@solus/contracts/integrations/project-server'
import { isForAllProjects } from '@solus/client-core/mcp-scope'
import { readServerSource } from '@solus/contracts/integrations/server-source'

export type ServerCheck = { server: ProjectMcpServer } | { problem: string }

const LAUNCHER = /^(npx|bunx|pnpx|uvx|pipx|docker|node|python3?|deno|bun|uv)\s/
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

function looksLikeCommand(text: string): boolean {
  return LAUNCHER.test(text) || /^["{]/.test(text) || (/\s/.test(text) && /(^|\s)[-/@~.]/.test(text))
}

export function typedServer(text: string): ServerCheck | null {
  const source = readServerSource(text)
  if (source.kind === 'empty') return null
  if (source.kind === 'invalid') return { problem: source.reason }
  if (source.kind === 'url') {
    if (source.clientId) return { problem: 'A project cannot keep an OAuth client ID. Add this server on the MCP servers page.' }
    if (!URL.canParse(source.url)) return { problem: 'Type the full address, such as https://mcp.example.com/mcp.' }
    return { server: { kind: 'url', name: source.name ?? new URL(source.url).host, url: source.url, variables: source.headers.map((header) => header.name) } }
  }
  if (!looksLikeCommand(text.trim())) return null
  const split = splitCommandLine(source.line)
  if (!split.ok) return { problem: split.reason }
  const { command, args } = split.launch
  return { server: { kind: 'command', name: source.name ?? suggestedCommandName(split.launch), command, args, variables: source.env.map((variable) => variable.name) } }
}

export function catalogServer(entry: CatalogEntry): ProjectMcpServer {
  return { kind: 'url', name: entry.name, url: entry.url, variables: [] }
}

export function foundServer(found: FoundServer): ProjectMcpServer | null {
  const transport = found.transport
  if (!transport || found.unsupported || transport.kind === 'sse') return null
  return transport.kind === 'http'
    ? { kind: 'url', name: found.name, url: transport.url, variables: transport.headerNames }
    : { kind: 'command', name: found.name, command: transport.command, args: transport.args, variables: transport.envNames }
}

export interface YourServer {
  integration: Integration
  server: ProjectMcpServer | null
  detail: string
  isReusable: boolean
}

export interface YourServers {
  here: YourServer[]
  elsewhere: YourServer[]
}

export function yourServers(
  integrations: readonly Integration[],
  projectId: string | null,
  held: readonly ProjectMcpServer[],
  isConnected: (integration: Integration) => boolean,
): YourServers {
  const here: YourServer[] = []
  const elsewhere: YourServer[] = []
  for (const integration of [...integrations].sort((left, right) => left.name.localeCompare(right.name))) {
    const isOfProject = projectId !== null && integration.projectId === projectId
    if (isOfProject && integration.projectServer) continue
    const server = projectServerOf(integration)
    const target = server ? serverTarget(server) : 'Built into Solus'
    if (isForAllProjects(integration) || isOfProject) here.push({ integration, server, detail: target, isReusable: !!server })
    else if (server && !isHeld(server, held)) {
      elsewhere.push({ integration, server, detail: `${integration.projectName ?? integration.folderName ?? 'A different project'} · ${target}`, isReusable: server.kind === 'url' && isConnected(integration) })
    }
  }
  const shown = [...here, ...elsewhere.filter(({ isReusable }) => isReusable)].flatMap(({ server }) => server ?? [])
  return {
    here,
    elsewhere: elsewhere.filter(({ server, isReusable }) => {
      if (isReusable) return true
      if (!server || isHeld(server, shown)) return false
      shown.push(server)
      return true
    }),
  }
}

export function isHeld(server: ProjectMcpServer, held: readonly ProjectMcpServer[]): boolean {
  return held.some((other) => sameTarget(other, server))
}

function freeName(name: string, held: readonly ProjectMcpServer[]): string {
  const taken = new Set(held.map((server) => server.name.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  for (let number = 2; ; number++) {
    const next = `${name.slice(0, PROJECT_SERVER_NAME_MAX - 4)} ${number}`
    if (!taken.has(next.toLowerCase())) return next
  }
}

export function addableServer(server: ProjectMcpServer, held: readonly ProjectMcpServer[], yours: readonly ProjectMcpServer[]): ServerCheck {
  const others = yours.filter((other) => sameTarget(other, server))
  return checkedServer({ ...server, name: freeName(projectServerName(server.name), [...held, ...others]) }, held)
}

export function serverClash(server: ProjectMcpServer, held: readonly ProjectMcpServer[]): { field: 'name' | 'target'; reason: string } | null {
  if (isHeld(server, held)) return { field: 'target', reason: 'This project has that server already.' }
  return held.some((other) => other.name.toLowerCase() === server.name.toLowerCase())
    ? { field: 'name', reason: `This project has a different server named ${server.name}.` }
    : null
}

export function checkedServer(server: ProjectMcpServer, held: readonly ProjectMcpServer[]): ServerCheck {
  const clash = serverClash(server, held)
  if (clash) return { problem: clash.reason }
  if (held.length >= PROJECT_MCP_SERVERS_MAX) return { problem: `A project can have ${PROJECT_MCP_SERVERS_MAX} MCP servers. Remove one first.` }
  const refused = server.variables.find((name) => !VARIABLE_NAME.test(name))
  if (refused) return { problem: `A project cannot keep the name ${refused}. Use letters, digits, and underscores.` }
  const parsed = projectMcpServerSchema.safeParse(server)
  return parsed.success ? { server: parsed.data } : { problem: 'A project cannot keep this server. Look at its address or its command.' }
}

export function isSameServer(left: ProjectMcpServer, right: ProjectMcpServer): boolean {
  return left.kind === right.kind && left.name === right.name && serverTarget(left) === serverTarget(right)
    && left.variables.join() === right.variables.join()
}

export function editedServers(previous: ProjectMcpServer, server: ProjectMcpServer, held: readonly ProjectMcpServer[]): { servers: ProjectMcpServer[] } | { problem: string } {
  const index = held.findIndex((each) => isSameServer(each, previous))
  if (index < 0) return { problem: `${previous.name} changed while you edited it. Cancel, then open it again.` }
  const check = checkedServer(server, held.filter((_, other) => other !== index))
  return 'problem' in check ? check : { servers: held.with(index, check.server) }
}

export function serverEditNote(previous: ProjectMcpServer, server: ProjectMcpServer): string | null {
  if (previous.kind === 'url' && server.kind === 'url') {
    return URL.canParse(server.url) && !isSameAddressOrigin(previous.url, server.url) ? 'This is a different host, so each person signs in again.' : null
  }
  if (serverTarget(previous) === serverTarget(server)) return null
  return previous.name.toLowerCase() === server.name.toLowerCase()
    ? 'Each person approves the changed command before it starts. Saved values stay.'
    : 'A new name with a changed command makes a new server. Each person approves it and enters its values again.'
}
