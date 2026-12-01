import { z } from 'zod'
import { mcpAppToolMetadataSchema } from '@solus/contracts/mcp-apps'
import { ACCOUNT_INPUT, integrationToolName, type Integration, type IntegrationToolSummary } from '@solus/contracts/integration-types'
import { HOST_USE } from '@solus/contracts/permissions'
import { ownerKeyOf, type Actor } from '../admission/actor'
import { recordScopeOf } from '../admission/principal'
import { createLogger } from '../logger'
import { runPlaceOf, type RunPlace } from './integration-places'
import type { AgentTool } from '../execution/agents/tools/agent-tool'
import type { IntegrationGateway, UpstreamTool } from './gateway'
import { retiredGoogleConnectorMessage } from './google-workspace'
import { mayRunCommands, type CommandStarter } from './command-admission'
import { cliSkipLog, cliSkipOf, type CliSkip, type RunCliSkip } from './cli-skips'
import { resourceAgentTools } from './resource-tools'

const log = createLogger('integrations', 'integration-tools.ts')

const DESCRIPTION_MAX_LENGTH = 1000
/** The longest "Returns JSON" line a description gains (docs/plans/mcp-first-class.md §6). */
const RETURNS_LINE_MAX_LENGTH = 500

let gateway: IntegrationGateway | null = null

/** Installed once at boot; the integrations' tools join a run only after it. */
export function setIntegrationGateway(next: IntegrationGateway | null): void {
  gateway = next
}

export function integrationGateway(): IntegrationGateway | null {
  return gateway
}

/** Names already reported as taken, so a collision is logged once. */
const reportedCollisions = new Set<string>()

/** How long a run waits for one server's tool list before it starts without that server. */
export const RUN_LIST_TIMEOUT_MS = 10_000

