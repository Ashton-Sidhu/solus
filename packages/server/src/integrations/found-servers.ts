import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import type {
  ConfigFileKind,
  FoundFile,
  FoundPlace,
  FoundServer,
  FoundServerList,
  FoundTransport,
  Integration,
  IntegrationFoundAddRequest,
  IntegrationFoundAddResult,
  IntegrationFoundChangeRequest,
  IntegrationFoundChangeResult,
  IntegrationFoundListRequest,
  IntegrationFoundTestRequest,
  IntegrationFoundTestResult,
  IntegrationLaunch,
} from '@solus/contracts/integration-types'
import { integrationHeaderNamesSchema, integrationUrlSchema } from '@solus/contracts/integration-types'
import { recordScopeOf, type Principal } from '../admission/principal'
import { getCliPath } from '../cli-env'
import { createLogger } from '../logger'
import { isInsideRoot } from '../paths'
import { resolveHomePath } from '../platform/paths'
import { resolveProjectKey, resolveProjectRoot } from '../project-config/project-config'
import { foundUnsupportedText } from '@solus/contracts/integrations/found-server-labels'
import { COMMAND_CHANGE_REFUSAL, HOST_REFERENCE_REFUSAL, mayRunCommands } from './command-admission'
import type { IntegrationConnections } from './connections'
import { codexServers } from './found/codex-servers'
import { readConfigFile } from './found/config-file'
import { ConfigWrites, canChange } from './found/config-writes'
import { testFoundServer } from './found/found-test'
import { NO_SECRETS, type ConfigEntry, type EntrySecrets } from './found/config-entry'
import { jsonServers, parseJsonConfig, serverTableOf, type JsonConfig } from './found/json-servers'
import { probeForWrite, type IntegrationWrites } from './integration-create'
import type { IntegrationStore } from './integration-store'
import { sameLocalAddress, type LocalMcpServers, type RunningMcpServer } from './local-servers'
import { stdioServerAddress } from './stdio-process'
import { isChat } from '@solus/contracts/chat'
import { sameServerAddress } from './cli-skips'
import type { HostCredentialReference } from './host-credentials'

const log = createLogger('integrations', 'found-servers.ts')

const MAX_CONFIG_FILE_BYTES = 1024 * 1024
const MAX_CLAUDE_JSON_BYTES = 8 * 1024 * 1024
const LIST_CACHE_MS = 10_000
const LIST_CACHE_ENTRIES = 16

export interface FoundServersDeps {
  store: IntegrationStore
  writes: Pick<IntegrationWrites, 'addServer' | 'addCommand' | 'changeCommand' | 'changeServer'>
  connections: Pick<IntegrationConnections, 'submitEnvironment' | 'submitKey' | 'importHeaderValues' | 'environmentFor'>
  codexLayers?: (cwd: string | null) => Promise<unknown[]>
  local?: Pick<LocalMcpServers, 'runningNow'>
  configWrites?: ConfigWrites
  home?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  now?: () => number
}

interface ConfigFileSpot {
  file: ConfigFileKind
  path: string
  folder: string
  maxBytes: number
}

interface FileRead {
  entries: ConfigEntry[]
  files: FoundFile[]
}

interface ClaudeProjectLists {
  disabledMcpServers: readonly string[]
  disabledMcpjsonServers: readonly string[]
}

interface MergedEntry {
  key: string
  first: ConfigEntry
  places: ConfigEntry['place'][]
  transport: FoundTransport | null
  expands: boolean
  valuesInFile: Set<string>
  secrets: EntrySecrets
  hostReferences: Map<string, string>
  oauthClientId?: string
}

class FoundServersCaller<Owner extends string | null = string | null> {
  readonly isHostAdmin: boolean
  readonly projectRoot: string | null
  private listed: Integration[] | null = null

  constructor(private readonly store: IntegrationStore, readonly principal: Principal, readonly ownerKey: Owner, projectPath: string | undefined) {
    this.isHostAdmin = mayRunCommands(principal)
    this.projectRoot = projectPath && !isChat(projectPath) ? resolveProjectRoot(resolveHomePath(projectPath)) : null
  }

  get cacheKey(): string {
    return `${this.isHostAdmin ? 'user' : 'project'}\u0000${this.projectRoot ?? ''}`
  }

