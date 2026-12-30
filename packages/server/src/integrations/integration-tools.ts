import { z } from 'zod'
import { mcpAppToolMetadataSchema } from '@solus/contracts/mcp-apps'
import { integrationToolName, type Integration, type IntegrationFacts, type IntegrationToolSummary } from '@solus/contracts/integration-types'
import { HOST_USE } from '@solus/contracts/permissions'
import { ownerKeyOf, type Actor } from '../admission/actor'
import { ANY_ORGANIZATION, recordScopeOf } from '../admission/principal'
import { createLogger } from '../logger'
import { runPlaceOf, type RunPlace } from './integration-places'
import type { AgentTool, RunToolChanges } from '../execution/agents/tools/agent-tool'
import type { IntegrationGateway, UpstreamTool } from './gateway'
import { retiredGoogleConnectorMessage } from './google-workspace'
import { mayRunCommands, type CommandStarter } from './command-admission'
import { cliSkipLog, cliSkipOf, type CliSkip, type RunCliSkip } from './cli-skips'
import { loadSkill, type SkillRequest } from './integration-skills'
import { resourceAgentTools } from './resource-tools'
import { askForProjectServers, syncProjectServers } from './project-servers'
import { watchRunTools } from './run-tool-watch'

const log = createLogger('integrations', 'integration-tools.ts')

const DESCRIPTION_MAX_LENGTH = 1000
const RETURNS_LINE_MAX_LENGTH = 500

let gateway: IntegrationGateway | null = null

export function setIntegrationGateway(next: IntegrationGateway | null): void {
  gateway = next
}

export function integrationGateway(): IntegrationGateway | null {
  return gateway
}

const reportedCollisions = new Set<string>()
const FAILURE_COOLDOWN_MS = 30_000
const failedListsByGateway = new WeakMap<IntegrationGateway, Map<string, number>>()

function failureCacheFor(source: IntegrationGateway): Map<string, number> {
  let cache = failedListsByGateway.get(source)
  if (!cache) {
    cache = new Map<string, number>()
    failedListsByGateway.set(source, cache)
    const clear = (integrationId: string) => {
      for (const key of cache!.keys()) {
        if (key.startsWith(`${integrationId}\0`)) cache!.delete(key)
      }
    }
    source.onFactsChanged?.(clear)
  }
  return cache
}

const failureKey = (integrationId: string, personKey: string | null) => `${integrationId}\0${personKey ?? ''}`

export const RUN_LIST_TIMEOUT_MS = 10_000

async function toolsForRun(source: IntegrationGateway, integration: Integration, personKey: string | null): Promise<{ tools: UpstreamTool[]; facts: IntegrationFacts } | null> {
  const cache = failureCacheFor(source)
  const key = failureKey(integration.id, personKey)
  const failedAt = cache.get(key)
  if (failedAt !== undefined && Date.now() - failedAt < FAILURE_COOLDOWN_MS) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), RUN_LIST_TIMEOUT_MS) })
  try {
    const tools = await Promise.race([source.toolsFor(integration.id, personKey), late])
    if (!tools) {
      cache.set(key, Date.now())
      log.warn('integration_tools_late', { integrationId: integration.id, personKey })
    } else {
      cache.delete(key)
    }
    return tools && { tools, facts: source.savedFactsFor(integration.id, personKey) }
  } catch (error) {
    cache.set(key, Date.now())
    log.warn('integration_tools_unavailable', { integrationId: integration.id, personKey, error: error instanceof Error ? error.message : String(error) })
    return null
  } finally {
    clearTimeout(timer)
  }
}

export interface IntegrationInstruction { name: string; slug: string; text: string }

function joinsFolderRun(integration: Integration, folderKey: () => string | null): boolean {
  if (integration.projectId !== undefined) return false
  if (integration.folderKey !== undefined && integration.folderKey !== folderKey()) return false
  const offIn = integration.offInFolders ?? []
  if (offIn.length === 0) return true
  const key = folderKey()
  return key === null || !offIn.includes(key)
}

function joinsProjectRun(integration: Integration, projectId: string, memberFolderKeys: ReadonlySet<string>): boolean {
  if ((integration.offInProjects ?? []).includes(projectId)) return false
  if (integration.projectId !== undefined) return integration.projectId === projectId
  return integration.folderKey === undefined || memberFolderKeys.has(integration.folderKey)
}

