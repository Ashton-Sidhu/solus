import { randomUUID } from 'node:crypto'
import { hostForUrl } from '@solus/contracts/entrypoint'
import {
  type Integration,
  type IntegrationAuth,
  type IntegrationAuthFinishedEvent,
  type IntegrationOAuthClientInput,
  type IntegrationConnectionChangedEvent,
  type IntegrationConnectStartResult,
} from '@solus/contracts/integration-types'
import { McpOAuth, OAuthClientRequiredError, OAuthGrantRefusedError, OAuthSignInError, OAUTH_CLIENT_REQUIRED_MESSAGE, type OAuthClient, type OAuthMetadata, type OAuthSignInOptions, type OAuthToken } from '@solus/contracts/integrations/oauth-protocol'
import { ANY_ORGANIZATION } from '../admission/principal'
import { createLogger } from '../logger'
import { currentPersonKey, requirePersonKey } from '../connection-credentials/acting-scope'
import { EncryptionUnavailableError, mcpCredentialRef, type ConnectionCredentials } from '../connection-credentials/connection-credentials'
import type { IntegrationClients, IntegrationConnectionStore } from './connection-store'
import type { IntegrationStore } from './integration-store'
import { readServerIdentity, ServerCredentialRefusedError } from './server-identity'
import { solusServerFor } from './solus-servers'
import { retiredGoogleConnectorMessage } from './google-workspace'
import { googleAccountEmail, googleWorkspaceSignIn } from '@solus/contracts/integrations/google-workspace'
import { firstPartyFor, firstPartyOAuthClient } from './first-party'
import { PublishedClientMetadata } from './client-metadata'
import { DocumentClientCheck } from './document-client-check'
import { firstPartyClientById } from '@solus/contracts/first-party-clients'
import { IntegrationSignIn } from '@solus/contracts/integrations/integration-sign-in'
import { boundFetch } from './solus-servers/solus-server'
import { INTEGRATION_OAUTH_LOOPBACK_PORT, INTEGRATION_OAUTH_LOOPBACK_URL } from '@solus/contracts/integrations/oauth-callback'
import { isLoopbackHostname } from '@solus/contracts/integration-types'
import { OAuthRefreshSchedule } from './oauth-refresh'
import { IntegrationCallbackPortBusyError, LoopbackCallbackListener } from './oauth-loopback'


const log = createLogger('integrations', 'oauth.ts')

interface SignInRequest {
  resource?: string
  options?: OAuthSignInOptions
}

function signInFor(integration: Integration): SignInRequest {
  const chosen = integration.auth.kind === 'oauth' ? integration.auth.scopes : undefined
  const workspace = googleWorkspaceSignIn(integration.url, chosen)
  if (workspace) return { options: workspace }
  const server = solusServerFor(integration.url)
  const request: SignInRequest = server
    ? { resource: server.auth.sendsResource ? integration.url : undefined, options: server.auth.sign }
    : { resource: integration.url }
  if (chosen) request.options = { ...request.options, scopes: chosen }
  return withFirstPartyScopes(integration, request)
}

function withFirstPartyScopes(integration: Integration, request: SignInRequest): SignInRequest {
  const firstParty = new IntegrationSignIn(integration).firstParty
  const named = request.options?.scopes
  if (!firstParty || !named) return request
  return { ...request, options: { ...request.options, scopes: firstPartyClientById(firstParty).scopesAllowed(named) } }
}

async function identityLabel(integration: Integration, accessToken: string, fetchImpl: typeof fetch): Promise<string | null> {
  if (googleWorkspaceSignIn(integration.url)) {
    await readServerIdentity(integration.url, { authorization: `Bearer ${accessToken}` }, fetchImpl)
    return googleAccountEmail(accessToken, fetchImpl)
  }
  const server = solusServerFor(integration.url)
  if (!server) return (await readServerIdentity(integration.url, { authorization: `Bearer ${accessToken}` }, fetchImpl)).label
  const signal = AbortSignal.timeout(10_000)
  const context = { fetch: boundFetch(server, { authorization: async () => `Bearer ${accessToken}`, onRefused: () => {}, fetch: fetchImpl }, signal), signal }
  try {
    return await server.identify(context)
  } catch (error) {
    log.warn('solus_server_identify_failed', { integrationId: integration.id, error: errorText(error) })
    return null
  }
}