  get integrations(): Integration[] {
    return (this.listed ??= this.store.list(recordScopeOf(this.principal), this.ownerKey))
  }
}

export class FoundServers {
  private readonly cache = new Map<string, { at: number; read: FileRead }>()

  constructor(private readonly deps: FoundServersDeps) {}

  async list(principal: Principal, ownerKey: string | null, request: IntegrationFoundListRequest): Promise<FoundServerList> {
    const caller = new FoundServersCaller(this.deps.store, principal, ownerKey, request.projectPath)
    const [read, local] = await Promise.all([this.cachedRead(caller, request.refresh === true), this.deps.local?.runningNow()])
    const servers = this.foundServers(read.entries, caller).map(({ server }) => server)
    const mayChange = caller.isHostAdmin
    if (!local) return { servers, files: read.files, mayChange }
    return { servers: withRunning(servers, local.servers, caller.integrations), files: read.files, portScan: local.portScan, mayChange }
  }

  async test(principal: Principal, request: IntegrationFoundTestRequest): Promise<IntegrationFoundTestResult> {
    const caller = new FoundServersCaller(this.deps.store, principal, null, request.projectPath)
    const found = await this.freshEntry(caller, request)
    if (found) {
      const { server, merged } = found
      if (server.state === 'unsupported' || !merged.transport) throw new Error(`${server.name} cannot be tested. ${foundUnsupportedText(server.unsupported ?? 'invalid')}`)
      if (merged.hostReferences.size && !caller.isHostAdmin) throw new Error(HOST_REFERENCE_REFUSAL)
      const tools = await testFoundServer(merged.transport, merged.secrets, server.projectOnly && caller.projectRoot ? caller.projectRoot : '~', [...merged.hostReferences], this.deps.env)
      log.info('integration_found_tested', { tools: tools.length, files: server.foundIn.map((place) => place.kind === 'file' ? place.file : 'port') })
      return { kind: 'tools', tools }
    }
    const running = (await this.deps.local?.runningNow())?.servers ?? []
    const server = running.map((entry) => portServer(entry, caller.integrations)).find((candidate) => candidate.foundId === request.foundId)
    if (!server || server.fingerprint !== request.fingerprint || server.transport?.kind !== 'http') return { kind: 'found-changed' }
    return { kind: 'tools', tools: await testFoundServer(server.transport, NO_SECRETS, '~') }
  }

  async change(principal: Principal, request: IntegrationFoundChangeRequest): Promise<IntegrationFoundChangeResult> {
    const caller = new FoundServersCaller(this.deps.store, principal, null, request.projectPath)
    const found = await this.freshEntry(caller, request)
    const target = request.place
    const place = found?.server.foundIn.find((each): each is FoundPlace => each.kind === 'file' && each.file === target.file && each.path === target.path && each.name === target.name)
    if (!place) return { kind: 'found-changed' }
    const writes = this.deps.configWrites ?? new ConfigWrites()
    await writes.apply(place, request.change, { projectRoot: caller.projectRoot, claudeJsonPath: this.userFiles()[0]!.path, home: this.home() })
    this.cache.clear()
    log.info('integration_found_changed', { file: place.file, scope: place.scope, change: request.change })
    return { kind: 'saved' }
  }

  private async freshEntry(caller: FoundServersCaller, request: { foundId: string; fingerprint: string }): Promise<{ server: FoundServer; merged: MergedEntry } | null> {
    const read = await this.readFiles(caller)
    this.cache.delete(caller.cacheKey)
    const found = this.foundServers(read.entries, caller).find(({ server }) => server.foundId === request.foundId)
    return found && found.server.fingerprint === request.fingerprint ? found : null
  }

  private async addRunning(caller: FoundServersCaller<string>, request: IntegrationFoundAddRequest): Promise<IntegrationFoundAddResult> {
    const running = (await this.deps.local?.runningNow())?.servers ?? []
    const server = running.map((entry) => portServer(entry, caller.integrations)).find((candidate) => candidate.foundId === request.foundId)
    if (!server || server.fingerprint !== request.fingerprint || server.transport?.kind !== 'http') return { kind: 'found-changed' }
    if (server.state === 'added') throw new Error(`${server.name} is already added.`)
    const integration = await this.deps.writes.addServer(caller.principal, caller.ownerKey, { name: server.name, url: server.transport.url })
    log.info('integration_found_added', { integrationId: integration.id, files: [], port: true, project: false, changed: false, copiedValues: 0 })
    return { kind: 'saved', integration }
  }