/** A server's tools for a run, or null when it did not list them in time; the list goes on and the next run reads it. */
async function toolsForRun(source: IntegrationGateway, integration: Integration, personKey: string | null): Promise<UpstreamTool[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), RUN_LIST_TIMEOUT_MS) })
  try {
    const tools = await Promise.race([source.toolsFor(integration.id, personKey), late])
    if (!tools) log.warn('integration_tools_late', { integrationId: integration.id, personKey })
    return tools
  } catch (error) {
    log.warn('integration_tools_unavailable', { integrationId: integration.id, personKey, error: error instanceof Error ? error.message : String(error) })
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The agent tools of a run (§5.2.1): every integration the run's person owns
 * in their scope (docs/plans/access-model.md, D3), listed
 * with that person's connection, less the tools the owner turned off (§6.1).
 * A server that does not list its tools in time adds none to this run.
 */
export interface IntegrationInstruction { name: string; slug: string; text: string }

/**
 * Whether an integration joins a run of a project. One from a project joins
 * only the runs of that project, a worktree of it included
 * (docs/plans/mcp-first-class.md §8.4); a chat has no project. One its owner
 * turned off in a project joins no run of that project, and one of a codebase
 * joins no run of a plain project (docs/plans/project-mcp-servers.md).
 */
function joinsProjectRun(integration: Integration, projectKey: () => string | null): boolean {
  if (integration.codebaseId !== undefined) return false
  if (integration.projectKey !== undefined && integration.projectKey !== projectKey()) return false
  const offIn = integration.offInProjects ?? []
  if (offIn.length === 0) return true
  const key = projectKey()
  return key === null || !offIn.includes(key)
}

/**
 * Whether an integration joins a run of a session in a codebase (decision 9):
 * a server for all projects, the codebase's own, or a project server of one of
 * its members, when the owner did not turn it off in the codebase. The project
 * switches of the members do not apply.
 */
function joinsCodebaseRun(integration: Integration, codebaseId: string, memberProjectKeys: ReadonlySet<string>): boolean {
  if ((integration.offInCodebases ?? []).includes(codebaseId)) return false
  if (integration.codebaseId !== undefined) return integration.codebaseId === codebaseId
  return integration.projectKey === undefined || memberProjectKeys.has(integration.projectKey)
}

/**
 * In a codebase run, a server for all projects is left out when a server of
 * the codebase or of a member project with the same name joins (decision 10),
 * so each tool shows once. It is read at each run: turning the other off in the
 * codebase brings it back.
 */
function withoutReplaced(integrations: Integration[]): Integration[] {
  const specific = new Set(integrations.filter((integration) => integration.projectKey !== undefined || integration.codebaseId !== undefined).map((integration) => integration.name.toLowerCase()))
  return integrations.filter((integration) => integration.projectKey !== undefined || integration.codebaseId !== undefined || !specific.has(integration.name.toLowerCase()))
}

/**
 * The actor's integrations that join a run at `place`: the toolbox lists their
 * tools, the slash menu their MCP prompts, the `@` menu their resources. A
 * command joins only the runs of a person who still holds `host.admin`,
 * because it runs as code on the host (§7.2, §7.8).
 */
export async function integrationsForRun(source: Pick<IntegrationGateway, 'store'>, actor: Actor, place: RunPlace): Promise<Integration[]> {
  const mayRun = (integration: Integration) => integration.kind !== 'stdio' || mayRunCommands(actor.principal)
  const integrations = source.store.list(recordScopeOf(actor.principal), ownerKeyOf(actor))
    .filter((integration) => !retiredGoogleConnectorMessage(integration.url) && mayRun(integration))
  const { codebase } = place
  if (!codebase) return integrations.filter((integration) => joinsProjectRun(integration, place.projectKey))
  // The members are read from the disk only when a project server needs them.
  const members = integrations.some((integration) => integration.projectKey !== undefined) ? await codebase.memberProjectKeys() : new Set<string>()
  return withoutReplaced(integrations.filter((integration) => joinsCodebaseRun(integration, codebase.id, members)))
}

/**
 * `projectPath`: the run's working directory, whose project key a project integration must match.
 * `cliSkip`: each integration that adds a tool to this run, whose CLI copy the run leaves out (§8.5).
 * One that adds none (every tool off, not listed in time, not signed in) leaves the CLI's copy alone.
 */
export async function integrationToolbox(actor: Actor, projectPath?: string | null, codebaseId?: string | null): Promise<{ tools: AgentTool[]; instructions: IntegrationInstruction[]; cliSkip: RunCliSkip }> {
  const current = gateway
  if (!current) return { tools: [], instructions: [], cliSkip: runCliSkip(null, [], []) }
  const personKey = ownerKeyOf(actor)
  const integrations = await integrationsForRun(current, actor, await runPlaceOf(actor.principal, projectPath, codebaseId))
  const listed = await Promise.all(integrations.map((integration) => toolsForRun(current, integration, personKey)))
  const tools: AgentTool[] = []
  const included = new Set<string>()
  const names = new Set<string>()
  integrations.forEach((integration, index) => {
    const disabled = new Set(integration.disabledTools)
    for (const upstream of listed[index] ?? []) {
      if (disabled.has(upstream.name)) continue
      // An MCP App tool whose `visibility` leaves out `model` is for the app alone.
      const appMetadata = mcpAppToolMetadataSchema.safeParse(upstream._meta)
      if (appMetadata.success && appMetadata.data.ui?.visibility && !appMetadata.data.ui.visibility.includes('model')) continue
      const agentTool = upstreamToolToAgentTool(integration, upstream, current, current.accountChoices(integration.id, personKey), actor.principal)
      if (names.has(agentTool.name)) {
        if (!reportedCollisions.has(agentTool.name)) {
          reportedCollisions.add(agentTool.name)
          log.warn('integration_tool_name_taken', { integrationId: integration.id, tool: upstream.name, name: agentTool.name })
        }
        continue
      }
      names.add(agentTool.name)
      tools.push(agentTool)
      included.add(integration.id)
    }
  })
  // A server that listed in time gives its facts: its instructions when its tools joined, and whether it has resources (§11.2).
  const listedIntegrations = integrations.filter((_integration, index) => listed[index] !== null)
  const facts = await Promise.all(listedIntegrations.map((integration) => current.factsFor(integration.id, personKey)))
  const instructions: IntegrationInstruction[] = []
  listedIntegrations.forEach((integration, index) => {
    const text = facts[index].instructions
    if (text && included.has(integration.id)) instructions.push({ name: integration.name, slug: integration.slug, text })
  })
  const resourceServers = listedIntegrations.filter((_integration, index) => facts[index].capabilities.resources)
  const watchServers = listedIntegrations.filter((_integration, index) => facts[index].capabilities.resources && facts[index].capabilities.resourceSubscribe)
  for (const resourceTool of resourceAgentTools(resourceServers, watchServers, current, actor.principal)) {
    if (names.has(resourceTool.name)) continue
    names.add(resourceTool.name)
    tools.push(resourceTool)
  }
  const skips = integrations.filter((integration) => included.has(integration.id)).map(cliSkipOf).filter((skip): skip is CliSkip => skip !== null)
  return { tools, instructions, cliSkip: runCliSkip(personKey, integrations.map((integration) => integration.id), skips) }
}

/** `joined`: every integration of this run, so a report also clears the entry of one that added no tool this time. */
function runCliSkip(personKey: string | null, joined: string[], servers: CliSkip[]): RunCliSkip {
  return { servers, report: (provider, applied) => cliSkipLog.record(personKey, provider, joined, applied) }
}

/** One upstream tool as a Solus agent tool that calls it through the gateway. */
export function upstreamToolToAgentTool(
  integration: Pick<Integration, 'id' | 'name' | 'slug'>,
  upstream: UpstreamTool,
  calls: Pick<IntegrationGateway, 'call'>,
  /** The labels of the person's accounts when there are several (§13.3); the tool then takes `solus_account`. */
  accounts: string[] = [],
  /** Who the run acts for: a command's process starts only for them (`commandStartRefusal`). */
  starter: CommandStarter = null,
): AgentTool {
  const fields = inputFieldsFor(upstream.inputSchema)
  const readOnly = toolSummary(upstream).readOnly
  const accountField = accounts.length > 1
    ? { [ACCOUNT_INPUT]: z.enum(accounts).optional().describe(readOnly ? `Which ${integration.name} account. Leave out to read from every account.` : `Which ${integration.name} account. Required: the user has several.`) }
    : {}
  const agentTool: AgentTool = {
    name: integrationToolName(integration.slug, upstream.name),
    description: descriptionOf(integration.name, upstream),
    inputFields: { ...(fields ?? {}), ...accountField },
    alwaysLoad: false,
    requiresApproval: toolSummary(upstream).destructive,
    // The person's own connections, as the integration RPCs.
    access: { permission: HOST_USE },
    execute: (input, context) => calls.call(integration.id, upstream.name, input, context, starter),
  }
  if (!fields) agentTool.passthroughInput = true
  return agentTool
}

/** The server's description under the integration's name, and the shape of the data it returns when that is short. */
function descriptionOf(integrationName: string, upstream: UpstreamTool): string {
  const description = `${integrationName}: ${upstream.description ?? upstream.title ?? upstream.name}`
  const { $schema: _dialect, ...outputSchema } = upstream.outputSchema ?? {}
  const returns = upstream.outputSchema ? `Returns JSON: \`${JSON.stringify(outputSchema)}\`` : ''
  if (!returns || returns.length > RETURNS_LINE_MAX_LENGTH) return description.slice(0, DESCRIPTION_MAX_LENGTH)
  return `${description.slice(0, DESCRIPTION_MAX_LENGTH - returns.length - 1)}\n${returns}`
}

/** The Zod fields of an object JSON Schema, or null when it does not convert or is not an object. */
export function inputFieldsFor(inputSchema: UpstreamTool['inputSchema']): AgentTool['inputFields'] | null {
  try {
    // SAFETY: `inputSchema` is the server's JSON Schema; `fromJSONSchema` validates what it reads and throws on what it cannot.
    const schema = z.fromJSONSchema(inputSchema as Parameters<typeof z.fromJSONSchema>[0])
    // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- Zod names an object schema's fields `shape`.
    return schema instanceof z.ZodObject ? schema.shape : null
  } catch {
    return null
  }
}

/** What a person sees of an upstream tool: its name, text, and the server's two hints. */
export function toolSummary(tool: UpstreamTool): IntegrationToolSummary {
  const summary: IntegrationToolSummary = {
    name: tool.name,
    description: tool.description ?? '',
    readOnly: tool.annotations?.readOnlyHint === true,
    destructive: tool.annotations?.destructiveHint === true,
  }
  if (tool.title) summary.title = tool.title
  return summary
}