export const INTEGRATION_OAUTH_CALLBACK_PATH = '/oauth/integration/callback'
const FLOW_TTL_MS = 10 * 60_000
const EXPIRED_MESSAGE = 'This sign-in expired. Start it again.'

interface PendingFlow {
  issuer: string
  requiresIssuerResponse: boolean
  flowId: string
  state: string
  integrationId: string
  verifier: string
  redirectUri: string
  startedFrom: string
  listens: boolean
  url: string
  input: 'callback' | 'redirect-url'
  expiresAt: number
  tokenEndpoint: URL
  resource?: string
  client: OAuthClient
  personKey: string
}

export interface IntegrationConnectionEvents {
  connectionChanged(personKey: string, event: IntegrationConnectionChangedEvent): void
  authFinished(personKey: string, event: IntegrationAuthFinishedEvent): void
}

export interface IntegrationOAuthStartOptions {
  callbackBaseUrl?: string
  fallbackHost: string
  fallbackPort: number
}

export interface IntegrationOAuthCallbackResult {
  status: 200 | 400 | 500
  html: string
}

export interface IntegrationOAuthDeps {
  connections: IntegrationConnectionStore
  integrations: Pick<IntegrationStore, 'get'>
  credentials: Pick<ConnectionCredentials, 'save' | 'readHostMcp' | 'remove'>
  tokenRenewed?: (integrationId: string, personKey: string) => void
  clients: IntegrationClients
  events: IntegrationConnectionEvents
  loopbackPort?: number
  recordRegisteredClient?: (integration: Integration, clientId: string) => void
  fetch?: typeof fetch
  now?: () => number
}

interface CallbackRoute {
  redirectUri: string
  listens: boolean
  input: 'callback' | 'redirect-url'
}

type Finish = { ok: true } | { ok: false; status: 400 | 500; title: string; message: string }

function callbackBase(value: string | undefined): string | null {
  if (!value || !URL.canParse(value)) return null
  const url = new URL(value)
  return url.protocol === 'http:' || url.protocol === 'https:' ? `${url.protocol}//${url.host}` : null
}

function errorText(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause)
  return text.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1').slice(0, 300)
}

export class IntegrationOAuth {
  private readonly flows = new Map<string, PendingFlow>()
  readonly refreshSchedule: OAuthRefreshSchedule
  private closed = false
  private readonly refreshing = new Map<string, Promise<OAuthToken | null>>()
  private readonly protocol: McpOAuth
  private readonly clientMetadata: PublishedClientMetadata
  private readonly documentClients: DocumentClientCheck
  private readonly loopback: LoopbackCallbackListener
  private loopbackIdleTimer: ReturnType<typeof setTimeout> | null = null
  private readonly fetch: typeof fetch
  private readonly now: () => number

  constructor(private readonly deps: IntegrationOAuthDeps) {
    this.fetch = deps.fetch ?? fetch
    this.now = deps.now ?? Date.now
    this.refreshSchedule = new OAuthRefreshSchedule(this.now, deps,
      (integrationId, personKey, token) => this.refreshIfDue(integrationId, personKey, token, true))
    this.protocol = new McpOAuth({ fetch: this.fetch, now: this.now })
    this.clientMetadata = new PublishedClientMetadata({ fetch: this.fetch, now: this.now })
    this.documentClients = new DocumentClientCheck({ fetch: this.fetch, now: this.now })
    this.loopback = new LoopbackCallbackListener(deps.loopbackPort ?? INTEGRATION_OAUTH_LOOPBACK_PORT, (params) => this.complete(params))
  }

  async clientDocumentConfirmed(): Promise<boolean> {
    return (await this.clientMetadata.current()) !== null
  }