  async add(principal: Principal, ownerKey: string, request: IntegrationFoundAddRequest): Promise<IntegrationFoundAddResult> {
    const caller = new FoundServersCaller(this.deps.store, principal, ownerKey, request.projectPath)
    const read = await this.readFiles(caller)
    this.cache.delete(caller.cacheKey)
    const found = this.foundServers(read.entries, caller).find(({ server }) => server.foundId === request.foundId)
    if (!found) return this.addRunning(caller, request)
    if (found.server.fingerprint !== request.fingerprint) return { kind: 'found-changed' }
    const { server, merged } = found
    if (server.state === 'added') throw new Error(`${server.name} is already added.`)
    if (server.unsupported === 'not-allowed') throw new Error(merged.hostReferences.size ? HOST_REFERENCE_REFUSAL : COMMAND_CHANGE_REFUSAL)
    if (server.state === 'unsupported' || !server.transport) throw new Error(`${server.name} cannot be added. ${foundUnsupportedText(server.unsupported ?? 'invalid')}`)
    const existing = caller.integrations.find((integration) => integration.id === server.integrationId) ?? null
    const projectPath = server.projectOnly ? caller.projectRoot ?? undefined : undefined
    const references = [...merged.hostReferences]
    const integration = server.transport.kind === 'stdio'
      ? this.saveCommand(caller, server.name, server.transport, existing, projectPath, references)
      : await this.saveUrl(caller, server.name, server.transport.kind === 'http' ? server.transport.url : '', existing, projectPath, merged.oauthClientId, references, merged.secrets.authorization !== undefined)
    const copied = request.useFileValues ? await this.copyValues(integration, ownerKey, merged.secrets) : 0
    log.info('integration_found_added', { integrationId: integration.id, files: server.foundIn.map((place) => place.kind === 'file' ? place.file : 'port'), project: server.projectOnly, changed: existing !== null, copiedValues: copied })
    const needsValues = integration.auth.kind === 'env' && integration.auth.names.length > 0 && this.deps.connections.environmentFor(integration.id, ownerKey) === null
    return needsValues ? { kind: 'saved', integration, needsValues } : { kind: 'saved', integration }
  }

  private saveCommand(caller: FoundServersCaller<string>, name: string, transport: Extract<FoundTransport, { kind: 'stdio' }>, existing: Integration | null, projectPath: string | undefined, references: HostCredentialReference[]): Integration {
    if (!caller.isHostAdmin) throw new Error(COMMAND_CHANGE_REFUSAL)
    const launch: IntegrationLaunch = { command: transport.command, args: transport.args }
    if (transport.cwd) launch.cwd = transport.cwd
    const envNames = transport.envNames.filter((name) => !references.some(([referenceName]) => name === referenceName))
    if (!existing) return this.deps.writes.addCommand(caller.principal, caller.ownerKey, { name, launch, envNames, projectPath }, { hostReferences: references })
    launch.cwd ??= existing.launch?.cwd
    const names = existing.auth.kind === 'env' ? existing.auth.names : []
    const sameNames = names.length === envNames.length && names.every((envName) => envNames.includes(envName))
    return this.deps.writes.changeCommand(existing, { launch, envNames: sameNames ? undefined : envNames }, caller.principal, references)
  }

