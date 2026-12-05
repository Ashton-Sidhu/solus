import { Client, SdkHttpError, StreamableHTTPClientTransport, type Transport } from '@modelcontextprotocol/client'
import { integrationUrlSchema, type FoundTransport, type IntegrationToolSummary } from '@solus/contracts/integration-types'
import { cancellableFetch } from '../cancellable-fetch'
import { toolSummary } from '../integration-tools'
import { stdioTransport } from '../stdio-process'
import type { EntrySecrets } from './config-entry'
import { protectHostCredentials, resolveHostCredentials, type HostCredentialReference } from '../host-credentials'

const TEST_TIMEOUT_MS = 30_000

function httpTransport(url: string, authorization: string | undefined, values: readonly { name: string; value: string }[]) {
  const headers = new Headers()
  if (authorization) headers.set('Authorization', authorization)
  for (const { name, value } of values) {
    try {
      headers.set(name, value)
    } catch {
      throw new Error('A host environment value could not be used as an HTTP header.')
    }
  }
  return new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers, redirect: 'error' }, fetch: cancellableFetch() })
}

export async function testFoundServer(transport: FoundTransport, secrets: EntrySecrets, cwd: string, references: HostCredentialReference[] = [], env?: NodeJS.ProcessEnv): Promise<IntegrationToolSummary[]> {
  if (transport.kind === 'sse') throw new Error('It uses the HTTP+SSE transport, which MCP deprecated.')
  const resolved = references.length ? await resolveHostCredentials(references, env) : null
  const values = new Map([...secrets.env, ...(resolved?.values.map(({ name, value }) => [name, value] as const) ?? [])])
  if (transport.kind === 'http' && resolved && !integrationUrlSchema.safeParse(transport.url).success) throw new Error('Use an HTTPS address or HTTP on localhost for host environment references.')
  if (transport.kind === 'stdio') {
    const missing = transport.envNames.filter((name) => !values.has(name))
    if (missing.length) throw new Error(`The file gives no value for ${missing.join(', ')}. Add the server to give the values.`)
  }
  const client = new Client({ name: 'solus', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } })
  const connection = transport.kind === 'stdio'
    ? stdioTransport({ launch: { command: transport.command, args: transport.args, cwd: transport.cwd ?? cwd } }, [...values].map(([name, value]) => ({ name, value })))
    : httpTransport(transport.url, secrets.authorization, resolved?.values ?? [])
  protectHostCredentials(connection, resolved?.redact)
  return listTools(client, connection, resolved?.redact)
}

async function listTools(client: Client, connection: Transport, redact?: (text: string) => string): Promise<IntegrationToolSummary[]> {
  try {
    await client.connect(connection, { timeout: TEST_TIMEOUT_MS })
    const { tools } = await client.listTools(undefined, { timeout: TEST_TIMEOUT_MS })
    return tools.map(toolSummary)
  } catch (error) {
    if (error instanceof SdkHttpError && (error.status === 401 || error.status === 403)) throw new Error('The server needs a sign-in. Add it, then connect.')
    throw new Error(`The server did not answer: ${error instanceof Error ? (redact?.(error.message) ?? error.message).slice(0, 200) : 'Connection failed.'}`)
  } finally {
    await client.close().catch(() => undefined)
  }
}
