import { z } from 'zod'
import { integrationEnvNamesSchema, integrationHeaderNamesSchema, integrationUrlSchema, type Integration, type IntegrationAuthChoice } from '@solus/contracts/integration-types'
import { recordScopeOf, type Principal } from '../admission/principal'
import { workspaceToolAuthority } from '../admission/workspace-tool-authority'
import type { AgentTool, AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import { folderOf, personProjectHolding } from '../execution/agents/tools/project-record-tools'
import { createLogger } from '../logger'
import { resolveProjectKey } from '../project-config/project-config'
import { currentPersonKey } from '../vault/acting-scope'
import { COMMAND_CHANGE_REFUSAL, mayRunCommands } from './command-admission'
import type { IntegrationWrites } from './integration-create'
import type { IntegrationStore } from './integration-store'

const log = createLogger('integrations', 'project-mcp-tools.ts')

/**
 * `read_project_mcp_servers` and `update_project_mcp_server`
 * (docs/plans/project-mcp-servers.md): an agent adds, replaces, removes, and
 * turns on or off the MCP servers of one project for the person of the turn.
 * A server of the project is a project integration (mcp-first-class.md §8.4);
 * a server of the person's other work is inherited, and the project switch
 * turns it off in this project only. Every write goes through
 * `IntegrationWrites`, as Settings does, so the probe, the connect card, and
 * the command rule (`host.admin`) are the same. Solus never starts a command
 * that an agent gave: the person reads it and starts it in Settings.
 */

interface ProjectMcpToolsDeps {
  store: Pick<IntegrationStore, 'list'>
  writes: Pick<IntegrationWrites, 'addServer' | 'addCommand' | 'changeAddress' | 'changeCommand' | 'switchInProject' | 'remove'>
  /** `reportIntegrationConnection`: the sign-in or values card of a server that needs one. */
  askToConnect(integration: Integration, sessionId: string | undefined): Promise<AgentToolResult>
}

let deps: ProjectMcpToolsDeps | null = null

/** Installed once at boot, beside the integration handlers; null leaves the tools unavailable. */
export function installProjectMcpTools(next: ProjectMcpToolsDeps | null): void {
  deps = next
}

/** The project a call names, as the person of the turn reaches it, and its key. */
interface ToolProject {
  path: string
  name: string
  key: string
}

/** One server as the tools answer it. No value of a credential is on a record, so none is here. */
interface ServerView {
  name: string
  /** The prefix of its tools: `<slug>__<tool>`. */
  slug: string
  /** `project`: this project's own server. `inherited`: one of the person's servers for all their work. */
  from: 'project' | 'inherited'
  /** Whether it joins this project's runs. */
  enabled: boolean
  url?: string
  command?: string
  args?: string[]
  auth: Integration['auth']['kind']
  /** The names a person gives values for: headers of a server, environment variables of a command. */
  names?: string[]
}

function viewOf(integration: Integration, project: ToolProject): ServerView {
  const view: ServerView = {
    name: integration.name,
    slug: integration.slug,
    from: integration.projectKey === undefined ? 'inherited' : 'project',
    enabled: !(integration.offInProjects ?? []).includes(project.key),
    auth: integration.auth.kind,
  }
  if (integration.launch) {
    view.command = integration.launch.command
    view.args = integration.launch.args
  } else view.url = integration.url
  if (integration.auth.kind === 'headers' || integration.auth.kind === 'env') view.names = integration.auth.names
  return view
}

/** The person's servers that this project's runs can have: its own, and the inherited ones. */
function serversOf(store: ProjectMcpToolsDeps['store'], principal: Principal, personKey: string, project: ToolProject): Integration[] {
  return store.list(recordScopeOf(principal), personKey)
    .filter((integration) => integration.projectKey === undefined || integration.projectKey === project.key)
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

/** What a call did. Each tool answers it with the project and its servers after the call. */
interface ProjectServersAnswer {
  project: { path: string; name: string }
  servers: ServerView[]
  removed?: string
  switched?: string
  enabled?: boolean
  saved?: string
  added?: boolean
  started?: false
  inheritedOff?: string
  note?: string
  /** The sign-in or values card, or why it could not be shown. */
  connection?: ConnectionAnswer | string
}

type UpdateFacts = Omit<ProjectServersAnswer, 'project' | 'servers'>

function json(answer: ProjectServersAnswer): AgentToolResult {
  return { ok: true, format: 'json', text: JSON.stringify(answer) }
}

/** The turn's person, the deps, and the project the call names, or the reason the call cannot go on. */
async function callScope(toolName: string, path: string | undefined, context: AgentToolContext): Promise<{ principal: Principal; personKey: string; tools: ProjectMcpToolsDeps; project: ToolProject } | AgentToolResult> {
  const principal = workspaceToolAuthority()
  const personKey = currentPersonKey()
  if (!principal || personKey === null) return { ok: false, text: 'An MCP server belongs to a person, and this turn acts for none.' }
  if (!deps) return { ok: false, text: 'Integrations are not available on this host.' }
  const folder = await folderOf(path, context)
  // The projects the person reaches from a client: a member's own, never a guest's.
  const entry = await personProjectHolding(toolName, folder, context)
  if (!entry) return { ok: false, text: `No project of this host that you can use holds ${folder}. Use list_projects.` }
  return { principal, personKey, tools: deps, project: { path: entry.path, name: entry.folderName, key: resolveProjectKey(entry.path) } }
}

async function guarded(run: () => Promise<AgentToolResult>): Promise<AgentToolResult> {
  try {
    return await run()
  } catch (error) {
    // A refused probe, a command rule, or a store refusal: the message is written for the person.
    return { ok: false, text: error instanceof Error ? error.message : String(error) }
  }
}

const pathField = z.string().trim().min(1).optional().describe('A project folder on this host, or a folder inside one. Defaults to the project of this session.')

// ─── read_project_mcp_servers ───

const readFields = { path: pathField }

export const readProjectMcpServersAgentTool: AgentTool<typeof readFields> = {
  name: 'read_project_mcp_servers',
  description: 'List the MCP servers of one project (default: this session\'s): its own and the user\'s servers for all their work, each with `enabled` here.',
  inputFields: readFields,
  strictInput: true,
  requiresApproval: false,
  execute: (input, context) => guarded(async () => {
    const scope = await callScope('read_project_mcp_servers', input.path, context)
    if ('ok' in scope) return scope
    const { principal, personKey, tools, project } = scope
    const servers = serversOf(tools.store, principal, personKey, project).map((integration) => viewOf(integration, project))
    return json({ project: { path: project.path, name: project.name }, servers })
  }),
}

// ─── update_project_mcp_server ───

/** What a call may give for `server`, checked with the contract's rules for an address and for names. */
const serverSchema = z.object({
  enabled: z.boolean().optional(),
  url: integrationUrlSchema.optional(),
  auth: z.enum(['automatic', 'oauth', 'bearer', 'none']).optional(),
  header_names: integrationHeaderNamesSchema.optional(),
  command: z.string().trim().min(1).max(1024).optional(),
  args: z.array(z.string().max(4096)).max(64).optional(),
  env_names: integrationEnvNamesSchema.optional(),
}).strict()
type ServerInput = z.infer<typeof serverSchema>

/** The fields as the model reads them: every turn carries them, so `serverSchema` keeps the bounds. */
const updateFields = {
  path: pathField,
  name: z.string().trim().min(1).max(200).describe('Server name or tool prefix.'),
  server: z.object({
    enabled: z.boolean().optional(),
    url: z.string().optional().describe('HTTPS, or HTTP on localhost.'),
    auth: z.enum(['automatic', 'oauth', 'bearer', 'none']).optional(),
    header_names: z.array(z.string()).optional(),
    command: z.string().optional().describe('Host admins only. Solus does not start it; the user does.'),
    args: z.array(z.string()).optional(),
    env_names: z.array(z.string()).optional(),
  }).nullable(),
}

/** The auth choice of a `url` server, or undefined to keep what the server has. */
function authChoice(server: ServerInput): IntegrationAuthChoice | undefined {
  if (server.header_names) return { kind: 'headers', names: server.header_names }
  return server.auth ? { kind: server.auth } : undefined
}

/** A switch alone, or a server with exactly one of `url` or `command`, each with only its own fields. */
function inputRefusal(server: ServerInput): string | null {
  const urlFields = server.auth !== undefined || server.header_names !== undefined
  const commandFields = server.args !== undefined || server.env_names !== undefined
  if (server.url !== undefined && server.command !== undefined) return 'Give `url` or `command`, not both.'
  if (server.url === undefined && server.command === undefined) {
    if (urlFields || commandFields) return 'Give `url` or `command` with those fields, or only `enabled` to switch a server in this project.'
    if (server.enabled === undefined) return 'Give `enabled` to switch a server, or `url` or `command` to add one.'
    return null
  }
  if (server.url !== undefined && commandFields) return '`args` and `env_names` go with `command`.'
  if (server.command !== undefined && urlFields) return '`auth` and `header_names` go with `url`.'
  if (server.auth !== undefined && server.header_names !== undefined) return 'Give `auth` or `header_names`, not both.'
  return null
}

/** One update call: who, which project, and the servers of `name` there. */
interface UpdateCall {
  principal: Principal
  personKey: string
  tools: ProjectMcpToolsDeps
  project: ToolProject
  name: string
  /** The project's own server of that name. */
  own?: Integration
  /** The person's server of that name for all their work. */
  inherited?: Integration
  sessionId?: string
}

function answerOf(call: UpdateCall, facts: UpdateFacts): AgentToolResult {
  const { tools, principal, personKey, project } = call
  const servers = serversOf(tools.store, principal, personKey, project).map((integration) => viewOf(integration, project))
  return json({ project: { path: project.path, name: project.name }, servers, ...facts })
}

function isOffHere(integration: Integration, project: ToolProject): boolean {
  return (integration.offInProjects ?? []).includes(project.key)
}

/** Remove the project's own server. An inherited one stays the person's: it is only switched here. */
async function removeOwn(call: UpdateCall): Promise<AgentToolResult> {
  const { own, inherited } = call
  if (!own) {
    return { ok: false, text: inherited
      ? `${inherited.name} is one of the user's servers for all their work, not this project's. To turn it off here, give server: { enabled: false }.`
      : `This project has no server named '${call.name}'. Use read_project_mcp_servers.` }
  }
  await call.tools.writes.remove(own, call.principal)
  log.info('project_mcp_server_removed', { integrationId: own.id })
  const facts: UpdateFacts = { removed: own.name }
  if (inherited && isOffHere(inherited, call.project)) facts.note = `${inherited.name} of the user's other work is still off in this project. To use it here again, give server: { enabled: true }.`
  return answerOf(call, facts)
}

/** A switch alone: the project's own server first, else the inherited one. */
function switchHere(call: UpdateCall, enabled: boolean): AgentToolResult {
  const target = call.own ?? call.inherited
  if (!target) return { ok: false, text: `No server named '${call.name}' joins this project. Use read_project_mcp_servers.` }
  call.tools.writes.switchInProject(target, call.project.key, enabled, call.principal)
  log.info('project_mcp_server_switched', { integrationId: target.id, enabled, inherited: target === call.inherited })
  return answerOf(call, { switched: target.name, enabled })
}

/** The project's own command, new or replaced. A command runs as code on the host (mcp-first-class.md §7.2). */
function saveCommand(call: UpdateCall, server: ServerInput & { command: string }): { saved: Integration; added: boolean } | AgentToolResult {
  const { own, principal } = call
  if (!mayRunCommands(principal)) return { ok: false, text: COMMAND_CHANGE_REFUSAL }
  if (own && own.kind !== 'stdio') return { ok: false, text: `${own.name} is a server at an address. Remove it with server: null, then add the command.` }
  const launch = { command: server.command, args: server.args ?? [] }
  if (!own) return { saved: call.tools.writes.addCommand(principal, call.personKey, { name: call.name, launch, envNames: server.env_names ?? [], projectPath: call.project.path }), added: true }
  const cwd = own.launch?.cwd
  return { saved: call.tools.writes.changeCommand(own, { launch: cwd ? { ...launch, cwd } : launch, envNames: server.env_names }, principal), added: false }
}

/** The project's own server at an address, new or replaced. */
async function saveAddress(call: UpdateCall, server: ServerInput & { url: string }): Promise<{ saved: Integration; added: boolean } | AgentToolResult> {
  const { own, principal } = call
  if (own && own.kind === 'stdio') return { ok: false, text: `${own.name} is a command. Remove it with server: null, then add the address.` }
  if (own) return { saved: await call.tools.writes.changeAddress(own, server.url, authChoice(server), principal), added: false }
  return { saved: await call.tools.writes.addServer(principal, call.personKey, { name: call.name, url: server.url, auth: authChoice(server) }, call.project.path), added: true }
}

/**
 * After a save: the project's own server replaces the inherited one of that
 * name here, so each tool shows once; `enabled` sets its state here; and a
 * server that needs a sign-in or values asks for them in a card.
 */
async function afterSave(call: UpdateCall, server: ServerInput, { saved, added }: { saved: Integration; added: boolean }): Promise<AgentToolResult> {
  const { inherited, project, principal, tools } = call
  const facts: UpdateFacts = { saved: saved.name, added }
  if (added && server.enabled !== false && inherited && !isOffHere(inherited, project)) {
    tools.writes.switchInProject(inherited, project.key, false, principal)
    facts.inheritedOff = `${inherited.name} of the user's other work is now off in this project.`
  }
  const current = server.enabled === undefined ? saved : tools.writes.switchInProject(saved, project.key, server.enabled, principal)
  log.info('project_mcp_server_saved', { integrationId: current.id, added, command: current.kind === 'stdio', replacedInherited: facts.inheritedOff !== undefined })
  if (current.kind === 'stdio') {
    facts.started = false
    facts.note = 'Solus does not start a command that an agent gave. Tell the user to read it and start it in Settings → MCP; its tools join this project\'s runs after that.'
  }
  // A value is never in the conversation: the person gives it in the card.
  if (current.auth.kind !== 'none') {
    const connection = await tools.askToConnect(current, call.sessionId)
    const report: ConnectionAnswer = connection.ok ? JSON.parse(connection.text) : {}
    facts.connection = connection.ok ? report : connection.text
  }
  return answerOf(call, facts)
}

async function updateServer(input: z.infer<z.ZodObject<typeof updateFields>>, context: AgentToolContext): Promise<AgentToolResult> {
  let server: ServerInput | null = null
  if (input.server) {
    const parsed = serverSchema.safeParse(input.server)
    if (!parsed.success) return { ok: false, text: z.prettifyError(parsed.error) }
    const refusal = inputRefusal(parsed.data)
    if (refusal) return { ok: false, text: refusal }
    server = parsed.data
  }
  const scope = await callScope('update_project_mcp_server', input.path, context)
  if ('ok' in scope) return scope
  const servers = serversOf(scope.tools.store, scope.principal, scope.personKey, scope.project)
  const call: UpdateCall = {
    ...scope,
    name: input.name,
    own: servers.find((integration) => integration.projectKey !== undefined && named(integration, input.name)),
    inherited: servers.find((integration) => integration.projectKey === undefined && named(integration, input.name)),
    sessionId: context.sessionId(),
  }
  if (server === null) return removeOwn(call)
  const { command, url } = server
  const save = command !== undefined ? saveCommand(call, { ...server, command })
    : url !== undefined ? await saveAddress(call, { ...server, url })
      : null
  if (save === null) return switchHere(call, server.enabled ?? true)
  return 'ok' in save ? save : afterSave(call, server, save)
}

export const updateProjectMcpServerAgentTool: AgentTool<typeof updateFields> = {
  name: 'update_project_mcp_server',
  description: 'Change the MCP servers of one project only (default: this session\'s). `server: null` removes its own server. `{ enabled }` alone switches a server here. `url` (+ `auth` or `header_names`) or `command` (+ `args`, `env_names`) adds or replaces its own server, which turns off a server of that name from the user\'s other work here. Give names only: the user enters values in a card.',
  inputFields: updateFields,
  strictInput: true,
  // It changes which servers, and which commands, this project's runs get.
  requiresApproval: true,
  execute: (input, context) => guarded(() => updateServer(input, context)),
}