  private async saveUrl(caller: FoundServersCaller<string>, name: string, url: string, existing: Integration | null, projectPath: string | undefined, clientId: string | undefined, references: HostCredentialReference[], hasLiteralAuthorization: boolean): Promise<Integration> {
    if (references.length) {
      const names = references.map(([header]) => header)
      if (hasLiteralAuthorization) names.push('authorization')
      if (!integrationUrlSchema.safeParse(url).success || !integrationHeaderNamesSchema.safeParse(names).success) throw new Error('Use a valid MCP address and header names for host environment references.')
      if (!existing) return this.deps.writes.addServer(caller.principal, caller.ownerKey, { name, url, auth: { kind: 'headers', names } }, projectPath ? { projectRoot: projectPath } : undefined, references)
      const probe = await probeForWrite(url, { kind: 'headers', names })
      return this.deps.writes.changeServer(existing, { url, auth: probe.auth, hostReferences: references }, caller.principal)
    }
    if (!existing) return this.deps.writes.addServer(caller.principal, caller.ownerKey, clientId ? { name, url, auth: { kind: 'automatic', client: { clientId } } } : { name, url }, projectPath ? { projectRoot: projectPath } : undefined)
    return this.deps.writes.changeServer(existing, { url, auth: (await probeForWrite(url)).auth }, caller.principal)
  }

  private async copyValues(integration: Integration, ownerKey: string, secrets: EntrySecrets): Promise<number> {
    if (integration.auth.kind === 'env') {
      const names = integration.auth.names
      if (!names.every((name) => secrets.env.has(name))) return 0
      this.deps.connections.submitEnvironment(integration, ownerKey, names.map((name) => ({ name, value: secrets.env.get(name) ?? '' })))
      return names.length
    }
    if (integration.auth.kind === 'headers' && secrets.authorization) {
      this.deps.connections.importHeaderValues(integration, ownerKey, [{ name: 'authorization', value: secrets.authorization }])
      return 1
    }
    if (integration.auth.kind !== 'bearer' || !secrets.authorization) return 0
    try {
      await this.deps.connections.submitKey(integration, ownerKey, secrets.authorization.replace(/^(bearer|basic)\s+/i, ''))
      return 1
    } catch (error) {
      log.warn('integration_found_key_refused', { integrationId: integration.id, error: error instanceof Error ? error.message : String(error) })
      return 0
    }
  }

  private async cachedRead(caller: FoundServersCaller, refresh: boolean): Promise<FileRead> {
    const now = this.now()
    const cached = this.cache.get(caller.cacheKey)
    if (!refresh && cached && now - cached.at < LIST_CACHE_MS) return cached.read
    const read = await this.readFiles(caller)
    const kept: FileRead = { files: read.files, entries: read.entries.map((entry) => ({ ...entry, secrets: NO_SECRETS })) }
    this.cache.delete(caller.cacheKey)
    this.cache.set(caller.cacheKey, { at: now, read: kept })
    while (this.cache.size > LIST_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value ?? '')
    return kept
  }

  private async readFiles(caller: FoundServersCaller): Promise<FileRead> {
    const read: FileRead = { entries: [], files: [] }
    const { projectRoot } = caller
    if (projectRoot) {
      for (const spot of this.projectFiles(projectRoot)) await this.readJsonFile(read, spot, 'project')
    }
    if (caller.isHostAdmin) {
      for (const spot of this.userFiles()) {
        if (spot.file === 'claude-json') await this.readClaudeJson(read, spot, projectRoot)
        else await this.readJsonFile(read, spot, 'user')
      }
    }
    await this.readCodex(read, caller)
    return read
  }

  private async readJsonFile(read: FileRead, spot: ConfigFileSpot, scope: 'user' | 'project'): Promise<void> {
    const config = await this.parsedFile(read, spot, scope)
    if (!config) return
    const entries = jsonServers(serverTableOf(config, spot.file), { kind: 'file', file: spot.file, scope, path: this.displayPath(spot.path), filePath: spot.path })
    read.entries.push(...entries)
    read.files.push({ file: spot.file, scope, path: this.displayPath(spot.path), servers: entries.length })
  }

  private async readClaudeJson(read: FileRead, spot: ConfigFileSpot, projectRoot: string | null): Promise<void> {
    const config = await this.parsedFile(read, spot, 'user')
    if (!config) return
    const path = this.displayPath(spot.path)
    const entries = jsonServers(config.mcpServers, { kind: 'file', file: 'claude-json', scope: 'user', path, filePath: spot.path })
    const project = projectRoot ? config.projects?.[projectRoot] : undefined
    if (project) entries.push(...jsonServers(project.mcpServers, { kind: 'file', file: 'claude-json', scope: 'project', path, filePath: spot.path }))
    if (project) markTurnedOff(read.entries.concat(entries), { disabledMcpServers: project.disabledMcpServers ?? [], disabledMcpjsonServers: project.disabledMcpjsonServers ?? [] })
    read.entries.push(...entries)
    read.files.push({ file: 'claude-json', scope: 'user', path, servers: entries.length })
  }