function withoutReplaced(integrations: Integration[]): Integration[] {
  const specific = new Set(integrations.filter((integration) => integration.folderKey !== undefined || integration.projectId !== undefined).map((integration) => integration.name.toLowerCase()))
  return integrations.filter((integration) => integration.folderKey !== undefined || integration.projectId !== undefined || !specific.has(integration.name.toLowerCase()))
}

export async function integrationsForRun(source: Pick<IntegrationGateway, 'store'>, actor: Actor, place: RunPlace): Promise<Integration[]> {
  const mayRun = (integration: Integration) => integration.kind !== 'stdio' || (mayRunCommands(actor.principal) && !source.store.needsCommandApproval?.(integration))
  const integrations = source.store.list(recordScopeOf(actor.principal), ownerKeyOf(actor))
    .filter((integration) => !retiredGoogleConnectorMessage(integration.url) && mayRun(integration))
  const { project } = place
  if (!project) return integrations.filter((integration) => joinsFolderRun(integration, place.folderKey))
  const members = integrations.some((integration) => integration.folderKey !== undefined) ? await project.memberFolderKeys() : new Set<string>()
  return withoutReplaced(integrations.filter((integration) => joinsProjectRun(integration, project.id, members)))
}

const isProjectServer = ({ projectId, folderKey }: Integration): boolean => projectId !== undefined || folderKey !== undefined

export async function integrationToolbox(actor: Actor, projectPath?: string | null, projectId?: string | null, sessionId?: string, skill?: SkillRequest | null, signal?: AbortSignal, servers: 'all' | 'project' = 'all'): Promise<{
  tools: AgentTool[]
  toolChanges?: RunToolChanges
  instructions: IntegrationInstruction[]
  cliSkip: RunCliSkip
  skill?: { prefix: string; instructions: string }
}> {
  const current = gateway
  const skipsAll = servers === 'project'
  if (!current && skill) throw new Error('MCP skills are unavailable on this host.')
  if (!current) return { tools: [], instructions: [], cliSkip: runCliSkip(null, [], [], skipsAll) }
  const personKey = ownerKeyOf(actor)
  const place = await runPlaceOf(actor.principal, projectPath, projectId)
  const projectServers = place.project ? await syncProjectServers(actor, place.project.record) : []
  if (place.project && sessionId && projectServers.length && servers === 'all') {
    void askForProjectServers(current, projectServers, place.project.id, personKey, sessionId)
      .catch((error) => log.warn('project_servers_ask_failed', { sessionId, error: error instanceof Error ? error.message : String(error) }))
  }
  const joined = await integrationsForRun(current, actor, place)
  const integrations = servers === 'project' ? joined.filter(isProjectServer) : joined
  const revisions = integrations.map((integration) => current.toolRevision(integration.id))
  const [listed, loaded] = await Promise.all([
    Promise.all(integrations.map((integration) => toolsForRun(current, integration, personKey))),
    skill ? loadSkill(current, personKey, integrations, skill, signal, actor.principal) : null,
  ])
  const listedTools = listed.map((server) => server?.tools ?? [])
  const { tools: serverTools, included } = agentToolsOf(current, actor, integrations, listedTools)
  const listedIntegrations = integrations.filter((_integration, index) => listed[index] !== null)
  const facts = listed.flatMap((server) => server?.facts ?? [])
  const instructions: IntegrationInstruction[] = []
  listedIntegrations.forEach((integration, index) => {
    const text = facts[index].instructions
    if (text && included.has(integration.id)) instructions.push({ name: integration.name, slug: integration.slug, text })
  })
  const resourceServers = listedIntegrations.filter((_integration, index) => facts[index].capabilities.resources)
  const watchServers = listedIntegrations.filter((_integration, index) => facts[index].capabilities.resources && facts[index].capabilities.resourceSubscribe)
  const resourceTools = loaded ? [loaded.tool] : resourceAgentTools(resourceServers, watchServers, current, actor.principal)
  const toolChanges: RunToolChanges = {
    watch: (changed) => watchRunTools(current, integrations, revisions, async (index) => {
      const integration = current.store.get(integrations[index].id, ANY_ORGANIZATION) ?? integrations[index]
      failureCacheFor(current).delete(failureKey(integration.id, personKey))
      const next = (await toolsForRun(current, integration, personKey))?.tools
      if (!next || JSON.stringify(next) === JSON.stringify(listedTools[index])) return
      listedTools[index] = next
      integrations[index] = integration
      log.info('integration_tools_changed_in_run', { sessionId, integrationId: integration.id, count: next.length })
      return () => changed(withResourceTools(agentToolsOf(current, actor, integrations, listedTools).tools, resourceTools))
    }),
  }
  const skips = integrations.filter((integration) => included.has(integration.id)).map(cliSkipOf).filter((skip): skip is CliSkip => skip !== null)
  return {
    tools: withResourceTools(serverTools, resourceTools), toolChanges, instructions,
    ...(loaded && { skill: { prefix: loaded.prefix, instructions: loaded.instructions } }),
    cliSkip: runCliSkip(personKey, integrations.map((integration) => integration.id), skips, skipsAll),
  }
}

