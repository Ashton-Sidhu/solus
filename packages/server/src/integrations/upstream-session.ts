import { Client } from '@modelcontextprotocol/client'
import { StreamableHTTPClientTransport, SdkHttpError } from '@modelcontextprotocol/client'
import { InMemoryTransport } from '@modelcontextprotocol/client'
import type { FetchLike, Transport } from '@modelcontextprotocol/client'
import { SdkError, SdkErrorCode, type CallToolRequest, type Prompt, type Tool } from '@modelcontextprotocol/client'
import { type Integration, type IntegrationEnvValue, type IntegrationFacts } from '@solus/contracts/integration-types'
import { loopbackServerPort } from '@solus/contracts/integrations/local-servers'
import { hostDisplayName } from '../platform/host-display-name'
import { atlassianCliMcpServer, DISCONNECTED_CLI_CALLS, type AtlassianCliCalls } from './atlassian-cli/atlassian-cli-server'
import { solusServerFor } from './solus-servers'
import { solusMcpServer } from './solus-servers/solus-server'
import type { AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import type { IntegrationCredentials } from './connections'
import { cancellableFetch } from './cancellable-fetch'
import { resolveHostCredentials } from './host-credentials'
import type { IntegrationStore } from './integration-store'
import { stdioTransport, type StdioChild } from './stdio-process'
import type { TaskAwareClient } from './mcp-task-requests'


export class ConnectionRequiredError extends Error {
  constructor() {
    super('connection required')
  }
}

export type UpstreamTool = Pick<Tool, 'name' | 'title' | 'description' | 'inputSchema' | 'outputSchema' | 'annotations' | '_meta'>

export type UpstreamPrompt = Pick<Prompt, 'name' | 'title' | 'description' | 'arguments'>

export interface ListedPrompts {
  prompts: UpstreamPrompt[]
  expiresAt: number | null
}

export type AppToolResult = Awaited<ReturnType<Client['callTool']>>

export type ToolArguments = NonNullable<CallToolRequest['params']['arguments']>

export interface IntegrationAppCapture {
  integration: Integration
  tool: UpstreamTool
  input: ToolArguments
  result: AppToolResult
  context: AgentToolContext
}

export interface ActiveCall {
  integrationName: string
  context: AgentToolContext
  pauseTimeout: () => void
  resumeTimeout: () => void
}

export interface UpstreamAddress {
  integrationId: string
  personKey: string | null
}

export interface UpstreamSession extends UpstreamAddress {
  readonly key: string
  client: TaskAwareClient
  connected: Promise<void>
  idleTimer: ReturnType<typeof setTimeout> | null
  calls: ActiveCall[]
  authorized: boolean
  openedAt: number
  retired: boolean
  closing: boolean
  lastUsedAt: number
  stdio: StdioChild | null
}

export interface ServerFacts {
  tools: UpstreamTool[]
  era: IntegrationFacts['era']
  instructions: string | null
  capabilities: IntegrationFacts['capabilities']
  prompts: ListedPrompts | null
  stale: boolean
  expiresAt: number | null
}

export function sessionKey({ integrationId, personKey }: UpstreamAddress): string {
  return `${integrationId}\u0000${personKey ?? ''}`
}

export function sameUpstream(a: UpstreamAddress, b: UpstreamAddress): boolean {
  return a.integrationId === b.integrationId && a.personKey === b.personKey
}

export async function httpCredentialFor(
  integration: Integration,
  { personKey }: UpstreamAddress,
  credentials: IntegrationCredentials | null,
  store: Partial<Pick<IntegrationStore, 'hostCredentialReferences'>>,
) {
  const { auth } = integration
  if (auth.kind !== 'headers') {
    const authorization = personKey === null || auth.kind === 'none' ? null : await credentials?.authorizationFor(integration.id, personKey)
    return { credential: authorization ? { Authorization: authorization } : null, hostCredential: null }
  }
  const saved = personKey === null ? null : credentials?.headersFor?.(integration.id, personKey) ?? null
  const references = store.hostCredentialReferences?.(integration.id, integration.organizationId) ?? []
  const unresolved = references.filter(([header]) => !Object.hasOwn(saved ?? {}, header))
  if (!unresolved.length) return { credential: saved, hostCredential: null }
  if (personKey !== integration.ownerKey) throw new ConnectionRequiredError()
  if (auth.names.some((name) => !Object.hasOwn(saved ?? {}, name) && !unresolved.some(([header]) => header === name))) throw new ConnectionRequiredError()
  const hostCredential = await resolveHostCredentials(unresolved)
  const credential = { ...saved, ...Object.fromEntries(hostCredential.values.map(({ name, value }) => [name, value])) }
  try {
    new Headers(credential)
  } catch {
    throw new Error('A host environment value could not be used as an HTTP header.')
  }
  return { credential, hostCredential }
}

export function upstreamTransport(
  integration: Integration,
  personKey: string | null,
  credential: Record<string, string> | null,
  environment: IntegrationEnvValue[],
  credentials: IntegrationCredentials | null,
  cliCalls: AtlassianCliCalls | null = null,
  baseFetch?: FetchLike,
): Transport {
  if (integration.kind === 'stdio') return stdioTransport(integration, environment)
  if (integration.auth.kind === 'cli') {
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
    void atlassianCliMcpServer(cliCalls ?? DISCONNECTED_CLI_CALLS, {
      onRefused: (message) => { if (personKey !== null) credentials?.markNeedsSignIn(integration.id, personKey, message) },
    }).connect(serverEnd)
    return clientEnd
  }
  const server = solusServerFor(integration.url)
  if (server) {
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
    void solusMcpServer(server, {
      authorization: async () => (personKey === null ? null : (await credentials?.authorizationFor(integration.id, personKey)) ?? null),
      onRefused: (error) => { if (personKey !== null) credentials?.markNeedsSignIn(integration.id, personKey, error.message) },
    }).connect(serverEnd)
    return clientEnd
  }
  if (integration.kind === 'solus') throw new Error(`This version of Solus does not have ${integration.name}. Update Solus on this host.`)
  return credential
    ? new StreamableHTTPClientTransport(new URL(integration.url), { requestInit: { headers: credential, redirect: 'error' }, fetch: cancellableFetch(baseFetch) })
    : new StreamableHTTPClientTransport(new URL(integration.url), { fetch: cancellableFetch(baseFetch) })
}

const REFUSED_IN_RESULT = /\b(?:status|HTTP)\W{0,3}401\b|\b401\s+Unauthorized\b/i

export function refusedInFirstCall(session: UpstreamSession, result: AgentToolResult, retried: boolean): boolean {
  return !retried && session.authorized && !result.ok && REFUSED_IN_RESULT.test(result.text)
}

export function stoppedWhileRunning(session: UpstreamSession | null): boolean {
  return session !== null && session.stdio !== null && session.stdio.ended && !session.closing
}

export function isLostResponse(cause: unknown): boolean {
  return !(cause instanceof SdkError) || cause.code === SdkErrorCode.ConnectionClosed || cause.code === SdkErrorCode.SendFailed
}

export function isAuthFailure(cause: unknown): cause is SdkHttpError {
  return cause instanceof SdkHttpError && (cause.status === 401 || cause.status === 403)
}

export function refusedMessage(integration: Pick<Integration, 'name' | 'auth'>, error: SdkHttpError): string {
  if (integration.auth.kind === 'headers') return `${integration.name} refused the saved headers (HTTP ${error.status}). Give their values again.`
  return `${integration.name} refused the saved sign-in (HTTP ${error.status}). Sign in again.`
}

export function toolNames(tools: UpstreamTool[]): string {
  return tools.map((tool) => tool.name).join('\u0000')
}

export function promptsKept(previous: ServerFacts | null): ListedPrompts | null {
  return previous && !previous.stale ? previous.prompts : null
}

export function promptNames(prompts: UpstreamPrompt[]): string {
  return prompts.map((prompt) => prompt.name).join('\u0000')
}

export function errorText(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause)
  return text.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1').slice(0, 300)
}

export function callFailureText(integration: Pick<Integration, 'name' | 'url'>, tool: string, cause: unknown): string {
  if (loopbackServerPort(integration.url) !== null && cause instanceof Error && isConnectionRefused(cause)) return `${integration.name} is not running on ${hostDisplayName()}. Start it, then try again.`
  return `${integration.name} could not run ${tool}: ${errorText(cause)}`
}

function isConnectionRefused(error: Error): boolean {
  for (let cause: Error | null = error, depth = 0; cause && depth < 6; cause = cause.cause instanceof Error ? cause.cause : null, depth++) {
    if (('code' in cause && (cause.code === 'ECONNREFUSED' || cause.code === 'ConnectionRefused')) || /ECONNREFUSED/.test(cause.message)) return true
  }
  return false
}
