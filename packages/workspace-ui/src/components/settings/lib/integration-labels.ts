import { firstPartyClientById } from '@solus/contracts/first-party-clients'
import { integrationSlug, integrationUrlSchema, solusServerIdOf, type IntegrationConnection, type IntegrationProbeResult } from '@solus/contracts/integration-types'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { commandValuesText } from '@solus/contracts/integrations/command-values'
import { googleWorkspaceIcon } from '@solus/contracts/integrations/google-workspace'

type UndeterminedReason = Extract<IntegrationProbeResult, { outcome: 'undetermined' }>['reason']

const UNDETERMINED_REASONS = {
  unavailable: 'The server is not available now.',
  unreachable: 'Solus cannot reach this address.',
  timeout: 'The server did not answer in time.',
  redirected: 'This address sends Solus to a different address. Use the final address.',
  refused: 'The server refused the request.',
  not_mcp: 'This address is not an MCP server.',
  initialize_error: 'The server did not start an MCP session.',
  tools_error: 'The server did not list its tools.',
  oauth_unusable: 'The server asks for sign-in, but Solus cannot use its sign-in settings.',
} satisfies { [reason in UndeterminedReason]: string }

export function probeRefusal(result: IntegrationProbeResult): string | null {
  return result.outcome === 'undetermined' ? UNDETERMINED_REASONS[result.reason] : null
}

export function readyToolsText(count: number): string {
  if (count === 0) return 'No tools are on. Agents get none from this server.'
  return `${count} ${count === 1 ? 'tool is' : 'tools are'} ready for the next run`
}

export type ConnectStep = 'source' | 'address' | 'method' | 'name' | 'adding' | 'command' | 'oauth-client' | 'cli' | 'sign-in' | 'tools'

export interface IntegrationStatusText {
  text: string
  tone: 'ready' | 'attention' | 'error' | 'muted'
  canConnect: boolean
}

export function catalogCountText(total: number): string {
  return `${total.toLocaleString('en-US')} ${total === 1 ? 'server' : 'servers'}`
}

export interface ConnectionStatusText {
  text: string
  detail: string | null
  action: 'Connect' | 'Reconnect' | 'Disconnect' | null
}

export function connectionStatusText(connection: IntegrationConnection | null): ConnectionStatusText {
  if (!connection) return { text: 'Not connected', detail: null, action: 'Connect' }
  switch (connection.status) {
    case 'connected': {
      const account = connection.label?.trim() || connection.info?.displayName?.trim() || connection.info?.email?.trim()
      if (connection.source === 'cloud') return { text: account ? `Connected in your Solus account as ${account}` : 'Connected in your Solus account', detail: null, action: 'Disconnect' }
      return { text: account ? `Connected as ${account}` : 'Connected', detail: null, action: 'Disconnect' }
    }
    case 'needs-sign-in':
      return { text: 'Needs sign-in', detail: connection.error, action: 'Reconnect' }
    case 'error':
      return { text: 'Connection error', detail: connection.error, action: 'Reconnect' }
    case 'cloud-unreachable':
      return { text: 'Solus Cloud unreachable', detail: connection.error, action: null }
    case 'needs-solus-sign-in':
      return { text: 'Sign in to Solus', detail: connection.error, action: null }
  }
}

export function urlHost(url: string): string {
  if (solusServerIdOf(url)) return 'Built by Solus'
  return URL.canParse(url) ? new URL(url).host : url
}

export function firstLine(text: string): string {
  return text.split('\n').map((line) => line.trim()).find((line) => line.length > 0) ?? ''
}

export function customUrlProblem(url: string): string | null {
  if (!url.trim()) return 'Type the address of an MCP server.'
  return integrationUrlSchema.safeParse(url).success ? null : 'Use an HTTPS address, or HTTP on localhost, with no credentials or fragment.'
}

export type OAuthClientText =
  | { state: 'automatic'; note: string | null; action: string }
  | { state: 'missing'; connectHint: string }
  | { state: 'set'; message: string; clientId: string; secret: string; changeHint: string | null }

export class IntegrationLabels extends IntegrationSignIn {
  connectStep(connection: IntegrationConnection | null): Extract<ConnectStep, 'oauth-client' | 'cli' | 'sign-in' | 'tools'> {
    if (this.canListTools(connection)) return 'tools'
    if (this.integration.auth.kind === 'cli') return 'cli'
    return this.needsOwnerClient ? 'oauth-client' : 'sign-in'
  }

  statusText(connection: IntegrationConnection | null): IntegrationStatusText {
    if (this.integration.usesHostCredentials) return { text: 'Host environment', tone: 'muted', canConnect: false }
    if (!this.needsConnection) return { text: 'Ready', tone: 'ready', canConnect: false }
    if (this.valueNames.length > 0) {
      const values = commandValuesText(this.valueNames, connection)
      return values.hasValues ? { text: 'Values saved', tone: 'ready', canConnect: false } : { text: 'Needs values', tone: 'attention', canConnect: true }
    }
    if (this.needsOwnerClient && connection?.status !== 'connected') return { text: 'Needs an OAuth client', tone: 'attention', canConnect: false }
    const status = connectionStatusText(connection)
    if (connection?.status === 'connected') return { text: status.text, tone: 'ready', canConnect: false }
    return { text: status.text, tone: connection ? 'error' : 'attention', canConnect: status.action !== null }
  }


  get startingClientId(): string {
    const { auth } = this.integration
    return auth.kind === 'oauth' ? auth.clientId ?? auth.registeredClientId ?? '' : ''
  }

  get clientText(): OAuthClientText | null {
    const { auth } = this.integration
    if (auth.kind !== 'oauth') return null
    const firstParty = this.firstParty
    if (firstParty) return { state: 'automatic', note: `Signs in with ${firstPartyClientById(firstParty).label}.`, action: 'Use your own OAuth app instead' }
    if (!auth.clientId && auth.registration !== 'client-required') return { state: 'automatic', note: null, action: 'Use your own OAuth app' }
    if (!auth.clientId) {
      return {
        state: 'missing',
        connectHint: 'Enter the OAuth client first',
      }
    }
    return {
      state: 'set',
      message: 'OAuth client set',
      clientId: auth.clientId,
      secret: auth.hasClientSecret ? 'Secret saved' : 'No secret',
      changeHint: auth.hasClientSecret ? 'Enter the secret again to keep it. An empty field saves no secret.' : null,
    }
  }
}

export function serverIconUrl(url: string): string {
  return googleWorkspaceIcon(url) ?? `https://integrations.sh/logo/${encodeURIComponent(URL.canParse(url) ? new URL(url).hostname : url)}`
}

export function monogramHue(name: string): number {
  let hash = 0
  for (const char of name.toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return hash % 360
}

export interface ServerNameBase {
  name: string
  slug: string
}

export function serverName(base: ServerNameBase, label: string): string {
  return label.trim() ? `${base.name} ${label.trim()}` : base.name
}

export function serverSlug(base: ServerNameBase, label: string): string {
  return integrationSlug(label.trim() ? `${base.slug} ${label}` : base.slug)
}

export function defaultServerLabel(base: ServerNameBase, takenSlugs: readonly string[]): string {
  const taken = new Set(takenSlugs)
  if (!taken.has(serverSlug(base, ''))) return ''
  for (let number = 2; ; number++) {
    if (!taken.has(serverSlug(base, String(number)))) return String(number)
  }
}
