import { solusServerAddress, solusServerIdOf, type CatalogEntry, type IntegrationProbeResult, type RemoteIntegrationAuth } from '@solus/contracts/integration-types'
import { ATLASSIAN_CLI_SERVER_ADDRESS } from '@solus/contracts/atlassian-cli'
import { googleFormsServer } from './google-forms'
import { googleMeetServer } from './google-meet'
import { googleSearchConsoleServer } from './google-search-console'
import type { SolusServerDefinition } from './solus-server'
import { hasFirstPartyClient } from '../first-party'

export const SOLUS_SERVERS: readonly SolusServerDefinition[] = [
  googleFormsServer,
  googleMeetServer,
  googleSearchConsoleServer,
]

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

export function isCliServerAddress(address: string): boolean {
  return address === ATLASSIAN_CLI_SERVER_ADDRESS
}

export function solusServerFor(address: string): SolusServerDefinition | null {
  const id = solusServerIdOf(address)
  return id ? SOLUS_SERVERS.find((server) => server.id === id) ?? null : null
}

export function solusServerAuth(server: SolusServerDefinition): RemoteIntegrationAuth {
  const auth: RemoteIntegrationAuth = { kind: 'oauth', discover: server.auth.discover, registration: 'client-required' }
  if (server.auth.firstParty && hasFirstPartyClient(server.auth.firstParty)) auth.firstParty = server.auth.firstParty
  return auth
}

export function probeSolusServer(address: string): IntegrationProbeResult {
  const server = solusServerFor(address)
  if (!server) return { outcome: 'undetermined', reason: 'not_mcp', signals: [] }
  return { outcome: 'oauth', auth: solusServerAuth(server), signals: [] }
}
