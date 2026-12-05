import { z } from 'zod'
import { integrationSlug, integrationUrlSchema, type CatalogEntry, type Integration, type IntegrationCustomServerNeeded, type IntegrationUrlCreateRequest } from '@solus/contracts/integration-types'
import { SetupHandoff, setupNeedOfUndetermined } from '@solus/contracts/integrations/setup-handoff'
import { ANY_ORGANIZATION, INTERNAL_PRINCIPAL, type Principal } from '../admission/principal'
import { workspaceToolAuthority } from '../admission/workspace-tool-authority'
import { reportIntegrationConnection } from '../connections/connection-tools'
import type { AgentTool, AgentToolResult } from '../execution/agents/tools/agent-tool'
import { createLogger } from '../logger'
import { currentPersonKey } from '../connection-credentials/acting-scope'
import { CATALOG_UNAVAILABLE_MESSAGE, IntegrationCatalogUnavailableError, type IntegrationCatalog } from './catalog'
import { GOOGLE_WORKSPACE_CATALOG, retiredGoogleConnectorMessage } from './google-workspace'
import { IntegrationProbeRefusedError } from './integration-create'
import { integrationGateway } from './integration-tools'

const log = createLogger('integrations', 'connect-integration-tool.ts')

/** Catalog matches offered when the name is not exact (docs/plans/mcp-integrations.md §13.2). */
const MATCH_LIMIT = 5

const ADD_BY_URL_HINT = 'The user can add a server by its URL in Settings → MCP, or call this tool with `custom: true` to ask for the address in a card.'

interface ConnectIntegrationDeps {
  catalog: Pick<IntegrationCatalog, 'list'>
  /** `IntegrationWrites.addServer` of the host: the same create path as Settings. */
  create(principal: Principal, owner: string, request: IntegrationUrlCreateRequest): Promise<Integration>
}

let deps: ConnectIntegrationDeps | null = null

/** Installed once at boot, beside the integration handlers; null leaves the tool unavailable. */
export function installConnectIntegrationTool(next: ConnectIntegrationDeps | null): void {
  deps = next
}

const argsSchema = z.object({
  service: z.string().trim().min(1).max(200).optional(),
  custom: z.boolean().optional(),
  url: integrationUrlSchema.optional(),
})

function sameName(name: string, service: string): boolean {
  return name.toLowerCase() === service.toLowerCase()
}

/** The service as the person named it: an exact name, slug, or catalog entry id. Never a partial match. */
function isExactEntry(entry: CatalogEntry, service: string): boolean {
  return entry.id === service || entry.slug === service || sameName(entry.name, service)
}

function isInstalledService(integration: Integration, service: string): boolean {
  return integration.slug === integrationSlug(service) || sameName(integration.name, service)
}

/**
 * Connect the acting person to a service by name (docs/plans/mcp-integrations.md
 * §13.2): their installed integration if they have one, else the one catalog
 * entry the name matches exactly, which it adds for them. Either way the end is
 * the connect card; the person signs in there, never in the conversation.
 */