  async start(integration: Integration, options: IntegrationOAuthStartOptions): Promise<IntegrationConnectStartResult> {
    const retired = retiredGoogleConnectorMessage(integration.url)
    if (retired) throw new Error(retired)
    if (integration.auth.kind !== 'oauth') throw new Error('This integration does not sign in with OAuth.')
    const personKey = requirePersonKey()
    this.dropExpired()
    const base = callbackBase(options.callbackBaseUrl)
    const startedFrom = base ?? ''
    for (const [state, flow] of this.flows) {
      if (flow.integrationId !== integration.id || flow.personKey !== personKey) continue
      if (flow.startedFrom === startedFrom) return waiting(flow)
      this.flows.delete(state)
    }
    let metadata: OAuthMetadata
    let client: OAuthClient
    let route: CallbackRoute
    try {
      metadata = await this.metadata(integration)
      route = await this.routeFor(integration, metadata.issuer, base, `http://${hostForUrl(options.fallbackHost)}:${options.fallbackPort}`)
      client = await this.clientFor(integration, metadata, route.redirectUri)
    } catch (error) {
      this.settleLoopback()
      log.warn('integration_oauth_start_failed', { integrationId: integration.id, error: errorText(error) })
      throw error
    }
    const { redirectUri } = route
    const { resource, options: signIn } = signInFor(integration)
    const { url, state, verifier } = await this.protocol.authorization({ metadata, client, redirectUri, resource, options: signIn })
    const flow: PendingFlow = {
      issuer: metadata.issuer,
      requiresIssuerResponse: metadata.authorizationResponseIssParameterSupported === true,
      flowId: randomUUID(),
      state,
      integrationId: integration.id,
      verifier,
      redirectUri,
      startedFrom,
      listens: route.listens,
      url,
      input: route.input,
      expiresAt: this.now() + FLOW_TTL_MS,
      tokenEndpoint: metadata.tokenEndpoint,
      resource,
      client,
      personKey,
    }
    this.flows.set(state, flow)
    log.info('integration_oauth_started', { integrationId: integration.id, flowId: flow.flowId, input: flow.input, loopback: route.listens })
    return waiting(flow)
  }

  private async routeFor(integration: Integration, issuer: string, base: string | null, fallbackOrigin: string): Promise<CallbackRoute> {
    const browserOnHost = base !== null && isLoopbackHostname(new URL(base).hostname)
    const ownerClientId = integration.auth.kind === 'oauth' ? integration.auth.clientId : undefined
    if (ownerClientId) {
      const saved = this.deps.clients.client(integration.id, issuer)
      const ownerRedirect = saved?.clientId === ownerClientId ? saved.redirectUris?.[0] : undefined
      if (!ownerRedirect) return { redirectUri: `${base ?? fallbackOrigin}${INTEGRATION_OAUTH_CALLBACK_PATH}`, listens: false, input: base ? 'callback' : 'redirect-url' }
      if (ownerRedirect !== INTEGRATION_OAUTH_LOOPBACK_URL || !browserOnHost) return { redirectUri: ownerRedirect, listens: false, input: browserOnHost ? 'callback' : 'redirect-url' }
      if ((await this.openLoopback()) !== ownerRedirect) throw new IntegrationCallbackPortBusyError()
      return { redirectUri: ownerRedirect, listens: true, input: 'callback' }
    }
    if (browserOnHost) return { redirectUri: await this.openLoopback(), listens: true, input: 'callback' }
    if (base) return { redirectUri: `${base}${INTEGRATION_OAUTH_CALLBACK_PATH}`, listens: false, input: 'callback' }
    return { redirectUri: INTEGRATION_OAUTH_LOOPBACK_URL, listens: false, input: 'redirect-url' }
  }

  private async openLoopback(): Promise<string> {
    const redirectUri = await this.loopback.open()
    if (this.loopbackIdleTimer) clearTimeout(this.loopbackIdleTimer)
    this.loopbackIdleTimer = setTimeout(() => {
      this.dropExpired()
      this.settleLoopback()
    }, FLOW_TTL_MS)
    this.loopbackIdleTimer.unref?.()
    return redirectUri
  }

  private settleLoopback(): void {
    if ([...this.flows.values()].some((flow) => flow.listens)) return
    if (this.loopbackIdleTimer) clearTimeout(this.loopbackIdleTimer)
    this.loopbackIdleTimer = null
    this.loopback.close()
  }

