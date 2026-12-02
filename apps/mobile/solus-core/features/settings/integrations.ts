import type { IntegrationSetupNeed } from '@solus/contracts/integrations/setup-handoff'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { isFirstIntegrationAccount, solusServerIdOf } from '@solus/contracts/integration-types'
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

/**
 * The MCP servers of one host (docs/plans/mcp-integrations.md §7), as the
 * mobile MCP screen shows them: the installed servers with one status line
 * each, the tools of the ones the person opened, the paged catalog, and the
 * one-step add (probe, then create, then sign-in when the server needs it),
 * and the person's own connection to each one that needs sign-in (§4): its
 * status, and the connect flow the row and the conversation's connect sheet
 * both run.
 */

export type IntegrationListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; integrations: Integration[] }
  | { kind: 'error'; message: string }
  /** An older host that has no integration methods. */
  | { kind: 'unsupported' }

export type IntegrationToolsState =
  | { kind: 'loading' }
  | { kind: 'loaded'; tools: IntegrationToolSummary[] }
  | { kind: 'error'; message: string }

/** One page of the catalog search. `total` counts every match of the query. */
export type CatalogState =
  | { kind: 'idle' }
  | { kind: 'loading'; query: string }
  /**
   * `loadingMore`: the next entries are loading below the ones shown.
   * `searching`: a new query runs; the last answer stays, dimmed, until it arrives.
   */
  | { kind: 'loaded'; query: string; entries: CatalogEntry[]; total: number; loadingMore: boolean; searching: boolean }
  | { kind: 'error'; query: string; message: string }

export const CATALOG_PAGE_SIZE = 24

/** The server the person chose to add: a catalog entry or a URL they typed. */
export interface IntegrationCandidate {
  name: string
  url: string
  /** The catalog's slug; absent for a custom URL, so the host derives one from the name. */
  slug?: string
}

/**
 * The one add in progress, by the address it adds. `checking`: the probe or
 * the create runs. `failed`: nothing was created; the entry says why and
 * offers Retry.
 */
export type AddState =
  | { url: string; step: 'checking' }
  /** `setupNeed`: the probe refused for a cause an agent can look up (§13.4). */
  | { url: string; step: 'failed'; message: string; setupNeed?: IntegrationSetupNeed }

/** The one change in flight, so its control shows progress and the others wait. */
export type IntegrationAction = 'create' | `rename:${string}` | `remove:${string}` | `disconnect:${string}` | `oauth-client:${string}` | `tools:${string}` | `command:${string}`

export const UNSUPPORTED_NOTE = 'This host does not support MCP servers. Update Solus on it.'

/** True for the error an older host gives for a method it does not have. */
export function isUnsupportedMethodError(message: string): boolean {
  return /unknown method|no handler for|not registered|not a function/i.test(message)
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** The list in name order, with `integration` added or replaced. */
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

/** The installed servers that match the search by name, slug, or address. An empty search keeps all. */
export function filterInstalled(list: readonly Integration[], query: string): Integration[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...list]
  return list.filter((integration) =>
    [integration.name, integration.slug, urlHost(integration.url), integration.url]
      .some((field) => field.toLowerCase().includes(needle)))
}

/** True when an installed server already uses this address, so the catalog says Added. */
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

/** Why the probe stops the add, or null when the server can be added. */
export function probeRefusal(result: IntegrationProbeResult): string | null {
  return result.outcome === 'undetermined' ? UNDETERMINED_REASON[result.reason] : null
}

/** "1,306 servers" for the whole catalog, or every match of a query. */
export function catalogCountText(total: number): string {
  return `${groupDigits(total)} ${total === 1 ? 'server' : 'servers'}`
}

/** The shown entries with the next page below them; an entry already shown is not repeated. */
export function appendCatalogEntries(shown: readonly CatalogEntry[], next: readonly CatalogEntry[]): CatalogEntry[] {
  const ids = new Set(shown.map((entry) => entry.id))
  return [...shown, ...next.filter((entry) => !ids.has(entry.id))]
}

/** The catalog loads more this far before the end of the scroll, so the person rarely waits. */
const LOAD_MORE_DISTANCE = 400

export function isNearEnd(viewHeight: number, scrolledY: number, contentHeight: number): boolean {
  return viewHeight + scrolledY >= contentHeight - LOAD_MORE_DISTANCE
}