async function connectIntegration(service: string, sessionId: string | undefined): Promise<AgentToolResult> {
  const personKey = currentPersonKey()
  const gateway = integrationGateway()
  if (personKey === null) return { ok: false, text: 'An integration belongs to a person, and this turn acts for none.' }
  if (!gateway || !deps) return { ok: false, text: 'Integrations are not available on this host.' }

  const installed = gateway.store.list(ANY_ORGANIZATION, personKey)
  const google = GOOGLE_WORKSPACE_CATALOG.find((entry) => isExactEntry(entry, service))
  const named = google
    ? installed.find((integration) => integration.url === google.url)
    : installed.find((integration) => !retiredGoogleConnectorMessage(integration.url) && isInstalledService(integration, service))
  if (named) return reportIntegrationConnection(named, sessionId)

  let entries: CatalogEntry[]
  try {
    // Google-hosted servers have built-in entries. Other exact matches can rank below popular partial ones.
    entries = google ? [google] : (await deps.catalog.list({ query: service })).entries
  } catch (error) {
    if (error instanceof IntegrationCatalogUnavailableError) return { ok: false, text: `${CATALOG_UNAVAILABLE_MESSAGE} ${ADD_BY_URL_HINT}` }
    throw error
  }
  const exact = entries.filter((entry) => isExactEntry(entry, service))
  const chosen = exact.length === 1 ? exact[0] : null
  if (!chosen) {
    if (!entries.length) return { ok: false, text: `No integration in the catalog matches '${service}'. ${ADD_BY_URL_HINT}` }
    return {
      ok: true,
      text: JSON.stringify({
        matches: entries.slice(0, MATCH_LIMIT).map((entry) => ({ service: entry.id, name: entry.name, domain: entry.domain, description: entry.description })),
        note: 'No exact match. Ask the user which one they mean, then call connect_integration again with its `service` value.',
      }),
    }
  }

  // The same server under another name is still the one they have.
  const sameServer = installed.find((integration) => integration.url === chosen.url)
  if (sameServer) return reportIntegrationConnection(sameServer, sessionId)

  try {
    const integration = await deps.create(workspaceToolAuthority() ?? INTERNAL_PRINCIPAL, personKey, { name: chosen.name, url: chosen.url })
    log.info('integration_added_by_agent', { integrationId: integration.id, sessionId })
    return reportIntegrationConnection(integration, sessionId, { added: true })
  } catch (error) {
    // A refused probe or a store refusal: the message is written for the person.
    const text = `${chosen.name} could not be added: ${error instanceof Error ? error.message : String(error)}`
    const need = error instanceof IntegrationProbeRefusedError ? setupNeedOfUndetermined(error.reason) : null
    return { ok: false, text: need ? `${text}\n\n${new SetupHandoff(need, chosen).steps}` : text }
  }
}

/**
 * Ask the person for a server that is not in the catalog, such as one on the
 * host's loopback. The agent never adds such a server: the address is the
 * person's to confirm, so `name` and `url` only prefill the card.
 */
async function askForCustomServer(name: string | undefined, url: string | undefined, sessionId: string | undefined): Promise<AgentToolResult> {
  const personKey = currentPersonKey()
  const gateway = integrationGateway()
  if (personKey === null) return { ok: false, text: 'An integration belongs to a person, and this turn acts for none.' }
  if (!gateway) return { ok: false, text: 'Integrations are not available on this host.' }
  const sameServer = url ? gateway.store.list(ANY_ORGANIZATION, personKey).find((integration) => integration.url === url) : undefined
  if (sameServer) return reportIntegrationConnection(sameServer, sessionId)
  if (!sessionId) return { ok: false, text: 'There is no conversation to ask in. The user can add a server by its URL in Settings → MCP.' }
  const request: IntegrationCustomServerNeeded = { sessionId }
  if (name) request.name = name
  if (url) request.url = url
  gateway.askForCustomServer(request)
  return { ok: true, text: JSON.stringify({ askedUser: true, note: 'Asked the user for the server address in a card. Wait for them; its tools are available from their next message.' }) }
}

export const connectIntegrationAgentTool: AgentTool = {
  name: 'connect_integration',
  description:
    'Connect the user to an external service by name, such as "Linear" or "Notion", when they ask to use it and no tool for it is available. For a server that is not in the catalog, such as a local MCP server, pass `custom: true`: a card asks the user for its address. Uses their integration when they have one, else adds the one catalog entry the name matches exactly, then asks the user to sign in with a card in the conversation. When the name is not exact it returns catalog matches; ask the user which one and call again with its `service` value. Never ask for a token, key, or password in the conversation. A newly added integration\'s tools are available from the user\'s next message.',
  inputFields: {
    service: z.string().optional().describe('The service name, an integration slug, or a `service` value from earlier matches. Required unless `custom` is true; with it, the name for the card.'),
    custom: z.boolean().optional().describe('true opens a card where the user enters a server address.'),
    url: z.string().optional().describe('With `custom`: the address, if the user gave it, to prefill the card.'),
  } as const,
  // It can add a server to the person's integrations.
  requiresApproval: true,
  execute: async (input, context) => {
    const args = argsSchema.safeParse(input)
    if (!args.success) return { ok: false, text: '`service` must be a non-empty name, and `url` an HTTPS address, or HTTP on localhost.' }
    if (args.data.custom) return askForCustomServer(args.data.service, args.data.url, context.sessionId())
    if (!args.data.service) return { ok: false, text: '`service` must be a non-empty name.' }
    return connectIntegration(args.data.service, context.sessionId())
  },
}