  async registerAhead(integration: Integration): Promise<void> {
    const { auth } = integration
    if (auth.kind !== 'oauth' || auth.registration !== 'dynamic' || auth.clientId || auth.firstParty) return
    try {
      await this.clientFor(integration, await this.metadata(integration), INTEGRATION_OAUTH_LOOPBACK_URL)
    } catch {
    }
  }

  async complete(params: URLSearchParams): Promise<IntegrationOAuthCallbackResult> {
    const state = params.get('state')
    const flow = state ? this.flows.get(state) : undefined
    if (!flow) return callbackPage(400, 'Sign-in expired', 'Return to Solus and start the sign-in again.')
    const result = await this.finish(flow, params)
    this.settleLoopback()
    return result.ok ? callbackPage(200, "You're connected", 'Return to Solus to continue.') : callbackPage(result.status, result.title, result.message)
  }

  async submitRedirect(flowId: string, pasted: string): Promise<void> {
    const flow = this.ownFlow(flowId)
    if (!flow) throw new Error(EXPIRED_MESSAGE)
    if (!URL.canParse(pasted)) throw new Error('Paste the whole address the browser ended on.')
    const params = new URL(pasted).searchParams
    if (params.get('state') !== flow.state) throw new Error('That address belongs to another sign-in. Paste the address this sign-in ended on.')
    const result = await this.finish(flow, params)
    this.settleLoopback()
    if (!result.ok) throw new Error(result.message)
  }

  cancel(flowId: string): boolean {
    const flow = this.ownFlow(flowId)
    if (!flow) return false
    this.flows.delete(flow.state)
    this.settleLoopback()
    this.deps.events.authFinished(flow.personKey, { flowId, integrationId: flow.integrationId, outcome: 'cancelled' })
    return true
  }

  async close(): Promise<void> {
    this.closed = true
    this.refreshSchedule.close()
    this.flows.clear()
    this.settleLoopback()
    await Promise.allSettled(this.refreshing.values())
  }

  refreshIfDue(integrationId: string, personKey: string, token: OAuthToken, idle = false): Promise<OAuthToken | null> {
    if (this.closed) return Promise.resolve(null)
    const key = `${integrationId}\u0000${personKey}`
    const pending = this.refreshing.get(key)
    if (pending) return pending
    if (!idle && !this.protocol.isRefreshDue(token)) {
      this.refreshSchedule.schedule(integrationId, personKey, token)
      return Promise.resolve(token)
    }
    const current = idle ? token : this.refreshSchedule.hostGrant(integrationId, personKey)
    if (!current || current.issuer !== token.issuer) return Promise.resolve(null)
    if (current.accessToken !== token.accessToken || current.refreshToken !== token.refreshToken || current.expiresAt !== token.expiresAt) {
      return Promise.resolve(current)
    }
    this.refreshSchedule.cancel(integrationId, personKey)
    if (!current.refreshToken) {
      this.record(integrationId, personKey, 'needs-sign-in', 'The sign-in expired. Sign in again.')
      return Promise.resolve(null)
    }
    const refreshed = this.refresh(integrationId, personKey, current, current.refreshToken).finally(() => this.refreshing.delete(key))
    this.refreshing.set(key, refreshed)
    return refreshed
  }

  async revoke(integration: Integration, token: OAuthToken): Promise<void> {
    if (token.clientId && token.clientId === firstPartyOAuthClient('google')?.clientId) {
      log.info('integration_token_revoke_skipped', { integrationId: integration.id, reason: 'shared_first_party_grant' })
      return
    }
    try {
      if (!(await this.acceptsToken(integration, token))) return
      const status = await this.protocol.revoke(await this.metadata(integration), this.clientForToken(integration, token), token)
      if (status !== null) log.info('integration_token_revoked', { integrationId: integration.id, status })
    } catch (error) {
      log.warn('integration_token_revoke_failed', { integrationId: integration.id, error: errorText(error) })
    }
  }

  async tokenEndpointOf(integration: Integration): Promise<URL> {
    return (await this.metadata(integration)).tokenEndpoint
  }