/** Thousands separators without `Intl`, which React Native implements only in part. */
function groupDigits(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** The first line of a tool's description, for a one-line row. */
export function firstLine(text: string): string {
  return text.trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
}

/**
 * The same rule as `integrationUrlSchema`: an HTTPS address, or HTTP on the
 * host's own loopback, with no credentials, fragment, or placeholder. A query is
 * allowed. Written without `URL`, which React Native implements only in part.
 */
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

/** True when the person seems to type an address rather than a search. */
export function looksLikeUrl(input: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim())
}

/** The host part of an address, for a one-line row; the address itself when it has none. */
export function urlHost(url: string): string {
  // A Solus MCP server runs inside the host and has no address of its own (§13.6).
  if (solusServerIdOf(url)) return 'Built by Solus'
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:?#]+|\[[^\]]+\])/i.exec(url.trim())
  return match?.[1] ?? url
}

/** A custom URL is added under the name of its host; the person may rename it later. */
export function customCandidate(url: string): IntegrationCandidate {
  const trimmed = url.trim()
  return { name: urlHost(trimmed), url: trimmed }
}

export function catalogCandidate(entry: CatalogEntry): IntegrationCandidate {
  return { name: entry.name, url: entry.url, slug: entry.slug }
}

// ─── The administrator's OAuth client (§4.3) ───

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

// ─── The person's connection (§4) ───

export type ConnectionListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; byIntegration: ReadonlyMap<string, IntegrationConnection> }
  | { kind: 'error'; message: string }
  /** An older host that has no connection methods. */
  | { kind: 'unsupported' }

/** The first account of each integration (§13.3); the others are `extraAccountMap`'s. */
export function connectionMap(connections: readonly IntegrationConnection[]): ReadonlyMap<string, IntegrationConnection> {
  return new Map(connections.filter(isFirstIntegrationAccount).map((connection) => [connection.integrationId, connection]))
}

/** The accounts after the first, by integration, oldest first (§13.3). */
export function extraAccountMap(connections: readonly IntegrationConnection[]): ReadonlyMap<string, readonly IntegrationConnection[]> {
  const byIntegration = new Map<string, IntegrationConnection[]>()
  for (const connection of connections) {
    if (isFirstIntegrationAccount(connection)) continue
    byIntegration.set(connection.integrationId, [...(byIntegration.get(connection.integrationId) ?? []), connection])
  }
  return byIntegration
}

/** One "Add another account" that runs: its sign-in on the host and the page to reopen, or why it stopped (§13.3). */
export interface AddingAccount {
  flowId: string | null
  url: string | null
  error: string
}

/** An add that stopped, with why. */
export function stoppedAdd(error: string): AddingAccount {
  return { flowId: null, url: null, error }
}

/**
 * The adds after a sign-in ended on the host: a failed add stops with the
 * reason, a cancelled one goes, and a connected one waits for its account to
 * arrive. A sign-in that was not an add leaves the map as it was.
 */
export function withAddFinished(adding: ReadonlyMap<string, AddingAccount>, event: IntegrationAuthFinishedEvent): ReadonlyMap<string, AddingAccount> {
  if (adding.get(event.integrationId)?.flowId !== event.flowId) return adding
  if (event.outcome === 'failed') return new Map(adding).set(event.integrationId, stoppedAdd(event.message?.trim() || 'The sign-in did not finish.'))
  if (event.outcome === 'cancelled') return withoutKey(adding, event.integrationId)
  return adding
}

/** The map without one key. */
export function withoutKey<T>(map: ReadonlyMap<string, T>, key: string): ReadonlyMap<string, T> {
  const next = new Map(map)
  next.delete(key)
  return next
}

/** The map with one added account replaced, or removed when `connection` is null. */
export function withExtraAccount(
  byIntegration: ReadonlyMap<string, readonly IntegrationConnection[]>,
  integrationId: string,
  accountId: string,
  connection: IntegrationConnection | null,
): ReadonlyMap<string, readonly IntegrationConnection[]> {
  const next = new Map(byIntegration)
  const others = (byIntegration.get(integrationId) ?? []).filter((candidate) => candidate.accountId !== accountId)
  next.set(integrationId, connection ? [...others, connection] : others)
  return next
}

/** The map with one connection replaced, or removed when `connection` is null. */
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

/**
 * The one status line of an installed server, and the connect action the row
 * shows without opening. A connection still being read says so rather than
 * claiming Not connected.
 */
