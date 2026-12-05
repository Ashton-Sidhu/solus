import { z } from 'zod'
import { DEFAULT_IDLE_STOP_MINUTES, integrationEnvNamesSchema, integrationHeaderNamesSchema, integrationIdleStopSchema, integrationUrlSchema, type Integration, type IntegrationAuthChoice, type IntegrationCommandCreateRequest } from '@solus/contracts/integration-types'
import type { ProjectEntry } from '@solus/contracts/types'
import { recordScopeOf, type Principal } from '../admission/principal'
import { workspaceToolAuthority } from '../admission/workspace-tool-authority'
import { listCodebases } from '../data/codebases/codebases'
import type { AgentTool, AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import { codebaseOfSession } from '../execution/agents/tools/codebase-tools'
import { folderOf, personProjectHolding, personProjects } from '../execution/agents/tools/project-record-tools'
import { createLogger } from '../logger'
import { resolveProjectKey } from '../project-config/project-config'
import { currentPersonKey } from '../connection-credentials/acting-scope'
import { COMMAND_CHANGE_REFUSAL, mayRunCommands } from './command-admission'
import type { IntegrationWrites, NewRecordPlace } from './integration-create'
import { resolveIntegrationPlace } from './integration-places'
import type { IntegrationStore } from './integration-store'

const log = createLogger('integrations', 'mcp-server-tools.ts')

/**
 * `read_mcp_servers` and `update_mcp_server` (docs/plans/project-mcp-servers.md):
 * an agent reads and changes the person's MCP servers with the words of
 * Settings → MCP. `scope` is `project` (one project, default the session's),
 * `codebase` (one codebase, default the session's), or `all_projects`. In a
 * project or a codebase, the agent adds, replaces, and removes that place's own
 * servers and turns any of its servers on or off there. For all projects, it
 * adds, replaces, and removes the person's servers for all their work. It moves
 * a server between the scopes. Every write goes through `IntegrationWrites`, as
 * Settings does, so the probe, the connect card, and the command rule
 * (`host.admin`) are the same. Solus never starts a command that an agent gave:
 * the person reads it and starts it in Settings.
 */

interface McpServerToolsDeps {
  store: Pick<IntegrationStore, 'list'>
  writes: Pick<IntegrationWrites, 'addServer' | 'addCommand' | 'changeAddress' | 'changeCommand' | 'changeIdleStop' | 'switchIn' | 'replaceSameName' | 'move' | 'remove'>
  /** `reportIntegrationConnection`: the sign-in or values card of a server that needs one. */
  askToConnect(integration: Integration, sessionId: string | undefined): Promise<AgentToolResult>
}

let deps: McpServerToolsDeps | null = null

/** Installed once at boot, beside the integration handlers; null leaves the tools unavailable. */
export function installMcpServerTools(next: McpServerToolsDeps | null): void {
  deps = next
}

const SCOPES = ['project', 'codebase', 'all_projects'] as const
type Scope = (typeof SCOPES)[number]

/**
 * A project or a codebase as the tools reach it. A project has the key of its
 * root on this host. A codebase has its id and the project keys of its
 * members, whose project servers join its runs (decision 9).
 */
type ToolPlace =
  | { kind: 'project'; path: string; name: string; key: string }
  | { kind: 'codebase'; id: string; name: string; memberKeys: ReadonlySet<string> }

/** One server as the tools answer it. No value of a credential is on a record, so none is here. */
interface ServerView {
  name: string
  /** The prefix of its tools: `<slug>__<tool>`. */
  slug: string
  availableIn: Scope
  /** The name of the project or codebase it is available in, in an answer for all projects. */
  place?: string
  /** In an answer for one place: whether it joins the runs there. */
  enabled?: boolean
  /** In an answer for a codebase: a server of the codebase or of a member with the same name joins in its place (decision 10). */
  replaced?: true
  /** In an answer for all projects: the projects and codebases where it is off. */
  offIn?: string[]
  url?: string
  command?: string
  args?: string[]
  /** A command's minutes without use before the host stops it, or `never`. */
  idleStop?: number | 'never'
  auth: Integration['auth']['kind']
  /** The names a person gives values for: headers of a server, environment variables of a command. */
  names?: string[]
}

function availableIn(integration: Integration): Scope {
  if (integration.codebaseId !== undefined) return 'codebase'
  return integration.projectKey === undefined ? 'all_projects' : 'project'
}

function isForAll(integration: Integration): boolean {
  return integration.projectKey === undefined && integration.codebaseId === undefined
}

function baseView(integration: Integration): ServerView {
  const view: ServerView = { name: integration.name, slug: integration.slug, availableIn: availableIn(integration), auth: integration.auth.kind }
  if (integration.launch) {
    view.command = integration.launch.command
    view.args = integration.launch.args
    view.idleStop = integration.idleStop ?? DEFAULT_IDLE_STOP_MINUTES
  } else view.url = integration.url
  if (integration.auth.kind === 'headers' || integration.auth.kind === 'env') view.names = integration.auth.names
  return view
}

/** The person's servers that the runs of `place` can have. */
function serversOf(integrations: readonly Integration[], place: ToolPlace): Integration[] {
  if (place.kind === 'project') {
    return integrations.filter((integration) => integration.codebaseId === undefined && (integration.projectKey === undefined || integration.projectKey === place.key))
  }
  return integrations.filter((integration) => integration.codebaseId === place.id
    || (integration.codebaseId === undefined && (integration.projectKey === undefined || place.memberKeys.has(integration.projectKey))))
}

function isOnIn(integration: Integration, place: ToolPlace): boolean {
  return place.kind === 'project' ? !(integration.offInProjects ?? []).includes(place.key) : !(integration.offInCodebases ?? []).includes(place.id)
}

/** The switch key of a place, as `IntegrationWrites.switchIn` takes it. */
function switchKeyOf(place: ToolPlace): { projectKey: string } | { codebaseId: string } {
  return place.kind === 'project' ? { projectKey: place.key } : { codebaseId: place.id }
}

/** The place as a new or moved record names it. */
function recordPlaceOf(place: ToolPlace): NewRecordPlace {
  return place.kind === 'project' ? { projectRoot: place.path } : { codebaseId: place.id, codebaseName: place.name }
}

function placeViews(integrations: readonly Integration[], place: ToolPlace): ServerView[] {
  const servers = serversOf(integrations, place)
  // A codebase run leaves out a server for all projects that a more specific one of its name replaces (decision 10).
  const specific = new Set(servers.filter((integration) => !isForAll(integration) && isOnIn(integration, place)).map((integration) => integration.name.toLowerCase()))
  return servers.map((integration) => {
    const view: ServerView = { ...baseView(integration), enabled: isOnIn(integration, place) }
    if (place.kind === 'codebase' && isForAll(integration) && specific.has(integration.name.toLowerCase())) view.replaced = true
    return view
  })
}

function named(integration: Integration, name: string): boolean {
  return integration.slug === name || integration.name.toLowerCase() === name.toLowerCase()
}

/** The connect card's report, as `reportIntegrationConnection` writes it. */
interface ConnectionAnswer {
  status?: string
  askedUser?: boolean
  note?: string
  setup?: string
}

/** What a call did. Each tool answers it with the servers of the scope after the call. */
interface ServersAnswer {
  scope: Scope
  project?: { path: string; name: string }
  codebase?: { id: string; name: string }
  servers: ServerView[]
  removed?: string
  switched?: string
  enabled?: boolean
  saved?: string
  added?: boolean
  moved?: string
  started?: false
  replacedHere?: string
  note?: string
  /** The sign-in or values card, or why it could not be shown. */
  connection?: ConnectionAnswer | string
}

type UpdateFacts = Omit<ServersAnswer, 'scope' | 'project' | 'codebase' | 'servers'>

function json(answer: ServersAnswer): AgentToolResult {
  return { ok: true, format: 'json', text: JSON.stringify(answer) }
}

/** The turn's person and the deps, or the reason the call cannot go on. */
interface PersonScope {
  principal: Principal
  personKey: string
  tools: McpServerToolsDeps
}

function personScope(): PersonScope | AgentToolResult {
  const principal = workspaceToolAuthority()
  const personKey = currentPersonKey()
  if (!principal || personKey === null) return { ok: false, text: 'An MCP server belongs to a person, and this turn acts for none.' }
  if (!deps) return { ok: false, text: 'Integrations are not available on this host.' }
  return { principal, personKey, tools: deps }
}

/** The project a call names, as the person reaches it, or the reason it cannot. */
async function projectOfCall(toolName: string, path: string | undefined, context: AgentToolContext): Promise<ToolPlace | AgentToolResult> {
  const folder = await folderOf(path, context)
  // The projects the person reaches from a client: a member's own, never a guest's.
  const entry = await personProjectHolding(toolName, folder, context)
  if (!entry) return { ok: false, text: `No project of this host that you can use holds ${folder}. Use list_projects.` }
  return { kind: 'project', path: entry.path, name: entry.folderName, key: resolveProjectKey(entry.path) }
}

/** The codebase a call names, else the session's, as the person reads it, or the reason it cannot. */
async function codebaseOfCall(principal: Principal, codebaseId: string | undefined, context: AgentToolContext): Promise<ToolPlace | AgentToolResult> {
  const id = codebaseId ?? await codebaseOfSession(context.sessionId())
  if (!id) return { ok: false, text: 'This session has no codebase. Give `codebase`, or use list_codebases.' }
  try {
    const place = await resolveIntegrationPlace(principal, { codebaseId: id })
    if (place.kind !== 'codebase') return { ok: false, text: `No codebase ${id} on this host. Use list_codebases.` }
    return { kind: 'codebase', id: place.codebaseId, name: place.name, memberKeys: new Set(place.members.map((member) => member.projectKey)) }
  } catch {
    return { ok: false, text: `No codebase ${id} on this host. Use list_codebases.` }
  }
}

/** The place of a project or codebase scope; null for all projects. */
async function placeOfScope(toolName: string, scope: Scope, input: { path?: string; codebase?: string }, principal: Principal, context: AgentToolContext): Promise<ToolPlace | null | AgentToolResult> {
  if (scope === 'all_projects') return null
  return scope === 'project' ? projectOfCall(toolName, input.path, context) : codebaseOfCall(principal, input.codebase, context)
}

async function guarded(run: () => Promise<AgentToolResult>): Promise<AgentToolResult> {
  try {
    return await run()
  } catch (error) {
    // A refused probe, a command rule, or a store refusal: the message is written for the person.
    return { ok: false, text: error instanceof Error ? error.message : String(error) }
  }
}

function isRefusal<T extends object>(value: T | AgentToolResult | null): value is AgentToolResult {
  return value !== null && 'ok' in value
}

const pathField = z.string().trim().min(1).optional().describe('A project folder on this host, or a folder inside one. Defaults to the project of this session.')
const codebaseField = z.string().trim().min(1).optional().describe('A codebase id, from list_codebases. Defaults to the codebase of this session.')
const scopeField = z.enum(SCOPES)

// ─── read_mcp_servers ───

/** The answer for one place: the servers that can join its runs, each with `enabled` there. */
function placeAnswer(scope: PersonScope, place: ToolPlace, facts: UpdateFacts = {}): AgentToolResult {
  const servers = placeViews(scope.tools.store.list(recordScopeOf(scope.principal), scope.personKey), place)
  if (place.kind === 'project') return json({ scope: 'project', project: { path: place.path, name: place.name }, servers, ...facts })
  return json({ scope: 'codebase', codebase: { id: place.id, name: place.name }, servers, ...facts })
}

/** The answer for all projects: every server of the person, with the names of the places it is in or off in. */
async function allProjectsAnswer(scope: PersonScope, context: AgentToolContext, facts: UpdateFacts = {}): Promise<AgentToolResult> {
  const integrations = scope.tools.store.list(recordScopeOf(scope.principal), scope.personKey)
  const needsProjects = integrations.some((integration) => (integration.offInProjects ?? []).length > 0 || (integration.projectKey !== undefined && !integration.projectName))
  const needsCodebases = integrations.some((integration) => (integration.offInCodebases ?? []).length > 0)
  const projects: ProjectEntry[] = needsProjects ? await personProjects('read_mcp_servers', context).catch(() => []) : []
  const projectNames = new Map(projects.map((project) => [resolveProjectKey(project.path), project.folderName]))
  const codebaseNames = new Map(needsCodebases ? (await listCodebases(recordScopeOf(scope.principal))).map((codebase) => [codebase.id, codebase.name]) : [])
  const servers = integrations.map((integration) => {
    const view = baseView(integration)
    if (integration.projectKey !== undefined) view.place = integration.projectName ?? projectNames.get(integration.projectKey) ?? 'a project that is not on the list'
    if (integration.codebaseId !== undefined) view.place = integration.codebaseName ?? codebaseNames.get(integration.codebaseId) ?? 'a codebase'
    const offIn = [
      ...(integration.offInProjects ?? []).map((key) => projectNames.get(key) ?? 'a project that is not on the list'),
      ...(integration.offInCodebases ?? []).map((id) => codebaseNames.get(id) ?? 'a deleted codebase'),
    ]
    if (offIn.length) view.offIn = offIn
    return view
  })
  return json({ scope: 'all_projects', servers, ...facts })
}

const readFields = {
  scope: scopeField.optional().describe('`project` or `codebase`: the servers that can join the runs there, each with `enabled` there. `all_projects`: every server of the user, with where it is available and off. Default: the codebase of this session, else its project.'),
  path: pathField,
  codebase: codebaseField,
}

export const readMcpServersAgentTool: AgentTool<typeof readFields> = {
  name: 'read_mcp_servers',
  description: 'List the user\'s MCP servers. Each one is available in all projects, one project, or one codebase, and can be off in some projects and codebases. A session in a codebase gets the codebase\'s servers.',
  inputFields: readFields,
  strictInput: true,
  requiresApproval: false,
  execute: (input, context) => guarded(async () => {
    const person = personScope()
    if (isRefusal(person)) return person
    const scope = input.scope ?? (input.path === undefined && (input.codebase !== undefined || await codebaseOfSession(context.sessionId())) ? 'codebase' : 'project')
    const place = await placeOfScope('read_mcp_servers', scope, input, person.principal, context)
    if (isRefusal(place)) return place
    return place ? placeAnswer(person, place) : allProjectsAnswer(person, context)
  }),
}

// ─── update_mcp_server ───

/** What a call may give for `server`, checked with the contract's rules for an address and for names. */
const serverSchema = z.object({
  enabled: z.boolean().optional(),
  move_to: scopeField.optional(),
  url: integrationUrlSchema.optional(),
  auth: z.enum(['automatic', 'oauth', 'bearer', 'none']).optional(),
  header_names: integrationHeaderNamesSchema.optional(),
  command: z.string().trim().min(1).max(1024).optional(),
  args: z.array(z.string().max(4096)).max(64).optional(),
  env_names: integrationEnvNamesSchema.optional(),
  idle_stop: integrationIdleStopSchema.optional(),
}).strict()
type ServerInput = z.infer<typeof serverSchema>

/** The fields as the model reads them: every turn carries them, so `serverSchema` keeps the bounds. */
const updateFields = {
  name: z.string().trim().min(1).max(200).describe('Server name or tool prefix.'),
  scope: scopeField.describe('Where the change goes: `project` (at `path`), `codebase` (`codebase`), or `all_projects`.'),
  path: pathField,
  codebase: codebaseField,
  server: z.object({
    enabled: z.boolean().optional().describe('`project` or `codebase` scope only: on or off there.'),
    move_to: scopeField.optional().describe('Alone: move the server from `scope` to this scope; `path` or `codebase` names a new place.'),
    url: z.string().optional().describe('HTTPS, or HTTP on localhost.'),
    auth: z.enum(['automatic', 'oauth', 'bearer', 'none']).optional(),
    header_names: z.array(z.string()).optional(),
    command: z.string().optional().describe('Host admins only. Solus does not start it; the user does.'),
    args: z.array(z.string()).optional(),
    env_names: z.array(z.string()).optional(),
    idle_stop: z.union([z.number(), z.literal('never')]).optional().describe('Alone, host admins only: minutes (1 to 1440) a command runs without use before the host stops it, or `never` to keep it running.'),
  }).nullable(),
}

/** The auth choice of a `url` server, or undefined to keep what the server has. */
function authChoice(server: ServerInput): IntegrationAuthChoice | undefined {
  if (server.header_names) return { kind: 'headers', names: server.header_names }
  return server.auth ? { kind: server.auth } : undefined
}

/** A move alone, to another scope; a switch only in one place. Null when neither refuses. */
function scopeRefusal(server: ServerInput, scope: Scope): string | null {
  if (server.idle_stop !== undefined && Object.keys(server).length > 1) return 'Give `idle_stop` alone.'
  if (server.move_to !== undefined) {
    if (Object.keys(server).length > 1) return 'Give `move_to` alone.'
    if (server.move_to === scope) return `The server is already in \`${scope}\` scope. Give \`scope\` as where the server is now, and \`move_to\` as where it goes.`
  }
  if (server.enabled !== undefined && scope === 'all_projects') return 'A server for all projects has no switch for all projects. Give `scope: "project"` or `scope: "codebase"` to turn it off there, or `server: null` to remove it.'
  return null
}

/** A switch alone, a move alone, or a server with exactly one of `url` or `command`, each with only its own fields. */
function inputRefusal(server: ServerInput, scope: Scope): string | null {
  const scoped = scopeRefusal(server, scope)
  if (scoped || server.move_to !== undefined || server.idle_stop !== undefined) return scoped
  const urlFields = server.auth !== undefined || server.header_names !== undefined
  const commandFields = server.args !== undefined || server.env_names !== undefined
  if (server.url !== undefined && server.command !== undefined) return 'Give `url` or `command`, not both.'
  if (server.url === undefined && server.command === undefined) {
    if (urlFields || commandFields) return 'Give `url` or `command` with those fields, or only `enabled` to switch a server.'
    if (server.enabled === undefined) return 'Give `enabled` to switch a server, `move_to` to move one, or `url` or `command` to add one.'
    return null
  }
  if (server.url !== undefined && commandFields) return '`args` and `env_names` go with `command`.'
  if (server.command !== undefined && urlFields) return '`auth` and `header_names` go with `url`.'
  if (server.auth !== undefined && server.header_names !== undefined) return 'Give `auth` or `header_names`, not both.'
  return null
}

/** One update call: who, the scope and its place, and the servers of `name` there. */
interface UpdateCall extends PersonScope {
  scope: Scope
  /** The project or codebase of the scope; null for all projects. */
  place: ToolPlace | null
  name: string
  /** The place's own server of that name. */
  own?: Integration
  /** A member project's server of that name, in a codebase scope. */
  member?: Integration
  /** The person's server of that name for all projects. */
  forAll?: Integration
  context: AgentToolContext
}

/** The server this call changes: the place's own, or the one for all projects in `all_projects` scope. */
function target(call: UpdateCall): Integration | undefined {
  return call.place ? call.own : call.forAll
}

function answerOf(call: UpdateCall, facts: UpdateFacts): Promise<AgentToolResult> | AgentToolResult {
  return call.place ? placeAnswer(call, call.place, facts) : allProjectsAnswer(call, call.context, facts)
}

/** Remove the server of the scope. In a place, one for all projects or of a member stays: it is only switched there. */
async function removeServer(call: UpdateCall): Promise<AgentToolResult> {
  const removing = target(call)
  if (!removing) {
    const other = call.member ?? call.forAll
    if (call.place && other) {
      return { ok: false, text: `${other.name} is ${other === call.member ? 'a server of a member project' : 'one of the user\'s servers for all projects'}, not this ${call.place.kind}'s own. To turn it off here, give server: { enabled: false }.` }
    }
    return { ok: false, text: `No server named '${call.name}' is in \`${call.scope}\` scope. Use read_mcp_servers.` }
  }
  await call.tools.writes.remove(removing, call.principal)
  log.info('mcp_server_removed', { integrationId: removing.id, scope: call.scope })
  const facts: UpdateFacts = { removed: removing.name }
  if (call.place?.kind === 'project' && call.forAll && !isOnIn(call.forAll, call.place)) facts.note = `${call.forAll.name} for all projects is still off in this project. To use it here again, give server: { enabled: true }.`
  return answerOf(call, facts)
}

/** A stop time alone, for the command of the scope: the place's own, else a member's, else the one for all projects. */
function setIdleStop(call: UpdateCall, idleStop: number | 'never'): Promise<AgentToolResult> | AgentToolResult {
  const changing = target(call) ?? call.member ?? call.forAll
  if (!changing) return { ok: false, text: `No server named '${call.name}' is in \`${call.scope}\` scope. Use read_mcp_servers.` }
  if (changing.kind !== 'stdio') return { ok: false, text: `${changing.name} is not a command: only a command has a process that stops without use.` }
  if (!mayRunCommands(call.principal)) return { ok: false, text: COMMAND_CHANGE_REFUSAL }
  call.tools.writes.changeIdleStop(changing, idleStop, call.principal)
  return answerOf(call, { saved: changing.name })
}

/** A switch alone: the place's own server first, then a member's, then the one for all projects. */
function switchHere(call: UpdateCall, place: ToolPlace, enabled: boolean): Promise<AgentToolResult> | AgentToolResult {
  const switching = call.own ?? call.member ?? call.forAll
  if (!switching) return { ok: false, text: `No server named '${call.name}' joins this ${place.kind}. Use read_mcp_servers.` }
  call.tools.writes.switchIn(switching, switchKeyOf(place), enabled, call.principal)
  log.info('mcp_server_switched', { integrationId: switching.id, enabled, place: place.kind, forAllProjects: switching === call.forAll })
  return answerOf(call, { switched: switching.name, enabled })
}

/** Move the server of the scope to the place of `to` (decisions 7 and 13). The record, its sign-ins, and its tool names stay. */
async function moveServer(call: UpdateCall, to: Scope, input: { path?: string; codebase?: string }): Promise<AgentToolResult> {
  const moving = target(call)
  if (!moving) return { ok: false, text: `No server named '${call.name}' is in \`${call.scope}\` scope. Use read_mcp_servers.` }
  const destination = await placeOfScope('update_mcp_server', to, input, call.principal, call.context)
  if (isRefusal(destination)) return destination
  if (destination) {
    const servers = call.tools.store.list(recordScopeOf(call.principal), call.personKey)
    const taken = servers.find((integration) => integration.id !== moving.id && named(integration, call.name)
      && (destination.kind === 'project' ? integration.projectKey === destination.key : integration.codebaseId === destination.id))
    if (taken) return { ok: false, text: `${destination.name} already has its own server named ${taken.name}. Remove one of the two servers first.` }
  }
  await call.tools.writes.move(moving, destination ? recordPlaceOf(destination) : null, call.principal)
  log.info('mcp_server_moved', { integrationId: moving.id, to })
  return destination ? placeAnswer(call, destination, { moved: moving.name }) : allProjectsAnswer(call, call.context, { moved: moving.name })
}

/** The command of the scope, new or replaced. A command runs as code on the host (mcp-first-class.md §7.2). */
function saveCommand(call: UpdateCall, server: ServerInput & { command: string }): { saved: Integration; added: boolean } | AgentToolResult {
  const { principal, place } = call
  const existing = target(call)
  if (!mayRunCommands(principal)) return { ok: false, text: COMMAND_CHANGE_REFUSAL }
  if (existing && existing.kind !== 'stdio') return { ok: false, text: `${existing.name} is a server at an address. Remove it with server: null, then add the command.` }
  const launch = { command: server.command, args: server.args ?? [] }
  if (!existing) {
    const request: IntegrationCommandCreateRequest = { name: call.name, launch, envNames: server.env_names ?? [] }
    if (place?.kind === 'project') request.projectPath = place.path
    const codebase = place?.kind === 'codebase' ? { codebaseId: place.id, codebaseName: place.name } : undefined
    return { saved: call.tools.writes.addCommand(principal, call.personKey, request, codebase ? { codebase } : {}), added: true }
  }
  const cwd = existing.launch?.cwd
  return { saved: call.tools.writes.changeCommand(existing, { launch: cwd ? { ...launch, cwd } : launch, envNames: server.env_names }, principal), added: false }
}

/** The server at an address of the scope, new or replaced. */
async function saveAddress(call: UpdateCall, server: ServerInput & { url: string }): Promise<{ saved: Integration; added: boolean } | AgentToolResult> {
  const { principal, place } = call
  const existing = target(call)
  if (existing && existing.kind === 'stdio') return { ok: false, text: `${existing.name} is a command. Remove it with server: null, then add the address.` }
  if (existing) return { saved: await call.tools.writes.changeAddress(existing, server.url, authChoice(server), principal), added: false }
  return { saved: await call.tools.writes.addServer(principal, call.personKey, { name: call.name, url: server.url, auth: authChoice(server) }, place ? recordPlaceOf(place) : undefined), added: true }
}

/**
 * After a save: a new project server replaces the one for all projects of
 * that name there, so each tool shows once; `enabled` sets its state there;
 * and a server that needs a sign-in or values asks for them in a card.
 */
async function afterSave(call: UpdateCall, server: ServerInput, { saved, added }: { saved: Integration; added: boolean }): Promise<AgentToolResult> {
  const { place, principal, tools } = call
  const facts: UpdateFacts = { saved: saved.name, added }
  if (added && server.enabled !== false) {
    const replaced = tools.writes.replaceSameName(saved, principal)
    if (replaced) facts.replacedHere = `${replaced.name} for all projects is now off in this project.`
  }
  const current = server.enabled === undefined || !place ? saved : tools.writes.switchIn(saved, switchKeyOf(place), server.enabled, principal)
  log.info('mcp_server_saved', { integrationId: current.id, added, scope: call.scope, command: current.kind === 'stdio', replacedSameName: facts.replacedHere !== undefined })
  if (current.kind === 'stdio') {
    facts.started = false
    facts.note = 'Solus does not start a command that an agent gave. Tell the user to read it and start it in Settings → MCP; its tools join runs after that.'
  }
  // A value is never in the conversation: the person gives it in the card.
  if (current.auth.kind !== 'none') {
    const connection = await tools.askToConnect(current, call.context.sessionId())
    const report: ConnectionAnswer = connection.ok ? JSON.parse(connection.text) : {}
    facts.connection = connection.ok ? report : connection.text
  }
  return answerOf(call, facts)
}

/** The servers named `name` in the call's place: its own, a member's, and the one for all projects. */
function serversNamed(servers: readonly Integration[], place: ToolPlace | null, name: string): Pick<UpdateCall, 'own' | 'member' | 'forAll'> {
  const ofName = servers.filter((integration) => named(integration, name))
  return {
    own: place ? ofName.find((integration) => place.kind === 'project' ? integration.projectKey === place.key : integration.codebaseId === place.id) : undefined,
    member: place?.kind === 'codebase' ? ofName.find((integration) => integration.projectKey !== undefined && place.memberKeys.has(integration.projectKey)) : undefined,
    forAll: ofName.find(isForAll),
  }
}

async function updateServer(input: z.infer<z.ZodObject<typeof updateFields>>, context: AgentToolContext): Promise<AgentToolResult> {
  let server: ServerInput | null = null
  if (input.server) {
    const parsed = serverSchema.safeParse(input.server)
    if (!parsed.success) return { ok: false, text: z.prettifyError(parsed.error) }
    const refusal = inputRefusal(parsed.data, input.scope)
    if (refusal) return { ok: false, text: refusal }
    server = parsed.data
  }
  const person = personScope()
  if (isRefusal(person)) return person
  // `path` names a project and `codebase` a codebase, so a move between the two reads its source and its destination from different fields.
  const place = await placeOfScope('update_mcp_server', input.scope, input, person.principal, context)
  if (isRefusal(place)) return place
  const servers = person.tools.store.list(recordScopeOf(person.principal), person.personKey)
  const call: UpdateCall = { ...person, scope: input.scope, place, name: input.name, ...serversNamed(servers, place, input.name), context }
  if (server === null) return removeServer(call)
  if (server.move_to) return moveServer(call, server.move_to, input)
  if (server.idle_stop !== undefined) return setIdleStop(call, server.idle_stop)
  const { command, url } = server
  const save = command !== undefined ? saveCommand(call, { ...server, command })
    : url !== undefined ? await saveAddress(call, { ...server, url })
      : null
  if (save === null) return place ? switchHere(call, place, server.enabled ?? true) : { ok: false, text: 'Give `scope: "project"` or `scope: "codebase"` to switch a server.' }
  return isRefusal(save) ? save : afterSave(call, server, save)
}

export const updateMcpServerAgentTool: AgentTool<typeof updateFields> = {
  name: 'update_mcp_server',
  description: 'Change one of the user\'s MCP servers in a scope: `project` (default: this session\'s), `codebase` (default: this session\'s), or `all_projects`. `server: null` removes the server of that scope. `{ enabled }` alone switches a server in a project or codebase. `{ move_to }` alone moves a server to another scope. `{ idle_stop }` alone sets when the host stops a command without use. `url` (+ `auth` or `header_names`) or `command` (+ `args`, `env_names`) adds or replaces the server of that scope. Give names only: the user enters values in a card.',
  inputFields: updateFields,
  strictInput: true,
  // It changes which servers, and which commands, the user's runs get.
  requiresApproval: true,
  execute: (input, context) => guarded(() => updateServer(input, context)),
}