  async oauthAuthAt(url: string, discover: string): Promise<IntegrationAuth> {
    const metadata = await this.protocol.discover(discover)
    const registration = metadata.clientIdMetadataDocumentSupported ? 'metadata-document' : metadata.registrationEndpoint ? 'dynamic' : 'client-required'
    const auth: IntegrationAuth = { kind: 'oauth', discover, registration }
    const firstParty = firstPartyFor({ authorizationEndpoint: metadata.authorizationEndpoint.href, tokenEndpoint: metadata.tokenEndpoint.href }, url)
    if (firstParty) auth.firstParty = firstParty
    return auth
  }

  async withOwnerClient(integration: Integration, input: IntegrationOAuthClientInput | null): Promise<IntegrationAuth> {
    const { auth } = integration
    if (auth.kind !== 'oauth') throw new Error('This integration does not sign in with OAuth.')
    const rest: IntegrationAuth = { kind: 'oauth', discover: auth.discover, registration: auth.registration }
    if (auth.scopes) rest.scopes = auth.scopes
    if (auth.registeredClientId) rest.registeredClientId = auth.registeredClientId
    if (auth.firstParty) rest.firstParty = auth.firstParty
    if (!input) {
      this.deps.clients.removeClient(integration.id)
      return rest
    }
    const { clientId, clientSecret } = input
    const redirectUris = [INTEGRATION_OAUTH_LOOPBACK_URL]
    this.deps.clients.saveClient(integration.id, await this.issuerOf(integration), clientSecret
      ? { clientId, clientSecret, tokenEndpointAuthMethod: 'client_secret_post', redirectUris }
      : { clientId, tokenEndpointAuthMethod: 'none', redirectUris })
    return { ...rest, clientId, hasClientSecret: Boolean(clientSecret) }
  }

  async issuerOf(integration: Integration): Promise<string> {
    return (await this.metadata(integration)).issuer
  }

  async acceptsToken(integration: Integration, token: OAuthToken): Promise<boolean> {
    if (integration.auth.kind !== 'oauth') return true
    return token.issuer === (await this.metadata(integration)).issuer
  }

  clientForToken(integration: Integration, token: OAuthToken): OAuthClient {
    const saved = token.issuer ? this.deps.clients.client(integration.id, token.issuer) : null
    if (saved && (!token.clientId || saved.clientId === token.clientId)) return saved
    if (!token.clientId) throw new Error('the token names no client')
    const firstPartyId = new IntegrationSignIn(integration).firstParty
    const firstParty = firstPartyId ? firstPartyOAuthClient(firstPartyId) : null
    if (firstParty?.clientId === token.clientId) return firstParty
    return { clientId: token.clientId }
  }

  private ownFlow(flowId: string): PendingFlow | undefined {
    const personKey = currentPersonKey()
    return [...this.flows.values()].find((flow) => flow.flowId === flowId && flow.personKey === personKey)
  }

  private dropExpired(): void {
    const now = this.now()
    for (const [state, flow] of this.flows) {
      if (flow.expiresAt < now) this.flows.delete(state)
    }
  }

  private async finish(flow: PendingFlow, params: URLSearchParams): Promise<Finish> {
    this.flows.delete(flow.state)
    const { flowId, integrationId } = flow
    const user = flow.personKey
    const failed = (status: 400 | 500, title: string, message: string): Finish => {
      this.deps.events.authFinished(user, { flowId, integrationId, outcome: 'failed', message })
      return { ok: false, status, title, message }
    }
    if (this.now() > flow.expiresAt) return failed(400, 'Sign-in expired', EXPIRED_MESSAGE)
    const responseIssuer = params.get('iss')
    if (responseIssuer !== null && responseIssuer !== flow.issuer) return failed(400, 'Sign-in failed', 'The sign-in response came from a different issuer. Start the sign-in again.')
    if (responseIssuer === null && flow.requiresIssuerResponse) return failed(400, 'Sign-in failed', 'The server did not identify its issuer. Start the sign-in again.')
    if (params.get('error')) {
      const message = 'The sign-in was cancelled.'
      this.deps.events.authFinished(user, { flowId, integrationId, outcome: 'cancelled', message })
      return { ok: false, status: 400, title: 'Sign-in cancelled', message }
    }
    const code = params.get('code')
    if (!code) return failed(400, 'Sign-in failed', 'The server did not return a code. Start the sign-in again.')
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (!integration) return failed(400, 'Sign-in failed', 'That integration is no longer on this host.')
    try {
      const token = await this.protocol.exchange({ tokenEndpoint: flow.tokenEndpoint, client: flow.client, code, redirectUri: flow.redirectUri, verifier: flow.verifier, resource: flow.resource })
      token.issuer = flow.issuer
      const label = await identityLabel(integration, token.accessToken, this.fetch)
      this.deps.credentials.save(user, mcpCredentialRef(integration), token)
      const connection = this.deps.connections.upsert(integrationId, user, {
        status: 'connected',
        source: 'host',
        label,
        info: label ? { displayName: label } : null,
        error: null,
      })
      this.refreshSchedule.schedule(integrationId, user, token)
      this.deps.events.connectionChanged(user, { integrationId, connection })
      this.deps.events.authFinished(user, { flowId, integrationId, outcome: 'connected' })
      log.info('integration_oauth_connected', { integrationId, flowId, personKey: user })
      return { ok: true }
    } catch (error) {
      log.warn('integration_oauth_failed', { integrationId, flowId, error: errorText(error) })
      const plain = error instanceof OAuthSignInError || error instanceof EncryptionUnavailableError || error instanceof ServerCredentialRefusedError
      return failed(500, 'Sign-in failed', plain ? error.message : 'Return to Solus and start the sign-in again.')
    }
  }

