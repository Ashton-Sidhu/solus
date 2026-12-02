import { solusServerAddress, solusServerIdOf, type CatalogEntry, type IntegrationProbeResult, type RemoteIntegrationAuth } from '@solus/contracts/integration-types'
import { ATLASSIAN_CLI_SERVER_ADDRESS } from '@solus/contracts/atlassian-cli'
import { googleFormsServer } from './google-forms'
import { googleMeetServer } from './google-meet'
import { googleSearchConsoleServer } from './google-search-console'
import type { SolusServerDefinition } from './solus-server'
import { hasFirstPartyClient } from '../first-party'

/**
 * The Solus MCP servers this build has (docs/plans/mcp-integrations.md §13.6).
 * A server is named by the address `solus:<id>` in its integration record.
 */
export const SOLUS_SERVERS: readonly SolusServerDefinition[] = [
  googleFormsServer,
  googleMeetServer,
  googleSearchConsoleServer,
]

/** The servers this build has, as the catalog lists them: Solus entries, before the published Solus catalog. */
export function solusServerCatalogEntries(): CatalogEntry[] {
  return SOLUS_SERVERS.map((server) => ({
    id: `solus:${server.id}`,
    kind: 'solus',
    slug: server.id,
    name: server.name,
    description: server.description,
    domain: server.domain,
    icon: server.icon,
    categories: server.categories,
    popularity: null,
    url: solusServerAddress(server.id),
    source: 'solus',
  }))
}

/**
 * The address of a server that runs a vendor's CLI on the host
 * (docs/plans/atlassian-cli-server.md). It is a Solus MCP server by its
 * address, but it has no OAuth definition: its sign-in is the CLI's, and its
 * setup has steps of its own. The catalog does not list it, because Atlassian
 * is one entry with two connection methods.
 */
export function isCliServerAddress(address: string): boolean {
  return address === ATLASSIAN_CLI_SERVER_ADDRESS
}

/** The server an integration's address names, or null for a remote server or one this build lacks. */
export function solusServerFor(address: string): SolusServerDefinition | null {
  const id = solusServerIdOf(address)
  return id ? SOLUS_SERVERS.find((server) => server.id === id) ?? null : null
}

/**
 * Every Solus server signs in with OAuth at its vendor. None of the vendors
 * registers clients on request, so the person's own client is needed until
 * Solus's client for that vendor exists (§13.1).
 */
export function solusServerAuth(server: SolusServerDefinition): RemoteIntegrationAuth {
  const auth: RemoteIntegrationAuth = { kind: 'oauth', discover: server.auth.discover, registration: 'client-required' }
  if (server.auth.firstParty && hasFirstPartyClient(server.auth.firstParty)) auth.firstParty = server.auth.firstParty
  return auth
}

/**
 * What the probe answers for a `solus:` address: the server's own auth,
 * decided by its code, with no request. An address this build does not have
 * is refused as not an MCP server.
 */
export function probeSolusServer(address: string): IntegrationProbeResult {
  const server = solusServerFor(address)
  if (!server) return { outcome: 'undetermined', reason: 'not_mcp', signals: [] }
  return { outcome: 'oauth', auth: solusServerAuth(server), signals: [] }
}