export interface InstalledStatus {
  text: string
  tone: 'muted' | 'danger'
  action: 'connect' | 'reconnect' | null
}

/** A command's connection is the person's environment values (mcp-first-class.md §7.1). */
function commandValuesStatus(connection: IntegrationConnection | undefined): InstalledStatus {
  return connection?.status === 'connected' ? { text: 'Values saved', tone: 'muted', action: null } : { text: 'Needs values', tone: 'muted', action: 'connect' }
}

/**
 * The row's second line and its action button (mcp-first-class.md §7.7): a
 * command shows its process state once it has the values it needs, and asks
 * for values, not a sign-in.
 */
export interface InstalledRowLine {
  text: string
  tone: 'muted' | 'danger'
  actionLabel: 'Connect' | 'Reconnect' | 'Enter values'
}

export function installedRowLine(status: InstalledStatus, process: Pick<CommandProcessStatus, 'label' | 'tone'> | null, isNotRunning = false): InstalledRowLine {
  const actionLabel = process ? 'Enter values' : status.action === 'reconnect' ? 'Reconnect' : 'Connect'
  if (process && !status.action) return { text: process.label, tone: process.tone === 'error' ? 'danger' : 'muted', actionLabel }
  // A server on the host's loopback that does not run: neutral, never an error (mcp-first-class.md §9.3).
  if (isNotRunning && !status.action) return { text: NOT_RUNNING_LABEL, tone: 'muted', actionLabel }
  return { text: status.text, tone: status.tone, actionLabel }
}

/**
 * One installed server as the mobile MCP screen words it: the shared sign-in
 * rules (`IntegrationSignIn`) and this client's text for them.
 */
export class InstalledIntegration extends IntegrationSignIn {
  private readonly integrationId: string
  private readonly launch: Integration['launch']

  constructor(integration: Pick<Integration, 'id' | 'auth' | 'url' | 'launch'>) {
    super(integration)
    this.integrationId = integration.id
    this.launch = integration.launch
  }

  /** The row's address line: a command's line, else the host of the address. */
  get addressLine(): string {
    return this.launch ? commandLineText(this.launch) : urlHost(this.integration.url)
  }

  /** The row's status line, and the connect action it shows without opening. */
  status(connections: ConnectionListState): InstalledStatus {
    if (!this.needsConnection) return { text: 'Ready', tone: 'muted', action: null }
    if (connections.kind === 'loading') return { text: 'Checking connection…', tone: 'muted', action: null }
    if (connections.kind !== 'loaded') return { text: 'Connection unknown', tone: 'muted', action: null }
    const connection = connections.byIntegration.get(this.integrationId)
    if (this.integration.auth.kind === 'env') return commandValuesStatus(connection)
    if (connection?.status === 'connected') {
      const label = connection.label ?? connection.info?.displayName ?? connection.info?.email ?? null
      if (connection.source === 'cloud') return { text: 'Connected to your Solus account', tone: 'muted', action: null }
      return { text: label ? `Connected as ${label}` : 'Connected', tone: 'muted', action: null }
    }
    if (this.needsOwnerClient) return { text: 'Needs an OAuth client', tone: 'danger', action: null }
    if (!connection) return { text: 'Not connected', tone: 'muted', action: 'connect' }
    // The account holds the credential and Solus Cloud did not answer: not a sign-in problem, so no Reconnect.
    if (connection.status === 'cloud-unreachable') return { text: 'Solus Cloud unreachable', tone: 'danger', action: null }
    // No Solus sign-in lets the host read the account: the person signs in to Solus, not to the server.
    if (connection.status === 'needs-solus-sign-in') return { text: 'Sign in to Solus', tone: 'danger', action: null }
    if (connection.status === 'needs-sign-in') return { text: 'Needs sign-in', tone: 'danger', action: 'reconnect' }
    return { text: 'Connection error', tone: 'danger', action: 'reconnect' }
  }

  /**
   * Tools are read only from a server that can answer: one without sign-in, or
   * one the person is connected to. Any other server would only return an error.
   */
  mayLoadTools(connections: ConnectionListState): boolean {
    return this.canListTools(connections.kind === 'loaded' ? connections.byIntegration.get(this.integrationId) : undefined)
  }
}

/** Where a sign-in runs (plans/020-agent-profile.md §5.3): on the host, or at Solus Cloud for the person's own synced server. */
export type ConnectThrough = 'host' | 'cloud'