  private async refresh(integrationId: string, personKey: string, token: OAuthToken, refreshToken: string): Promise<OAuthToken | null> {
    const integration = this.deps.integrations.get(integrationId, ANY_ORGANIZATION)
    if (integration?.auth.kind !== 'oauth') return null
    const stillCurrent = () => {
      const current = this.refreshSchedule.hostGrant(integrationId, personKey, integration)
      return current?.refreshToken === refreshToken && current.accessToken === token.accessToken && current.issuer === token.issuer && current.expiresAt === token.expiresAt
    }
    try {
      const metadata = await this.metadata(integration)
      if (this.closed || !stillCurrent()) return null
      if (token.issuer !== metadata.issuer || (integration.auth.clientId && integration.auth.clientId !== token.clientId)) {
        this.record(integrationId, personKey, 'needs-sign-in', 'The sign-in server changed. Sign in again.')
        return null
      }
      const refreshed = await this.protocol.refresh({ tokenEndpoint: metadata.tokenEndpoint, client: this.clientForToken(integration, token), refreshToken, resource: signInFor(integration).resource })
      if (!stillCurrent()) return null
      refreshed.issuer = metadata.issuer
      try {
        this.deps.credentials.save(personKey, mcpCredentialRef(integration), refreshed)
      } catch {
        log.warn('integration_token_persist_failed', { integrationId })
        this.record(integrationId, personKey, 'needs-sign-in', 'Solus could not save the renewed sign-in. Sign in again.')
        return null
      }
      this.refreshSchedule.schedule(integrationId, personKey, refreshed)
      if (integration.kind === 'mcp') this.deps.tokenRenewed?.(integrationId, personKey)
      log.info('integration_token_refreshed', { integrationId, personKey })
      if (this.deps.connections.get(integrationId, personKey)?.status === 'error') {
        const connection = this.deps.connections.upsert(integrationId, personKey, { status: 'connected', error: null })
        this.deps.events.connectionChanged(personKey, { integrationId, connection })
      }
      return refreshed
    } catch (error) {
      if (!stillCurrent()) return null
      const refused = error instanceof OAuthGrantRefusedError
      log.warn('integration_token_refresh_failed', { integrationId, personKey, refused })
      if (refused) {
        this.deps.credentials.remove(personKey, mcpCredentialRef(integration))
        this.record(integrationId, personKey, 'needs-sign-in', 'The server ended the sign-in. Sign in again.')
        return null
      }
      this.refreshSchedule.schedule(integrationId, personKey, token)
      if (token.expiresAt !== undefined && token.expiresAt > this.now()) return token
      this.record(integrationId, personKey, 'error', 'Solus could not renew the sign-in. It will try again.')
      return null
    }
  }

  private metadata(integration: Integration): Promise<OAuthMetadata> {
    const discover = new IntegrationSignIn(integration).discoverAddress
    if (!discover) return Promise.reject(new OAuthSignInError('This integration does not sign in with OAuth.'))
    return this.protocol.discover(discover)
  }

