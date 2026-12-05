import type { Codebase } from '@solus/contracts/codebases'
import type { Integration, IntegrationAuthChoice, IntegrationLaunch } from '@solus/contracts/integration-types'
import type { ProjectMcpServer } from '@solus/contracts/shared-projects'
import { ownerKeyOf, type Actor } from '../admission/actor'
import { getInstallationId } from '../admission/auth'
import { ANY_ORGANIZATION, recordScopeOf } from '../admission/principal'
import { listCodebases, onCodebasesChanged } from '../data/codebases/codebases'
import { projectSetupOf } from '../data/codebases/project-setup'
import { onSharedProjectsChanged } from '../data/shared-projects/copies'
import { createLogger } from '../logger'
import { errorText } from './upstream-session'
import { mayRunCommands } from './command-admission'
import type { IntegrationGateway } from './gateway'
import type { IntegrationWrites } from './integration-create'
import type { IntegrationStore } from './integration-store'

const log = createLogger('integrations', 'project-servers.ts')

export interface ProjectServersDeps {
  store: Pick<IntegrationStore, 'list' | 'projectServerName' | 'linkProjectServer'>
  writes: Pick<IntegrationWrites, 'addServer' | 'addCommand' | 'changeAddress' | 'changeCommand' | 'remove'>
}

let deps: ProjectServersDeps | null = null

export function installProjectServers(next: ProjectServersDeps | null): void {
  deps = next
}

const syncs = new Map<string, Promise<Integration[]>>()
const asked = new Set<string>()

export function syncProjectServers(actor: Actor, codebase: Codebase): Promise<Integration[]> {
  const owner = ownerKeyOf(actor)
  const current = deps
  if (!current || owner === null) return Promise.resolve([])
  const key = `${owner}\u0000${codebase.id}`
  let running = syncs.get(key)
  if (!running) {
    running = sync(current, actor, owner, codebase)
      .catch((error) => {
        log.warn('project_servers_sync_failed', { codebaseId: codebase.id, error: errorText(error) })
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
  const linkedCodebaseIds = new Set(current.store.list(scope, owner)
    .filter((integration) => integration.codebaseId !== undefined && current.store.projectServerName(integration.id) !== null)
    .map((integration) => integration.codebaseId))
  const installationId = getInstallationId()
  const all = listCodebases(scope).then((codebases) => Promise.all(codebases
    .filter((codebase) => codebase.roots.some((root) => root.installationId === installationId))
    .filter((codebase) => (projectSetupOf(codebase)?.mcpServers.length ?? 0) > 0 || linkedCodebaseIds.has(codebase.id))
    .map((codebase) => syncProjectServers(actor, codebase))))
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
      const installationId = getInstallationId()
      const next = JSON.stringify((await listCodebases(ANY_ORGANIZATION)).flatMap((codebase) => {
        const servers = projectSetupOf(codebase)?.mcpServers ?? []
        const pathsHere = codebase.roots.filter((root) => root.installationId === installationId).map((root) => root.path)
        return servers.length > 0 && pathsHere.length > 0 ? [[codebase.id, pathsHere, servers]] : []
      }))
      if (next === declared) return
      declared = next
      listener()
    }).catch((error) => log.warn('project_servers_change_check_failed', { error: errorText(error) }))
  }
  const stops = [onCodebasesChanged(check), onSharedProjectsChanged(check)]
  return () => { for (const stop of stops) stop() }
}

async function sync(deps: ProjectServersDeps, actor: Actor, owner: string, codebase: Codebase): Promise<Integration[]> {
  const servers = projectSetupOf(codebase)?.mcpServers ?? []
  const own = deps.store.list(recordScopeOf(actor.principal), owner).filter((integration) => integration.codebaseId === codebase.id)
  const linked = new Map<string, Integration>()
  for (const integration of own) {
    const name = deps.store.projectServerName(integration.id)
    if (name !== null) linked.set(name.toLowerCase(), integration)
  }
  const wanted = new Set(servers.map((server) => server.name.toLowerCase()))
  for (const [name, integration] of linked) {
    if (wanted.has(name)) continue
    await deps.writes.remove(integration, actor.principal)
    log.info('project_server_removed', { codebaseId: codebase.id, integrationId: integration.id })
  }
  const others = own.filter((integration) => deps.store.projectServerName(integration.id) === null)
  const kept = await Promise.all(servers.map(async (server) => {
    try {
      if (others.some((integration) => integration.name.toLowerCase() === server.name.toLowerCase())) return null
      return await keep(deps, actor, owner, codebase, server, linked.get(server.name.toLowerCase()))
    } catch (error) {
      log.warn('project_server_failed', { codebaseId: codebase.id, server: server.name, error: errorText(error) })
      return null
    }
  }))
  return kept.filter((integration): integration is Integration => integration !== null)
}

async function keep(deps: ProjectServersDeps, actor: Actor, owner: string, codebase: Codebase, server: ProjectMcpServer, existing: Integration | undefined): Promise<Integration | null> {
  const place = { codebaseId: codebase.id, codebaseName: codebase.name }
  let current = existing
  if (current && current.kind !== (server.kind === 'url' ? 'mcp' : 'stdio')) {
    await deps.writes.remove(current, actor.principal)
    current = undefined
  }
  return server.kind === 'url'
    ? keepUrlServer(deps, actor, owner, place, server, current)
    : keepCommandServer(deps, actor, owner, codebase, place, server, current)
}

async function keepUrlServer(deps: ProjectServersDeps, actor: Actor, owner: string, place: { codebaseId: string; codebaseName: string }, server: Extract<ProjectMcpServer, { kind: 'url' }>, current: Integration | undefined): Promise<Integration> {
  const headers: IntegrationAuthChoice | undefined = server.variables.length ? { kind: 'headers', names: server.variables } : undefined
  if (!current) return linked(deps, await deps.writes.addServer(actor.principal, owner, { name: server.name, url: server.url, auth: headers }, place), server)
  if (current.url === server.url && sameNames(current.auth.kind === 'headers' ? current.auth.names : [], server.variables)) return current
  return deps.writes.changeAddress(current, server.url, headers ?? { kind: 'automatic' }, actor.principal)
}

function keepCommandServer(deps: ProjectServersDeps, actor: Actor, owner: string, codebase: Codebase, place: { codebaseId: string; codebaseName: string }, server: Extract<ProjectMcpServer, { kind: 'command' }>, current: Integration | undefined): Integration | null | Promise<Integration> {
  const { principal } = actor
  if (!mayRunCommands(principal)) {
    log.info('project_command_not_allowed', { codebaseId: codebase.id, server: server.name })
    return null
  }
  const installationId = getInstallationId()
  const cwd = codebase.roots.find((root) => root.installationId === installationId)?.path
  const launch: IntegrationLaunch = cwd ? { command: server.command, args: server.args, cwd } : { command: server.command, args: server.args }
  if (!current) return linked(deps, deps.writes.addCommand(principal, owner, { name: server.name, launch, envNames: server.variables }, { codebase: place }), server)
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
  codebaseId: string,
  personKey: string | null,
  sessionId: string,
): Promise<void> {
  for (const integration of servers) {
    if ((integration.offInCodebases ?? []).includes(codebaseId)) continue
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