/**
 * One sign-in in progress (§4.3). `waiting`: the host, or Solus Cloud, waits
 * for the browser; `redirect-url` also asks for the address the browser ended
 * on, which is the usual case on a phone, as its browser cannot reach the host.
 * `token`: the integration takes an API key. No entry means no flow.
 */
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
  /** The environment values of a command (mcp-first-class.md §7.7): the names only; the values stay in the panel until Save. */
  | { step: 'values'; names: string[]; busy: boolean; error: string | null }
  /** A `cli` server (docs/plans/atlassian-cli-server.md §15): its setup has steps of its own, which the host owns. */
  | { step: 'setup'; integrationId: string }
  | { step: 'finished'; ok: boolean; message: string }

/** What the host answered to Connect. */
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

/** The server to connect, as a row or the conversation's sheet names it. Without its address and owner, the sign-in runs on the host. */
export interface ConnectTarget {
  id: string
  name: string
  url?: string
  auth?: IntegrationAuth
}

/**
 * Whether a sign-in runs at Solus Cloud (plans/020 §5.3): the person is signed
 * in, so the account is the one refresher and every host reads the credential
 * from it, for any server the host shows them. A server whose OAuth client only
 * the host's administrator holds signs in on the host.
 */
export function connectsThroughCloud(target: ConnectTarget, accountUserId: string | null): boolean {
  if (accountUserId === null || target.url === undefined || target.auth === undefined) return false
  // The environment values of a command stay on the host that runs it (mcp-first-class.md §7.8).
  // The sign-in of a `cli` server is in the CLI home on its host (atlassian-cli-server.md, decision 4).
  if (target.auth.kind === 'env' || target.auth.kind === 'cli') return false
  return !(target.auth.kind === 'oauth' && (target.auth.registration === 'client-required' || !!target.auth.clientId))
}

/** What Solus Cloud answered to Connect. A `browser` flow ends when the account reports the server connected. */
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

/** Connect itself failed: the host refused or could not be reached. */
export function connectRefused(message: string): ConnectFlowState {
  return { step: 'finished', ok: false, message }
}

/** The address or the key is on its way to the host. */
export function connectSubmitting(state: ConnectFlowState): ConnectFlowState {
  return state.step === 'waiting' || state.step === 'token' || state.step === 'values' ? { ...state, busy: true, error: null } : state
}

/**
 * The host took the value. A waiting flow still ends on
 * `host.integrationAuthFinished`; a stored key is the end.
 */
export function connectSubmitted(state: ConnectFlowState, name: string): ConnectFlowState {
  if (state.step === 'waiting') return { ...state, busy: false, submitted: true }
  if (state.step === 'token') return { step: 'finished', ok: true, message: `Connected to ${name}.` }
  if (state.step === 'values') return { step: 'finished', ok: true, message: `Saved the values of ${name}.` }
  return state
}

/** A submit, a cancel, or the browser failed; the flow stays open and says why. */
export function connectFailed(state: ConnectFlowState, message: string): ConnectFlowState {
  return state.step === 'waiting' || state.step === 'token' || state.step === 'values' ? { ...state, busy: false, error: message } : state
}

/**
 * The host ended a waiting flow. An event for another flow changes nothing;
 * a cancelled flow closes (null), as the person or another of their clients
 * chose it.
 */
export function connectFinished(state: ConnectFlowState, event: IntegrationAuthFinishedEvent, name: string): ConnectFlowState | null {
  if (state.step !== 'waiting' || state.flowId !== event.flowId) return state
  switch (event.outcome) {
    case 'connected': return { step: 'finished', ok: true, message: event.message ?? `Connected to ${name}.` }
    case 'failed': return { step: 'finished', ok: false, message: event.message ?? `${name} did not connect.` }
    case 'cancelled': return null
  }
}

/** After a reset the end of a host flow still waiting may have been sent while this client was away; it starts over. A cloud flow does not depend on the host. */
export function connectReset(state: ConnectFlowState): ConnectFlowState {
  return state.step === 'waiting' && state.through === 'host' ? { step: 'finished', ok: false, message: 'The connection to the host was reset. Connect again.' } : state
}

/**
 * The service's logo for a server address, from the integrations.sh logo
 * service the catalog already uses. It resolves a subdomain such as
 * `bindings.mcp.cloudflare.com` to its service.
 */
export function serverIconUrl(url: string): string {
  return `https://integrations.sh/logo/${encodeURIComponent(URL.canParse(url) ? new URL(url).hostname : url)}`
}
