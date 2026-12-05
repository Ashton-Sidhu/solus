import { z } from 'zod'
import { ATLASSIAN_CLI_SERVER_ADDRESS, ATLASSIAN_CLI_SERVER_ID } from '@solus/contracts/atlassian-cli'
import type { IntegrationEnvValue } from '@solus/contracts/integration-types'
import { ANY_ORGANIZATION } from '../../admission/principal'
import type { McpCredentialRef, ConnectionCredentials } from '../../connection-credentials/connection-credentials'
import type { IntegrationConnectionStore } from '../connection-store'
import type { IntegrationStore } from '../integration-store'
import type { IntegrationConnectionEvents } from '../oauth'
import type { CliConnectionRecord, CliConnectionStore } from './atlassian-cli-setup'
import type { CliCredential } from './cli-home'

/**
 * Where a person's Atlassian CLI connection is kept
 * (docs/plans/atlassian-cli-server.md decision 8): in the vault on this host,
 * as a command's values are, so it is one person's, never leaves the host, and
 * is never read back by a client. A complete connection also makes the
 * person's connection row, which is what every client and the gateway read.
 */

/** One place in the vault for a person: the connection is theirs on this host, whatever record names the server. */
const VAULT_REF: McpCredentialRef = { kind: 'mcp', integrationId: ATLASSIAN_CLI_SERVER_ID, slug: ATLASSIAN_CLI_SERVER_ID, serverUrl: ATLASSIAN_CLI_SERVER_ADDRESS }

/** The name of the value that holds all of the record that is not a secret. */
const FACTS = 'SOLUS_CLI_CONNECTION'
const STORAGE_KEY = 'TWG_AUTH_STORAGE_KEY'
const USER = 'TWG_USER'
const TOKEN = 'TWG_TOKEN'

const siteSchema = z.object({ name: z.string(), url: z.string(), cloudId: z.string() })
const factsSchema = z.object({
  method: z.enum(['oauth', 'apiToken']),
  account: z.string(),
  site: siteSchema.nullable(),
  sites: z.array(siteSchema),
  rovoCommands: z.boolean(),
})

function valuesOf(record: CliConnectionRecord): IntegrationEnvValue[] {
  const { credential, ...facts } = record
  const secrets: IntegrationEnvValue[] = credential.kind === 'oauth'
    ? [{ name: STORAGE_KEY, value: credential.storageKey }]
    : [{ name: USER, value: credential.email }, { name: TOKEN, value: credential.token }]
  return [...secrets, { name: FACTS, value: JSON.stringify(facts) }]
}

function credentialOf(method: CliConnectionRecord['method'], valueOf: (name: string) => string | undefined): CliCredential | null {
  if (method === 'oauth') {
    const storageKey = valueOf(STORAGE_KEY)
    return storageKey ? { kind: 'oauth', storageKey } : null
  }
  const email = valueOf(USER)
  const token = valueOf(TOKEN)
  return email && token ? { kind: 'apiToken', email, token } : null
}

function recordOf(values: IntegrationEnvValue[]): CliConnectionRecord | null {
  const valueOf = (name: string) => values.find((value) => value.name === name)?.value
  const stored = valueOf(FACTS)
  if (!stored) return null
  let json: unknown
  try {
    json = JSON.parse(stored)
  } catch {
    return null
  }
  const facts = factsSchema.safeParse(json)
  if (!facts.success) return null
  const credential = credentialOf(facts.data.method, valueOf)
  return credential ? { ...facts.data, credential } : null
}

export interface CliConnectionsDeps {
  credentials: Pick<ConnectionCredentials, 'saveEnvironment' | 'readEnvironment' | 'removeEnvironment'>
  rows: Pick<IntegrationConnectionStore, 'get' | 'upsert'>
  integrations: Pick<IntegrationStore, 'list'>
  events: Pick<IntegrationConnectionEvents, 'connectionChanged'>
}

/** The store the setup keeps its records in. */
export function cliConnectionStore(deps: CliConnectionsDeps): CliConnectionStore {
  return {
    read(personKey) {
      const values = deps.credentials.readEnvironment(personKey, VAULT_REF)
      return values && recordOf(values)
    },
    save(personKey, record) {
      deps.credentials.saveEnvironment(personKey, VAULT_REF, valuesOf(record))
      // The connection works once it has a site: then each of the person's `cli` records reads as connected.
      if (!record.site) return
      for (const integration of deps.integrations.list(ANY_ORGANIZATION, personKey)) {
        if (integration.auth.kind !== 'cli') continue
        const row = deps.rows.get(integration.id, personKey)
        if (row?.status === 'connected' && row.label === record.account) continue
        const connection = deps.rows.upsert(integration.id, personKey, { status: 'connected', source: 'host', label: record.account, info: { displayName: record.account }, error: null })
        deps.events.connectionChanged(personKey, { integrationId: integration.id, connection })
      }
    },
    remove(personKey) {
      // The person's rows go with the disconnect that asked for this (`IntegrationConnections.disconnect`).
      deps.credentials.removeEnvironment(personKey, VAULT_REF)
    },
  }
}
