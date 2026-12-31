import type { Project } from '@solus/contracts/projects'
import type { Integration, IntegrationAuthChoice, IntegrationLaunch } from '@solus/contracts/integration-types'
import { projectServerOf, sameTarget, servesProject } from '@solus/contracts/integrations/project-server'
import type { ProjectMcpServer } from '@solus/contracts/shared-projects'
import { ownerKeyOf, type Actor } from '../admission/actor'
import { getHostId } from '../admission/auth'
import { ANY_ORGANIZATION, recordScopeOf } from '../admission/principal'
import { listProjects, onProjectsChanged } from '../data/projects/projects'
import { projectSetupOf } from '../data/projects/project-setup'
import { isSharedProjectUnread, onSharedProjectsChanged } from '../data/shared-projects/copies'
import { createLogger } from '../logger'
import { errorText } from './upstream-session'
import { mayRunCommands } from './command-admission'
import type { IntegrationGateway } from './gateway'
import type { IntegrationWrites } from './integration-create'
import type { IntegrationStore } from './integration-store'

const log = createLogger('integrations', 'project-servers.ts')

export interface ProjectServersDeps {
  store: Pick<IntegrationStore, 'list' | 'projectServerName' | 'linkProjectServer'>
  writes: Pick<IntegrationWrites, 'addServer' | 'addCommand' | 'changeProjectAddress' | 'changeCommand' | 'changeServer' | 'remove'>
}

let deps: ProjectServersDeps | null = null

export function installProjectServers(next: ProjectServersDeps | null): void {
  deps = next
}

const syncs = new Map<string, Promise<Integration[]>>()
const asked = new Set<string>()

export function syncProjectServers(actor: Actor, project: Project): Promise<Integration[]> {
  const owner = ownerKeyOf(actor)
  const current = deps
  if (!current || owner === null) return Promise.resolve([])
  const key = `${owner}\u0000${project.id}`
  let running = syncs.get(key)
  if (!running) {
    running = sync(current, actor, owner, project)
      .catch((error) => {
        log.warn('project_servers_sync_failed', { projectId: project.id, error: errorText(error) })
        return []
      })
      .finally(() => syncs.delete(key))
    syncs.set(key, running)
  }
  return running
}

const LIST_WAIT_MS = 3_000

export async function syncAllProjectServers(actor: Actor): Promise<void> {
  const current = deps
  const owner = ownerKeyOf(actor)
  if (!current || owner === null) return
  const scope = recordScopeOf(actor.principal)
  const linkedProjectIds = new Set(current.store.list(scope, owner)
    .filter((integration) => integration.projectId !== undefined && current.store.projectServerName(integration.id) !== null)
    .map((integration) => integration.projectId))
  const hostId = getHostId()
  const all = listProjects(scope).then((projects) => Promise.all(projects
    .filter((project) => project.roots.some((root) => root.hostId === hostId))
    .filter((project) => (projectSetupOf(project)?.mcpServers.length ?? 0) > 0 || linkedProjectIds.has(project.id))
    .map((project) => syncProjectServers(actor, project))))
    .catch((error) => log.warn('project_servers_list_sync_failed', { error: errorText(error) }))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, LIST_WAIT_MS) })
  try {
    await Promise.race([all, late])
  } finally {
    clearTimeout(timer)
  }
}

export function onProjectServersChanged(listener: () => void): () => void {
  let declared: string | null = null
  let reading = Promise.resolve()
  const check = () => {
    reading = reading.then(async () => {
      const hostId = getHostId()
      const next = JSON.stringify((await listProjects(ANY_ORGANIZATION)).flatMap((project) => {
        const servers = projectSetupOf(project)?.mcpServers ?? []
        const pathsHere = project.roots.filter((root) => root.hostId === hostId).map((root) => root.path)
        return servers.length > 0 && pathsHere.length > 0 ? [[project.id, pathsHere, servers]] : []
      }))
      if (next === declared) return
      declared = next
      listener()
    }).catch((error) => log.warn('project_servers_change_check_failed', { error: errorText(error) }))
  }
  const stops = [onProjectsChanged(check), onSharedProjectsChanged(check)]
  return () => { for (const stop of stops) stop() }
}

async function sync(deps: ProjectServersDeps, actor: Actor, owner: string, project: Project): Promise<Integration[]> {
  const sharedProjectId = project.details?.sharedProjectId
  if (sharedProjectId && isSharedProjectUnread(sharedProjectId)) return []
  const servers = projectSetupOf(project)?.mcpServers ?? []
  const integrations = deps.store.list(recordScopeOf(actor.principal), owner)
  const own = integrations.filter((integration) => integration.projectId === project.id)
  const linked = new Map<string, Integration>()
  for (const integration of own) {
    const name = deps.store.projectServerName(integration.id)
    if (name !== null) linked.set(name.toLowerCase(), integration)
  }
  const others = own.filter((integration) => deps.store.projectServerName(integration.id) === null)
  const wanted = new Set(servers.map((server) => server.name.toLowerCase()))
  const added = servers.filter(({ name }) => !linked.has(name.toLowerCase()) && !others.some((other) => other.name.toLowerCase() === name.toLowerCase()))
  for (const [name, integration] of linked) {
    if (wanted.has(name)) continue
    const held = projectServerOf(integration)
    const renamed = held && added.find((server) => !linked.has(server.name.toLowerCase()) && server.kind === held.kind && sameTarget(server, held))
    if (renamed) {
      linked.delete(name)
      linked.set(renamed.name.toLowerCase(), integration)
      continue
    }
    await deps.writes.remove(integration, actor.principal)
    log.info('project_server_removed', { projectId: project.id, integrationId: integration.id })
  }
  const kept = await Promise.all(servers.map(async (server) => {
    try {
      if (others.some((integration) => integration.name.toLowerCase() === server.name.toLowerCase())) return null
      const existing = linked.get(server.name.toLowerCase())
      const forAllProjects = existing ? undefined : integrations.find((integration) => servesProject(integration, server))
      return forAllProjects ?? await keep(deps, actor, owner, project, server, existing)
    } catch (error) {
      log.warn('project_server_failed', { projectId: project.id, server: server.name, error: errorText(error) })
      return null
    }
  }))
  return kept.filter((integration): integration is Integration => integration !== null)
}