function agentToolsOf(source: IntegrationGateway, actor: Actor, integrations: Integration[], listed: UpstreamTool[][]) {
  const personKey = ownerKeyOf(actor)
  const tools: AgentTool[] = []
  const included = new Set<string>()
  const names = new Set<string>()
  integrations.forEach((integration, index) => {
    const disabled = new Set(integration.disabledTools)
    const account = source.accountOf(integration.id, personKey)
    const described = account ? { ...integration, name: `${integration.name} (${account})` } : integration
    for (const upstream of listed[index]) {
      if (disabled.has(upstream.name)) continue
      const appMetadata = mcpAppToolMetadataSchema.safeParse(upstream._meta)
      if (appMetadata.success && appMetadata.data.ui?.visibility && !appMetadata.data.ui.visibility.includes('model')) continue
      const agentTool = upstreamToolToAgentTool(described, upstream, source, actor.principal)
      if (names.has(agentTool.name)) {
        if (!reportedCollisions.has(agentTool.name)) {
          reportedCollisions.add(agentTool.name)
          log.warn('integration_tool_name_taken', { integrationId: integration.id, tool: upstream.name, name: agentTool.name })
        }
        continue
      }
      if (appMetadata.success && (appMetadata.data.ui?.resourceUri ?? appMetadata.data['ui/resourceUri'])) agentTool.hasMcpApp = true
      names.add(agentTool.name)
      tools.push(agentTool)
      included.add(integration.id)
    }
  })
  return { tools, included }
}

function withResourceTools(tools: AgentTool[], resourceTools: AgentTool[]): AgentTool[] {
  const names = new Set(tools.map((tool) => tool.name))
  return [...tools, ...resourceTools.filter((tool) => !names.has(tool.name))]
}

function runCliSkip(personKey: string | null, joined: string[], servers: CliSkip[], all: boolean): RunCliSkip {
  return { servers, all, report: (provider, applied) => cliSkipLog.record(personKey, provider, joined, applied) }
}

export function upstreamToolToAgentTool(
  integration: Pick<Integration, 'id' | 'name' | 'slug'>,
  upstream: UpstreamTool,
  calls: Pick<IntegrationGateway, 'call'>,
  starter: CommandStarter = null,
): AgentTool {
  const fields = inputFieldsFor(upstream.inputSchema)
  const agentTool: AgentTool = {
    name: integrationToolName(integration.slug, upstream.name),
    description: descriptionOf(integration.name, upstream),
    inputFields: fields ?? {},
    alwaysLoad: false,
    requiresApproval: toolSummary(upstream).destructive,
    access: { permission: HOST_USE },
    execute: (input, context) => calls.call(integration.id, upstream.name, input, context, starter),
  }
  if (!fields) agentTool.passthroughInput = true
  return agentTool
}

function descriptionOf(integrationName: string, upstream: UpstreamTool): string {
  const description = `${integrationName}: ${upstream.description ?? upstream.title ?? upstream.name}`
  const { $schema: _dialect, ...outputSchema } = upstream.outputSchema ?? {}
  const returns = upstream.outputSchema ? `Returns JSON: \`${JSON.stringify(outputSchema)}\`` : ''
  if (!returns || returns.length > RETURNS_LINE_MAX_LENGTH) return description.slice(0, DESCRIPTION_MAX_LENGTH)
  return `${description.slice(0, DESCRIPTION_MAX_LENGTH - returns.length - 1)}\n${returns}`
}

export function inputFieldsFor(inputSchema: UpstreamTool['inputSchema']): AgentTool['inputFields'] | null {
  try {
    const schema = z.fromJSONSchema(inputSchema as Parameters<typeof z.fromJSONSchema>[0])
    // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- Zod names an object schema's fields `shape`.
    return schema instanceof z.ZodObject ? schema.shape : null
  } catch {
    return null
  }
}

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
