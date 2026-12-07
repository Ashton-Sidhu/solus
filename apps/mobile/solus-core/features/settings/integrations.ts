import type { IntegrationSetupNeed } from '@solus/contracts/integrations/setup-handoff'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { solusServerIdOf } from '@solus/contracts/integration-types'
import type {
  CatalogEntry,
  Integration,
  IntegrationAuth,
  IntegrationAuthFinishedEvent,
  IntegrationConnection,
  IntegrationConnectStartResult,
  IntegrationProbeResult,
  IntegrationToolSummary,
} from '@solus/contracts/integration-types'
import type { VaultConnectResult } from '@solus/contracts/vault'
import { commandLineText, type CommandProcessStatus } from '@solus/contracts/integrations/command-server'
import { NOT_RUNNING_LABEL } from '@solus/contracts/integrations/found-server-labels'
import { googleWorkspaceIcon } from '@solus/contracts/integrations/google-workspace'


export type IntegrationListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; integrations: Integration[] }
  | { kind: 'error'; message: string }
  | { kind: 'unsupported' }

export type IntegrationToolsState =
  | { kind: 'loading' }
  | { kind: 'loaded'; tools: IntegrationToolSummary[] }
  | { kind: 'error'; message: string }

export type CatalogState =
  | { kind: 'idle' }
  | { kind: 'loading'; query: string }
  | { kind: 'loaded'; query: string; entries: CatalogEntry[]; total: number; loadingMore: boolean; searching: boolean }
  | { kind: 'error'; query: string; message: string }

export const CATALOG_PAGE_SIZE = 24

export interface IntegrationCandidate {
  name: string
  url: string
  slug?: string
}

export type AddState =
  | { url: string; step: 'checking' }
  | { url: string; step: 'failed'; message: string; setupNeed?: IntegrationSetupNeed }

export type IntegrationAction = 'create' | `rename:${string}` | `remove:${string}` | `disconnect:${string}` | `oauth-client:${string}` | `tools:${string}` | `command:${string}`

export const UNSUPPORTED_NOTE = 'This host does not support MCP servers. Update Solus on it.'

