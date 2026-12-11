import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { solusServerIdOf } from '@solus/contracts/integration-types'
import type {
  Integration,
  IntegrationConnection,
  IntegrationProbeResult,
} from '@solus/contracts/integration-types'
import { commandLineText } from '@solus/contracts/integrations/command-server'









export const UNSUPPORTED_NOTE = 'This host does not support MCP servers. Update Solus on it.'

export function isUnsupportedMethodError(message: string): boolean {
  return /unknown method|no handler for|not registered|not a function/i.test(message)
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}






type UndeterminedReason = Extract<IntegrationProbeResult, { outcome: 'undetermined' }>['reason']

const UNDETERMINED_REASON = {
  unavailable: 'The host cannot check servers now.',
  unreachable: 'The host cannot reach this address.',
  timeout: 'The server did not answer in time.',
  redirected: 'The server sent the request to a different address. Solus does not follow it.',
  refused: 'The server refused the request.',
  not_mcp: 'This address does not answer as an MCP server.',
  initialize_error: 'The server did not start an MCP session.',
  tools_error: 'The server did not send its list of tools.',
  oauth_unusable: 'The server asks for sign-in, but Solus cannot use its sign-in details.',
} satisfies Record<UndeterminedReason, string>

export function probeRefusal(result: IntegrationProbeResult): string | null {
  return result.outcome === 'undetermined' ? UNDETERMINED_REASON[result.reason] : null
}






export function firstLine(text: string): string {
  return text.trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
}

export function isIntegrationUrl(input: string): boolean {
  const value = input.trim()
  if (value.length === 0 || value.length > 4096) return false
  if (/[{}]|%7b|%7d/i.test(value)) return false
  if (/[\s#]/.test(value)) return false
  const match = /^(https?):\/\/([^/?]*)([/?].*)?$/i.exec(value)
  if (!match) return false
  const authority = match[2]!
  if (authority.includes('@')) return false
  const host = /^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)(:\d{1,5})?$/i.exec(authority)?.[1]
  if (!host) return false
  return match[1]!.toLowerCase() === 'https' || isLoopbackHost(host.toLowerCase())
}

function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)
}


export function urlHost(url: string): string {
  if (solusServerIdOf(url)) return 'Built by Solus'
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:?#]+|\[[^\]]+\])/i.exec(url.trim())
  return match?.[1] ?? url
}






export type ConnectionListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; byIntegration: ReadonlyMap<string, IntegrationConnection> }
  | { kind: 'error'; message: string }
  | { kind: 'unsupported' }

export function connectionMap(connections: readonly IntegrationConnection[]): ReadonlyMap<string, IntegrationConnection> {
  return new Map(connections.map((connection) => [connection.integrationId, connection]))
}


export interface InstalledStatus {
  text: string
  tone: 'muted' | 'danger'
  action: 'connect' | 'reconnect' | null
}

function commandValuesStatus(connection: IntegrationConnection | undefined): InstalledStatus {
  return connection?.status === 'connected' ? { text: 'Values saved', tone: 'muted', action: null } : { text: 'Needs values', tone: 'muted', action: 'connect' }
}



export class InstalledIntegration extends IntegrationSignIn {
  private readonly integrationId: string
  private readonly launch: Integration['launch']

  constructor(integration: Pick<Integration, 'id' | 'auth' | 'url' | 'launch'>) {
    super(integration)
    this.integrationId = integration.id
    this.launch = integration.launch
  }

  get addressLine(): string {
    return this.launch ? commandLineText(this.launch) : urlHost(this.integration.url)
  }

  status(connections: ConnectionListState): InstalledStatus {
    if (this.integration.usesHostCredentials) return { text: 'Host environment', tone: 'muted', action: null }
    if (!this.needsConnection) return { text: 'No sign-in', tone: 'muted', action: null }
    if (connections.kind === 'loading') return { text: 'Checking connection…', tone: 'muted', action: null }
    if (connections.kind !== 'loaded') return { text: 'Connection unknown', tone: 'muted', action: null }
    const connection = connections.byIntegration.get(this.integrationId)
    if (this.valueNames.length) return commandValuesStatus(connection)
    if (connection?.status === 'connected') {
      const label = connection.label ?? connection.info?.displayName ?? connection.info?.email ?? null
      if (connection.source === 'cloud') return { text: 'Connected to your Solus account', tone: 'muted', action: null }
      return { text: label ? `Connected as ${label}` : 'Connected', tone: 'muted', action: null }
    }
    if (this.needsOwnerClient) return { text: 'Needs an OAuth client', tone: 'danger', action: null }
    if (!connection) return { text: 'Not connected', tone: 'muted', action: 'connect' }
    if (connection.status === 'cloud-unreachable') return { text: 'Solus Cloud unreachable', tone: 'danger', action: null }
    if (connection.status === 'needs-solus-sign-in') return { text: 'Sign in to Solus', tone: 'danger', action: null }
    if (connection.status === 'needs-sign-in') return { text: 'Needs sign-in', tone: 'danger', action: 'reconnect' }
    return { text: 'Connection error', tone: 'danger', action: 'reconnect' }
  }

  mayLoadTools(connections: ConnectionListState): boolean {
    return this.canListTools(connections.kind === 'loaded' ? connections.byIntegration.get(this.integrationId) : undefined)
  }
}