  private async clientFor(integration: Integration, metadata: OAuthMetadata, redirectUri: string): Promise<OAuthClient> {
    const saved = this.deps.clients.client(integration.id, metadata.issuer)
    const adminClientId = integration.auth.kind === 'oauth' ? integration.auth.clientId : undefined
    if (adminClientId) return saved?.clientId === adminClientId ? saved : { clientId: adminClientId }
    const firstPartyId = new IntegrationSignIn(integration).firstParty
    const firstParty = firstPartyId ? firstPartyOAuthClient(firstPartyId) : null
    if (firstParty) return firstParty
    if (firstPartyId && firstPartyClientById(firstPartyId).signsInThroughAccount) {
      throw new OAuthClientRequiredError(`Sign in to Solus to connect with ${firstPartyClientById(firstPartyId).label}, or enter your own OAuth client.`)
    }
    const documentClient = await this.metadataDocumentClient(integration, metadata, redirectUri)
    if (documentClient) {
      log.info('integration_client_metadata_document', { integrationId: integration.id })
      return documentClient
    }
    if (saved?.redirectUris?.includes(redirectUri)) return saved
    if (!metadata.registrationEndpoint) throw new OAuthClientRequiredError(OAUTH_CLIENT_REQUIRED_MESSAGE)
    try {
      const client = await this.protocol.register(metadata, [...(saved?.redirectUris ?? []), redirectUri])
      this.deps.clients.saveClient(integration.id, metadata.issuer, client)
      if (integration.auth.kind === 'oauth' && integration.auth.registeredClientId !== client.clientId) this.deps.recordRegisteredClient?.(integration, client.clientId)
      log.info('integration_client_registered', { integrationId: integration.id })
      return client
    } catch (error) {
      log.warn('integration_client_registration_failed', { integrationId: integration.id, error: errorText(error) })
      throw error
    }
  }

  private async metadataDocumentClient(integration: Integration, metadata: OAuthMetadata, redirectUri: string): Promise<OAuthClient | null> {
    if (!metadata.clientIdMetadataDocumentSupported) return null
    const published = await this.clientMetadata.current()
    if (!published?.redirect_uris.includes(redirectUri)) return null
    const client: OAuthClient = { clientId: published.client_id, tokenEndpointAuthMethod: 'none', redirectUris: published.redirect_uris }
    const { resource, options } = signInFor(integration)
    const { url } = await this.protocol.authorization({ metadata, client, redirectUri, resource, options })
    if (await this.documentClients.refuses(metadata.issuer, url, redirectUri)) {
      log.info('integration_client_metadata_document_refused', { integrationId: integration.id, issuer: metadata.issuer })
      return null
    }
    return client
  }

  private record(integrationId: string, personKey: string, status: 'needs-sign-in' | 'error', error: string): void {
    const connection = this.deps.connections.upsert(integrationId, personKey, { status, error })
    this.deps.events.connectionChanged(personKey, { integrationId, connection })
  }
}

function waiting(flow: PendingFlow): IntegrationConnectStartResult {
  return { kind: 'waiting', flowId: flow.flowId, url: flow.url, input: flow.input, expiresAt: new Date(flow.expiresAt).toISOString() }
}

export function callbackPage(status: 200 | 400 | 500, title: string, message: string): { status: 200 | 400 | 500; html: string } {
  return {
    status,
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
    main { width: min(420px, calc(100vw - 48px)); border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 18px; padding: 32px; box-shadow: 0 24px 70px color-mix(in srgb, CanvasText 12%, transparent); }
    .mark { width: 40px; height: 40px; border-radius: 999px; display: grid; place-items: center; background: #2563eb; color: white; font-weight: 700; margin-bottom: 20px; }
    h1 { font-size: 1.35rem; line-height: 1.2; margin: 0 0 10px; letter-spacing: 0; }
    p { font-size: 0.95rem; line-height: 1.6; margin: 0; color: color-mix(in srgb, CanvasText 68%, transparent); }
  </style>
</head>
<body>
  <main>
    <div class="mark">${status < 400 ? '&#10003;' : '!'}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`,
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