async function keep(deps: ProjectServersDeps, actor: Actor, owner: string, project: Project, server: ProjectMcpServer, existing: Integration | undefined): Promise<Integration | null> {
  const place = { projectId: project.id, projectName: project.name }
  let current = existing
  if (current && current.kind !== (server.kind === 'url' ? 'mcp' : 'stdio')) {
    await deps.writes.remove(current, actor.principal)
    current = undefined
  }
  if (current && deps.store.projectServerName(current.id) !== server.name) {
    current = deps.writes.changeServer(current, { name: server.name }, actor.principal)
    deps.store.linkProjectServer(current.id, server.name)
    log.info('project_server_renamed', { projectId: project.id, integrationId: current.id })
  }
  return server.kind === 'url'
    ? keepUrlServer(deps, actor, owner, place, server, current)
    : keepCommandServer(deps, actor, owner, project, place, server, current)
}

async function keepUrlServer(deps: ProjectServersDeps, actor: Actor, owner: string, place: { projectId: string; projectName: string }, server: Extract<ProjectMcpServer, { kind: 'url' }>, current: Integration | undefined): Promise<Integration> {
  const headers: IntegrationAuthChoice | undefined = server.variables.length ? { kind: 'headers', names: server.variables } : undefined
  if (!current) return linked(deps, await deps.writes.addServer(actor.principal, owner, { name: server.name, url: server.url, auth: headers }, place), server)
  if (current.url === server.url && sameNames(current.auth.kind === 'headers' ? current.auth.names : [], server.variables)) return current
  return deps.writes.changeProjectAddress(current, server.url, headers ?? (current.auth.kind === 'headers' ? { kind: 'automatic' } : undefined), actor.principal)
}

function keepCommandServer(deps: ProjectServersDeps, actor: Actor, owner: string, project: Project, place: { projectId: string; projectName: string }, server: Extract<ProjectMcpServer, { kind: 'command' }>, current: Integration | undefined): Integration | null | Promise<Integration> {
  const { principal } = actor
  if (!mayRunCommands(principal)) {
    log.info('project_command_not_allowed', { projectId: project.id, server: server.name })
    return null
  }
  const hostId = getHostId()
  const cwd = project.roots.find((root) => root.hostId === hostId)?.path
  const launch: IntegrationLaunch = cwd ? { command: server.command, args: server.args, cwd } : { command: server.command, args: server.args }
  if (!current) return linked(deps, deps.writes.addCommand(principal, owner, { name: server.name, launch, envNames: server.variables }, { project: place }), server)
  const sameLaunch = current.launch?.command === launch.command && sameNames(current.launch.args, launch.args, true) && current.launch.cwd === launch.cwd
  const sameEnv = sameNames(current.auth.kind === 'env' ? current.auth.names : [], server.variables)
  if (sameLaunch && sameEnv) return current
  return deps.writes.changeCommand(current, { launch: sameLaunch ? undefined : launch, envNames: sameEnv ? undefined : server.variables }, principal)
}

function linked(deps: ProjectServersDeps, integration: Integration, server: ProjectMcpServer): Integration {
  deps.store.linkProjectServer(integration.id, server.name)
  log.info('project_server_added', { integrationId: integration.id, kind: server.kind })
  return integration
}

function sameNames(left: readonly string[], right: readonly string[], ordered = false): boolean {
  if (left.length !== right.length) return false
  const sort = (names: readonly string[]) => ordered ? [...names] : [...names].sort()
  const sortedRight = sort(right)
  return sort(left).every((name, index) => name === sortedRight[index])
}

export async function askForProjectServers(
  gateway: Pick<IntegrationGateway, 'store' | 'connectionStatus' | 'askToConnect'>,
  servers: readonly Integration[],
  projectId: string,
  personKey: string | null,
  sessionId: string,
): Promise<void> {
  for (const integration of servers) {
    if ((integration.offInProjects ?? []).includes(projectId)) continue
    const key = `${sessionId}\u0000${integration.id}`
    if (asked.has(key)) continue
    const needsApproval = gateway.store.needsCommandApproval?.(integration) ?? false
    const report = needsApproval ? null : await gateway.connectionStatus(integration.id, personKey)
    if (report && (report.status === 'connected' || !report.signInRequired)) continue
    asked.add(key)
    gateway.askToConnect(integration, sessionId)
    log.info('project_server_asked', { sessionId, integrationId: integration.id, reason: needsApproval ? 'approval' : 'sign-in' })
  }
}