  private async parsedFile(read: FileRead, spot: ConfigFileSpot, scope: 'user' | 'project'): Promise<JsonConfig | null> {
    const path = this.displayPath(spot.path)
    let file
    try {
      file = await readConfigFile(spot.path, spot.folder, spot.maxBytes)
    } catch {
      file = { kind: 'refused' as const, reason: 'Solus could not read it.' }
    }
    if (file.kind === 'absent') return null
    if (file.kind === 'refused') {
      read.files.push({ file: spot.file, scope, path, servers: 0, problem: file.reason })
      return null
    }
    const parsed = parseJsonConfig(file.text)
    if (!parsed.ok) {
      read.files.push({ file: spot.file, scope, path, servers: 0, problem: parsed.problem })
      return null
    }
    return parsed.config
  }

  private async readCodex(read: FileRead, caller: FoundServersCaller): Promise<void> {
    if (!this.deps.codexLayers || (!caller.isHostAdmin && !caller.projectRoot)) return
    let layers: unknown[]
    try {
      layers = await this.deps.codexLayers(caller.projectRoot)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/ENOENT|not found|not installed/i.test(message)) return
      log.warn('integration_found_codex_unread', { error: message })
      read.files.push({ file: 'codex-config', scope: caller.isHostAdmin ? 'user' : 'project', path: '~/.codex/config.toml', servers: 0, problem: 'Codex did not answer, so its config was not read.' })
      return
    }
    for (const layer of codexServers(layers, (path) => this.displayPath(path))) {
      if (layer.scope === 'user' ? !caller.isHostAdmin : !caller.projectRoot) continue
      read.entries.push(...layer.entries)
      read.files.push({ file: 'codex-config', scope: layer.scope, path: layer.path, servers: layer.entries.length })
    }
  }

  private foundServers(entries: ConfigEntry[], caller: FoundServersCaller): Array<{ server: FoundServer; merged: MergedEntry }> {
    const projectKey = caller.projectRoot ? resolveProjectKey(caller.projectRoot) : null
    return mergeByAddress(entries)
      .map((merged) => ({ merged, server: this.foundServer(merged, caller, projectKey) }))
      .sort((a, b) => listOrder(a.server, b.server))
  }

  private foundServer(merged: MergedEntry, caller: FoundServersCaller, projectKey: string | null): FoundServer {
    const { integrations, projectRoot } = caller
    const projectOnly = merged.places.every((place) => place.scope === 'project')
    const transport = merged.transport
    const server: FoundServer = {
      foundId: hash(JSON.stringify([merged.key, projectOnly ? projectKey : null])),
      fingerprint: hash(JSON.stringify([merged.transport, projectOnly, merged.expands, [...merged.hostReferences]])),
      name: merged.first.place.name,
      foundIn: merged.places.map((place) => caller.isHostAdmin ? { ...place, canTurnOff: canChange(place, 'turn-off', projectRoot), canDelete: canChange(place, 'delete', projectRoot) } : place),
      transport,
      state: 'new',
      projectOnly,
      valuesInFile: [...merged.valuesInFile],
    }
    if (!transport) return { ...server, state: 'unsupported', unsupported: 'invalid' }
    const unsupported = transport.kind === 'sse' ? 'sse' : merged.expands ? 'expansion' : null
    if (unsupported) return { ...server, state: 'unsupported', unsupported }
    if (merged.hostReferences.size && !caller.isHostAdmin) return { ...server, state: 'unsupported', unsupported: 'not-allowed' }
    const added = integrations.find((integration) => transport.kind === 'stdio'
      ? integration.url === merged.key
      : integration.kind === 'mcp' && sameServerAddress({ kind: 'url', url: integration.url }, { kind: 'url', url: transport.url }))
    const scopeKey = projectOnly ? projectKey ?? undefined : undefined
    if (added) return { ...server, state: this.credentialImportState(added, scopeKey, merged), integrationId: added.id }
    if (transport.kind === 'stdio') {
      if (!caller.isHostAdmin) return { ...server, state: 'unsupported', unsupported: 'not-allowed' }
      if (!findsProgram(transport.command, transport.cwd ?? (projectOnly && projectRoot ? projectRoot : '~'))) server.commandMissing = true
    }
    const changed = integrations.find((integration) => integration.name === server.name && integration.kind === (transport.kind === 'stdio' ? 'stdio' : 'mcp') && integration.projectKey === scopeKey)
    return changed ? { ...server, state: 'changed', integrationId: changed.id } : server
  }

  private credentialImportState(integration: Integration, scopeKey: string | undefined, merged: MergedEntry): 'added' | 'changed' {
    if (integration.projectKey !== scopeKey) return 'added'
    const saved = this.deps.store.hostCredentialReferences(integration.id, integration.organizationId)
    return JSON.stringify([...merged.hostReferences]) === JSON.stringify(saved) ? 'added' : 'changed'
  }

  private projectFiles(root: string): ConfigFileSpot[] {
    return [
      { file: 'mcp-json', path: join(root, '.mcp.json'), folder: root, maxBytes: MAX_CONFIG_FILE_BYTES },
      { file: 'cursor', path: join(root, '.cursor', 'mcp.json'), folder: root, maxBytes: MAX_CONFIG_FILE_BYTES },
      { file: 'vscode', path: join(root, '.vscode', 'mcp.json'), folder: root, maxBytes: MAX_CONFIG_FILE_BYTES },
    ]
  }

  private userFiles(): ConfigFileSpot[] {
    const home = this.home()
    const env = this.deps.env ?? process.env
    const platform = this.deps.platform ?? process.platform
    const claudeDir = env.CLAUDE_CONFIG_DIR?.trim()
    const appData = platform === 'win32' ? env.APPDATA?.trim() || join(home, 'AppData', 'Roaming') : platform === 'darwin' ? join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME?.trim() || join(home, '.config')
    return [
      claudeDir
        ? { file: 'claude-json', path: join(claudeDir, '.claude.json'), folder: claudeDir, maxBytes: MAX_CLAUDE_JSON_BYTES }
        : { file: 'claude-json', path: join(home, '.claude.json'), folder: home, maxBytes: MAX_CLAUDE_JSON_BYTES },
      { file: 'antigravity-config', path: join(home, '.gemini', 'config', 'mcp_config.json'), folder: home, maxBytes: MAX_CONFIG_FILE_BYTES },
      { file: 'cursor', path: join(home, '.cursor', 'mcp.json'), folder: home, maxBytes: MAX_CONFIG_FILE_BYTES },
      { file: 'vscode', path: join(appData, 'Code', 'User', 'mcp.json'), folder: appData, maxBytes: MAX_CONFIG_FILE_BYTES },
      { file: 'claude-desktop', path: join(appData, 'Claude', 'claude_desktop_config.json'), folder: appData, maxBytes: MAX_CONFIG_FILE_BYTES },
    ]
  }

  private displayPath(path: string): string {
    const home = this.home()
    return isInsideRoot(home, path) ? `~${path.slice(resolve(home).length).replaceAll('\\', '/')}` : path
  }

  private home(): string {
    return this.deps.home ?? homedir()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

function withRunning(servers: FoundServer[], running: RunningMcpServer[], integrations: Integration[]): FoundServer[] {
  const rows = [...servers]
  for (const entry of running) {
    const port = portServer(entry, integrations)
    const inFile = rows.find((server) => server.transport?.kind === 'http' && sameLocalAddress(server.transport.url, entry.url))
    if (!inFile) {
      rows.push(port)
      continue
    }
    inFile.foundIn = [...inFile.foundIn, entry.place]
    if (inFile.state === 'new' && port.state === 'added') Object.assign(inFile, { state: 'added', integrationId: port.integrationId })
  }
  return rows.sort(listOrder)
}

function listOrder(a: FoundServer, b: FoundServer): number {
  return Number(a.state === 'unsupported') - Number(b.state === 'unsupported') || a.name.localeCompare(b.name) || a.foundId.localeCompare(b.foundId)
}

function portServer(entry: RunningMcpServer, integrations: Integration[]): FoundServer {
  const info = entry.place.serverInfo
  const server: FoundServer = {
    foundId: hash(JSON.stringify(['port', entry.place.runningServerId, entry.place.endpointId])),
    fingerprint: hash(JSON.stringify([entry.url, info ?? null])),
    name: (info?.title ?? info?.name ?? entry.place.processName).slice(0, 200) || `Port ${entry.place.port}`,
    foundIn: [entry.place],
    transport: { kind: 'http', url: entry.url, headerNames: [] },
    state: 'new',
    projectOnly: false,
    valuesInFile: [],
  }
  const added = integrations.find((integration) => integration.kind === 'mcp' && sameLocalAddress(integration.url, entry.url))
  return added ? { ...server, state: 'added', integrationId: added.id } : server
}

function addressOf(entry: ConfigEntry): string {
  const transport = entry.transport
  if (!transport) return `invalid:${entry.place.path}\u0000${entry.place.scope}\u0000${entry.place.name}`
  return transport.kind === 'stdio' ? stdioServerAddress(transport) : transport.url
}

function mergeByAddress(entries: ConfigEntry[]): MergedEntry[] {
  const merged = new Map<string, MergedEntry>()
  const userAddresses = new Set(entries.filter((entry) => entry.place.scope === 'user').map(addressOf))
  for (const entry of entries) {
    const key = addressOf(entry)
    const references = entry.place.scope === 'project' && userAddresses.has(key) ? [] : entry.hostReferences ?? []
    const existing = merged.get(key)
    if (!existing) {
      merged.set(key, { key, first: entry, places: [entry.place], transport: entry.transport && structuredClone(entry.transport), expands: entry.expands, valuesInFile: new Set(entry.valuesInFile), secrets: { env: new Map(entry.secrets.env), authorization: entry.secrets.authorization }, hostReferences: new Map(references), oauthClientId: entry.oauthClientId })
      continue
    }
    mergeInto(existing, entry, references)
  }
  return [...merged.values()]
}

function mergeInto(existing: MergedEntry, entry: ConfigEntry, references: HostCredentialReference[]): void {
  existing.places.push(entry.place)
  existing.expands ||= entry.expands
  mergeCredentials(existing, entry, references)
  existing.oauthClientId ??= entry.oauthClientId
  if (existing.transport?.kind === 'stdio' && entry.transport?.kind === 'stdio') addNew(existing.transport.envNames, entry.transport.envNames)
  if (existing.transport?.kind === 'http' && entry.transport?.kind === 'http') addNew(existing.transport.headerNames, entry.transport.headerNames)
}

function mergeCredentials(existing: MergedEntry, entry: ConfigEntry, references: HostCredentialReference[]): void {
  for (const [name, value] of entry.secrets.env) {
    if (existing.hostReferences.has(name)) continue
    existing.valuesInFile.add(name)
    if (!existing.secrets.env.has(name)) existing.secrets.env.set(name, value)
  }
  if (entry.secrets.authorization !== undefined && !existing.hostReferences.has('authorization')) {
    existing.valuesInFile.add('Authorization')
    existing.secrets.authorization ??= entry.secrets.authorization
  }
  for (const [name, template] of references) {
    if (existing.hostReferences.has(name) || existing.secrets.env.has(name)) continue
    if (entry.transport?.kind === 'http' && name === 'authorization' && existing.secrets.authorization !== undefined) continue
    existing.hostReferences.set(name, template)
  }
}

function addNew(names: string[], more: string[]): void {
  for (const name of more) if (!names.includes(name)) names.push(name)
}

function markTurnedOff(entries: ConfigEntry[], lists: ClaudeProjectLists): void {
  for (const { place } of entries) {
    const list = place.file === 'claude-json' ? lists.disabledMcpServers : place.file === 'mcp-json' ? lists.disabledMcpjsonServers : null
    if (list?.includes(place.name)) place.turnedOff = true
  }
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function findsProgram(command: string, cwd: string): boolean {
  if (command.includes('/') || command.includes('\\')) return isFile(isAbsolute(command) ? command : resolve(resolveHomePath(cwd), command))
  const suffixes = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  return getCliPath().split(delimiter).some((folder) => folder && suffixes.some((suffix) => isFile(join(folder, command + suffix))))
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}