export function isUnsupportedMethodError(message: string): boolean {
  return /unknown method|no handler for|not registered|not a function/i.test(message)
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function upsertIntegration(list: readonly Integration[], integration: Integration): Integration[] {
  const others = list.filter((entry) => entry.id !== integration.id)
  return sortIntegrations([...others, integration])
}

export function withoutIntegration(list: readonly Integration[], integrationId: string): Integration[] {
  return list.filter((entry) => entry.id !== integrationId)
}

export function sortIntegrations(list: Integration[]): Integration[] {
  return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export function filterInstalled(list: readonly Integration[], query: string): Integration[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...list]
  return list.filter((integration) =>
    [integration.name, integration.slug, urlHost(integration.url), integration.url]
      .some((field) => field.toLowerCase().includes(needle)))
}

export function isInstalled(list: readonly Integration[], url: string): boolean {
  const target = url.trim()
  return list.some((integration) => integration.url === target)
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

export function catalogCountText(total: number): string {
  return `${groupDigits(total)} ${total === 1 ? 'server' : 'servers'}`
}

export function appendCatalogEntries(shown: readonly CatalogEntry[], next: readonly CatalogEntry[]): CatalogEntry[] {
  const ids = new Set(shown.map((entry) => entry.id))
  return [...shown, ...next.filter((entry) => !ids.has(entry.id))]
}

const LOAD_MORE_DISTANCE = 400

export function isNearEnd(viewHeight: number, scrolledY: number, contentHeight: number): boolean {
  return viewHeight + scrolledY >= contentHeight - LOAD_MORE_DISTANCE
}

function groupDigits(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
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

export function looksLikeUrl(input: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim())
}

export function urlHost(url: string): string {
  if (solusServerIdOf(url)) return 'Built by Solus'
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:?#]+|\[[^\]]+\])/i.exec(url.trim())
  return match?.[1] ?? url
}

export function customCandidate(url: string): IntegrationCandidate {
  const trimmed = url.trim()
  return { name: urlHost(trimmed), url: trimmed }
}

export function catalogCandidate(entry: CatalogEntry): IntegrationCandidate {
  return { name: entry.name, url: entry.url, slug: entry.slug }
}


export const oauthClientText = {
  title: 'OAuth client',
  explanation: 'This server needs an OAuth client. Enter the client ID supplied by the service, or create an OAuth app there. Each person signs in with their own account.',
  redirectLabel: 'Redirect URL',
  redirectNote: 'List this address in the OAuth app at the service. This client signs in through this host.',
  clientIdLabel: 'Client ID',
  clientSecretLabel: 'Client secret',
  clientSecretNote: 'Optional. The secret stays on the host. Agents and clients never see it.',
  changeSecretNote: 'Enter the secret again. A blank secret saves the client with no secret.',
  secretSaved: 'Secret saved',
  noSecret: 'No secret',
  save: 'Save',
  change: 'Change',
  remove: 'Remove',
  removeTitle: 'Remove the OAuth client?',
  removeDetail: 'No one can connect until an administrator enters a client again.',
  connectBlocked: 'Enter the OAuth client first',
} as const


export type ConnectionListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; byIntegration: ReadonlyMap<string, IntegrationConnection> }
  | { kind: 'error'; message: string }
  | { kind: 'unsupported' }

export function connectionMap(connections: readonly IntegrationConnection[]): ReadonlyMap<string, IntegrationConnection> {
  return new Map(connections.map((connection) => [connection.integrationId, connection]))
}

export function withConnection(
  byIntegration: ReadonlyMap<string, IntegrationConnection>,
  integrationId: string,
  connection: IntegrationConnection | null,
): ReadonlyMap<string, IntegrationConnection> {
  const next = new Map(byIntegration)
  if (connection) next.set(integrationId, connection)
  else next.delete(integrationId)
  return next
}

export interface InstalledStatus {
  text: string
  tone: 'muted' | 'danger'
  action: 'connect' | 'reconnect' | null
}

function commandValuesStatus(connection: IntegrationConnection | undefined): InstalledStatus {
  return connection?.status === 'connected' ? { text: 'Values saved', tone: 'muted', action: null } : { text: 'Needs values', tone: 'muted', action: 'connect' }
}

export interface InstalledRowLine {
  text: string
  tone: 'muted' | 'danger'
  actionLabel: 'Connect' | 'Reconnect' | 'Enter values'
}

export function installedRowLine(status: InstalledStatus, process: Pick<CommandProcessStatus, 'label' | 'tone'> | null, isNotRunning = false): InstalledRowLine {
  const actionLabel = process ? 'Enter values' : status.action === 'reconnect' ? 'Reconnect' : 'Connect'
  if (process && !status.action) return { text: process.label, tone: process.tone === 'error' ? 'danger' : 'muted', actionLabel }
  if (isNotRunning && !status.action) return { text: NOT_RUNNING_LABEL, tone: 'muted', actionLabel }
  return { text: status.text, tone: status.tone, actionLabel }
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

export type ConnectThrough = 'host' | 'cloud'

export type ConnectFlowState =
  | { step: 'starting' }
  | {
      step: 'waiting'
      through: ConnectThrough
      flowId: string
      url: string
      input: 'callback' | 'redirect-url'
      expiresAt: string
      submitted: boolean
      busy: boolean
      error: string | null
    }
  | { step: 'token'; through: ConnectThrough; busy: boolean; error: string | null }
  | { step: 'values'; names: string[]; busy: boolean; error: string | null }
  | { step: 'setup'; integrationId: string }
  | { step: 'finished'; ok: boolean; message: string }

export function connectStarted(result: IntegrationConnectStartResult, name: string): ConnectFlowState {
  switch (result.kind) {
    case 'waiting':
      return { step: 'waiting', through: 'host', flowId: result.flowId, url: result.url, input: result.input, expiresAt: result.expiresAt, submitted: false, busy: false, error: null }
    case 'token':
      return { step: 'token', through: 'host', busy: false, error: null }
    case 'env':
      return { step: 'values', names: result.names, busy: false, error: null }
    case 'cli':
      return { step: 'setup', integrationId: result.integrationId }
    case 'connected':
      return { step: 'finished', ok: true, message: `Connected to ${name}.` }
  }
}

export interface ConnectTarget {
  id: string
  name: string
  url?: string
  auth?: IntegrationAuth
}

export function connectsThroughCloud(target: ConnectTarget, accountUserId: string | null): boolean {
  if (accountUserId === null || target.url === undefined || target.auth === undefined) return false
  if (target.auth.kind === 'env' || target.auth.kind === 'cli') return false
  return !(target.auth.kind === 'oauth' && (target.auth.registration === 'client-required' || !!target.auth.clientId))
}

export function cloudConnectStarted(start: VaultConnectResult, serverUrl: string, name: string): ConnectFlowState {
  switch (start.kind) {
    case 'browser':
      return { step: 'waiting', through: 'cloud', flowId: `cloud:${serverUrl}`, url: start.url, input: 'callback', expiresAt: '', submitted: false, busy: false, error: null }
    case 'key':
      return { step: 'token', through: 'cloud', busy: false, error: null }
    case 'none':
      return { step: 'finished', ok: true, message: `${name} needs no sign-in.` }
  }
}

export function connectRefused(message: string): ConnectFlowState {
  return { step: 'finished', ok: false, message }
}

export function connectSubmitting(state: ConnectFlowState): ConnectFlowState {
  return state.step === 'waiting' || state.step === 'token' || state.step === 'values' ? { ...state, busy: true, error: null } : state
}

export function connectSubmitted(state: ConnectFlowState, name: string): ConnectFlowState {
  if (state.step === 'waiting') return { ...state, busy: false, submitted: true }
  if (state.step === 'token') return { step: 'finished', ok: true, message: `Connected to ${name}.` }
  if (state.step === 'values') return { step: 'finished', ok: true, message: `Saved the values of ${name}.` }
  return state
}

export function connectFailed(state: ConnectFlowState, message: string): ConnectFlowState {
  return state.step === 'waiting' || state.step === 'token' || state.step === 'values' ? { ...state, busy: false, error: message } : state
}

export function connectFinished(state: ConnectFlowState, event: IntegrationAuthFinishedEvent, name: string): ConnectFlowState | null {
  if (state.step !== 'waiting' || state.flowId !== event.flowId) return state
  switch (event.outcome) {
    case 'connected': return { step: 'finished', ok: true, message: event.message ?? `Connected to ${name}.` }
    case 'failed': return { step: 'finished', ok: false, message: event.message ?? `${name} did not connect.` }
    case 'cancelled': return null
  }
}

export function connectReset(state: ConnectFlowState): ConnectFlowState {
  return state.step === 'waiting' && state.through === 'host' ? { step: 'finished', ok: false, message: 'The connection to the host was reset. Connect again.' } : state
}

export function serverIconUrl(url: string): string {
  return googleWorkspaceIcon(url) ?? `https://integrations.sh/logo/${encodeURIComponent(URL.canParse(url) ? new URL(url).hostname : url)}`
}
