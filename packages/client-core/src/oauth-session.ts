import { z } from 'zod'
import type { AccountState, SignInEnd } from '@solus/contracts/account-types'
import {
  SIGN_IN_SCOPES,
  identityClaimsSchema,
  tokenResourceUri,
  type AccountIdentity,
  type TokenResource,
} from '@solus/contracts/auth/clients'
import { ACCESS_TOKEN_TYPE, ACCOUNT_AUDIENCE, SOLUS_API_AUDIENCE, TOKEN_EXCHANGE_GRANT_TYPE, accountResponseSchema, directoryResponseSchema, type AccountResponse, type DirectoryResponse } from '@solus/contracts/uplink'
import type { AccountSettingsResponse } from '@solus/contracts/settings'


export interface StoredGrant {
  refreshToken: string
  idToken: string
  identity: AccountIdentity
  signedInAt: number
}

export const storedGrantSchema = z.object({
  refreshToken: z.string().min(1),
  idToken: z.string().min(1),
  identity: z.object({
    sub: z.string().min(1),
    email: z.string(),
    emailVerified: z.boolean(),
    name: z.string().nullable(),
    picture: z.string().nullable(),
  }),
  signedInAt: z.number(),
}) satisfies z.ZodType<StoredGrant>

export interface TokenStore {
  load(): StoredGrant | null
  save(grant: StoredGrant): void
  clear(): void
}

export interface BrowserAuthorization {
  readonly redirectUri: string
  complete(authorizeUrl: URL): Promise<URL | null>
  cancel(): void
}

export interface BrowserAuthorizer {
  start(): Promise<BrowserAuthorization>
}

export interface PendingSignIn {
  state: string
  nonce: string
  codeVerifier: string
  redirectUri: string
}

export interface OAuthSessionLog {
  info(event: string, data?: { [key: string]: string | number | boolean | null }): void
  warn(event: string, data?: { [key: string]: string | number | boolean | null }): void
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface OAuthSessionDeps {
  cloudOrigin: string
  clientId: string
  store: TokenStore
  authorizer?: BrowserAuthorizer
  machineName?: string
  fetch: FetchLike
  now: () => number
  log?: OAuthSessionLog
  randomBytes?: (length: number) => Uint8Array
  sha256?: (data: Uint8Array) => Promise<Uint8Array>
}

export const ACCESS_TOKEN_RENEW_LEAD_MS = 60_000
const SERVERS_TOKEN_KEY = `${ACCOUNT_AUDIENCE} ${SOLUS_API_AUDIENCE}`
const REQUEST_TIMEOUT_MS = 15_000
const STARTUP_SNAPSHOT_MAX_AGE_MS = 30_000

export const discoverySchema = z.object({
  issuer: z.string().min(1),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  userinfo_endpoint: z.url(),
  revocation_endpoint: z.url(),
})
export type Discovery = z.infer<typeof discoverySchema>

export const oauthTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  startup: z.object({ account: accountResponseSchema, settings: z.json(), directory: directoryResponseSchema.optional().catch(undefined) }).optional(),
})
export type OAuthTokenResponse = z.infer<typeof oauthTokenResponseSchema>

const tokenErrorSchema = z.object({
  error: z.string(),
  error_description: z.string().optional(),
  solus_refusal: z.string().optional(),
})

const serversAccessTokenSchema = z.object({
  iss: z.string(), sub: z.string(), client_id: z.string(),
  aud: z.array(z.string()), exp: z.number(), grant_id: z.string().min(1),
})

export interface ResourceRefusal {
  status: number
  code: string
  description: string | null
  rule: string | null
}

export function isLastingRefusal(refusal: ResourceRefusal): boolean {
  if (refusal.status >= 500 || refusal.status === 429) return false
  if (refusal.rule) return refusal.rule !== 'host_not_linked'
  return refusal.code === 'invalid_target' || refusal.code === 'access_denied' || refusal.code === 'unauthorized_client'
}

const idTokenSchema = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nonce: z.string().optional(),
})

const grantIssuerSchema = z.object({ iss: z.string().min(1) })

interface CachedToken {
  token: string
  expiresAt: number
}

export class OAuthSession {
  private current: AccountState
  private grant: StoredGrant | null
  private readonly cache = new Map<string, CachedToken>()
  private startupAccount: AccountResponse | null = null
  private startupSettings: NonNullable<OAuthTokenResponse['startup']>['settings'] | undefined
  private startupDirectory: DirectoryResponse | null = null
  private startupExpiresAt = 0
  private readonly inFlight = new Map<string, Promise<string | null>>()
  private readonly refusals = new Map<string, ResourceRefusal>()
  private readonly hostTokens = new Map<string, CachedToken>()
  private readonly hostExchanges = new Map<string, Promise<string | null>>()
  private refreshChain: Promise<void> = Promise.resolve()
  private discoveryRead: Promise<Discovery> | null = null
  private authorization: BrowserAuthorization | null = null
  private isEnding = false
  private readonly listeners = new Set<(state: AccountState) => void>()
  private origin: string

  constructor(private readonly deps: OAuthSessionDeps) {
    this.origin = deps.cloudOrigin
    this.grant = this.storedGrant()
    this.current = this.grant ? this.signedIn(this.grant, false) : { kind: 'signed-out' }
  }

  state(): AccountState {
    return this.current
  }

  get cloudOrigin(): string {
    return this.origin
  }

  useCloudOrigin(origin: string): boolean {
    if (this.grant || this.authorization || this.isEnding) return false
    if (origin === this.origin) return true
    this.origin = origin
    this.discoveryRead = null
    this.clearStartup()
    this.cache.clear()
    this.hostTokens.clear()
    this.refusals.clear()
    this.grant = this.storedGrant()
    this.setState(this.grant ? this.signedIn(this.grant, false) : { kind: 'signed-out' })
    this.log('info', 'oauth_origin_changed')
    return true
  }

  private storedGrant(): StoredGrant | null {
    const grant = this.deps.store.load()
    if (!grant) return null
    const issuer = decodeJwtClaims(grant.idToken, grantIssuerSchema)?.iss
    if (issuer !== undefined && issuer.replace(/\/$/, '') !== this.origin) {
      this.log('info', 'oauth_stored_grant_of_other_origin')
      return null
    }
    return grant
  }

  takeStartupAccount(): AccountResponse | null {
    const account = !this.isEnding && this.deps.now() < this.startupExpiresAt ? this.startupAccount : null
    this.startupAccount = null
    return account
  }

  takeStartupDirectory(): DirectoryResponse | null {
    const directory = !this.isEnding && this.deps.now() < this.startupExpiresAt ? this.startupDirectory : null
    this.startupDirectory = null
    return directory
  }

  async takeStartupSettings(): Promise<AccountSettingsResponse | null> {
    const raw = this.startupSettings
    this.startupSettings = undefined
    if (raw === undefined || this.isEnding || this.deps.now() >= this.startupExpiresAt) return null
    const grant = this.grant
    const { accountSettingsResponseSchema } = await import('@solus/contracts/settings')
    if (this.isEnding || this.grant !== grant) return null
    return accountSettingsResponseSchema.parse(raw)
  }

  private clearStartup(): void {
    this.startupAccount = null
    this.startupDirectory = null
    this.startupSettings = undefined
    this.startupExpiresAt = 0
  }

  onChange(listener: (state: AccountState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  reload(): void {
    if (this.grant) return
    const grant = this.storedGrant()
    if (!grant) return
    this.grant = grant
    this.setState(this.signedIn(grant, false))
  }

  async signIn(): Promise<SignInEnd> {
    const authorizer = this.deps.authorizer
    if (!authorizer) return 'error'
    this.cancelSignIn()
    let authorization: BrowserAuthorization
    try {
      authorization = await authorizer.start()
    } catch (error) {
      this.log('warn', 'oauth_sign_in_ended', { end: 'error', reason: String(error) })
      return 'error'
    }
    this.authorization = authorization
    let begun: { authorizeUrl: URL; pending: PendingSignIn }
    try {
      begun = await this.beginSignIn(authorization.redirectUri)
    } catch (error) {
      authorization.cancel()
      if (this.authorization === authorization) this.authorization = null
      this.log('warn', 'oauth_sign_in_ended', { end: 'error', reason: String(error) })
      this.setState({ kind: 'invalid', reason: 'unreachable' })
      return 'error'
    }
    const callback = await authorization.complete(begun.authorizeUrl).catch(() => null)
    if (this.authorization !== authorization) return 'cancelled'
    this.authorization = null
    if (!callback) {
      this.log('info', 'oauth_sign_in_ended', { end: 'cancelled' })
      this.restoreAfterSignIn()
      return 'cancelled'
    }
    return this.completeSignIn(callback, begun.pending)
  }

  cancelSignIn(): void {
    const authorization = this.authorization
    if (!authorization) return
    this.authorization = null
    authorization.cancel()
    this.restoreAfterSignIn()
  }

  async beginSignIn(redirectUri: string): Promise<{ authorizeUrl: URL; pending: PendingSignIn }> {
    const discovery = await this.discovery()
    const pending: PendingSignIn = {
      state: this.randomToken(),
      nonce: this.randomToken(),
      codeVerifier: this.randomToken(),
      redirectUri,
    }
    const challenge = base64Url(await this.sha256(new TextEncoder().encode(pending.codeVerifier)))
    const authorizeUrl = new URL(discovery.authorization_endpoint)
    const query = authorizeUrl.searchParams
    query.set('response_type', 'code')
    query.set('client_id', this.deps.clientId)
    query.set('redirect_uri', redirectUri)
    query.set('scope', SIGN_IN_SCOPES.join(' '))
    query.set('state', pending.state)
    query.set('nonce', pending.nonce)
    query.set('code_challenge', challenge)
    query.set('code_challenge_method', 'S256')
    if (this.deps.machineName) query.set('machine_name', this.deps.machineName)
    query.append('resource', ACCOUNT_AUDIENCE)
    query.append('resource', SOLUS_API_AUDIENCE)
    this.setState({ kind: 'signing-in', authorizeUrl: authorizeUrl.toString() })
    this.log('info', 'oauth_sign_in_started')
    return { authorizeUrl, pending }
  }

  async completeSignIn(callback: URL, pending: PendingSignIn): Promise<SignInEnd> {
    const query = callback.searchParams
    if (query.get('state') !== pending.state) return this.failSignIn('error', 'state_mismatch')
    const error = query.get('error')
    if (error) return this.failSignIn(error === 'access_denied' ? 'denied' : 'error', error)
    const code = query.get('code')
    if (!code) return this.failSignIn('error', 'no_code')
    let discovery: Discovery
    let response: Response
    try {
      discovery = await this.discovery()
      response = await this.post(discovery.token_endpoint, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri,
        client_id: this.deps.clientId,
        code_verifier: pending.codeVerifier,
      })
    } catch (error) {
      this.log('warn', 'oauth_sign_in_ended', { end: 'error', reason: String(error) })
      this.setState({ kind: 'invalid', reason: 'unreachable' })
      return 'error'
    }
    if (!response.ok) return this.failSignIn('error', (await tokenErrorOf(response)).code)
    const tokens = oauthTokenResponseSchema.safeParse(await response.json().catch(() => null))
    if (!tokens.success) return this.failSignIn('error', 'malformed_token_response')
    if (!tokens.data.startup) return this.failSignIn('error', 'startup_missing')
    return this.adopt(tokens.data, discovery, pending.nonce)
  }

  async adoptTokens(tokens: OAuthTokenResponse): Promise<SignInEnd> {
    let discovery: Discovery
    try {
      discovery = await this.discovery()
    } catch (error) {
      return this.failSignIn('error', String(error))
    }
    return this.adopt(tokens, discovery, null)
  }

  async signOut(): Promise<void> {
    this.cancelSignIn()
    this.isEnding = true
    try {
      await this.refreshChain
      const grant = this.grant
      this.grant = null
      this.clearStartup()
      this.cache.clear()
      this.hostTokens.clear()
      this.refusals.clear()
      if (grant) {
        try {
          const discovery = await this.discovery()
          const response = await this.post(discovery.revocation_endpoint, {
            token: grant.refreshToken,
            token_type_hint: 'refresh_token',
            client_id: this.deps.clientId,
          })
          if (!response.ok) this.log('warn', 'oauth_revoke_refused', { status: response.status })
        } catch (error) {
          this.log('warn', 'oauth_revoke_failed', { reason: String(error) })
        }
      }
      this.clearStore()
      this.setState({ kind: 'signed-out' })
      this.log('info', 'oauth_signed_out')
    } finally {
      this.isEnding = false
    }
  }

  accessToken(resource: TokenResource, options: { refused?: string } = {}): Promise<string | null> {
    if (!this.grant || this.isEnding) return Promise.resolve(null)
    if (resource.kind === 'account' || resource.kind === 'api') {
      if (options.refused && this.cache.get(SERVERS_TOKEN_KEY)?.token === options.refused) this.cache.delete(SERVERS_TOKEN_KEY)
      return this.serversToken()
    }
    const uri = tokenResourceUri(resource)
    if (options.refused && this.hostTokens.get(uri)?.token === options.refused) this.hostTokens.delete(uri)
    return this.hostToken(uri)
  }

  private serversToken(): Promise<string | null> {
    const cached = this.cache.get(SERVERS_TOKEN_KEY)
    if (cached && this.isFresh(cached)) return Promise.resolve(cached.token)
    const running = this.inFlight.get(SERVERS_TOKEN_KEY)
    if (running) return running
    const turn = this.refreshChain.then(() => this.refresh())
    this.refreshChain = turn.then(() => undefined, () => undefined)
    const answer: Promise<string | null> = turn.catch((error) => {
      this.log('warn', 'oauth_refresh_failed', { reason: String(error) })
      return null
    }).finally(() => {
      if (this.inFlight.get(SERVERS_TOKEN_KEY) === answer) this.inFlight.delete(SERVERS_TOKEN_KEY)
    })
    this.inFlight.set(SERVERS_TOKEN_KEY, answer)
    return answer
  }

  private hostToken(uri: string): Promise<string | null> {
    const cached = this.hostTokens.get(uri)
    if (cached && this.isFresh(cached)) return Promise.resolve(cached.token)
    const running = this.hostExchanges.get(uri)
    if (running) return running
    const answer: Promise<string | null> = this.exchange(uri).catch((error) => {
      this.log('warn', 'oauth_exchange_failed', { resource: uri, reason: String(error) })
      return null
    }).finally(() => {
      if (this.hostExchanges.get(uri) === answer) this.hostExchanges.delete(uri)
    })
    this.hostExchanges.set(uri, answer)
    return answer
  }

  private isFresh(token: CachedToken): boolean {
    return token.expiresAt - ACCESS_TOKEN_RENEW_LEAD_MS > this.deps.now()
  }

  refusal(resource: TokenResource): ResourceRefusal | null {
    if (resource.kind === 'account' || resource.kind === 'api') return this.refusals.get(SERVERS_TOKEN_KEY) ?? null
    return this.refusals.get(tokenResourceUri(resource)) ?? this.refusals.get(SERVERS_TOKEN_KEY) ?? null
  }

  async refreshIdentity(): Promise<void> {
    const grant = this.grant
    if (!grant) return
    const token = await this.accessToken({ kind: 'account' })
    if (!token) return
    let response: Response
    try {
      const discovery = await this.discovery()
      response = await this.deps.fetch(discovery.userinfo_endpoint, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      this.markStale(true)
      return
    }
    if (!response.ok) {
      this.log('warn', 'oauth_userinfo_refused', { status: response.status })
      return
    }
    const identity = identityClaimsSchema.safeParse(await response.json().catch(() => null))
    if (!identity.success || !this.grant || this.grant.idToken !== grant.idToken) return
    this.grant = { ...this.grant, identity: identity.data }
    this.saveStore(this.grant)
    this.setState(this.signedIn(this.grant, false))
  }

  private async refresh(): Promise<string | null> {
    const grant = this.grant
    if (!grant || this.isEnding) return null
    let response: Response
    try {
      const discovery = await this.discovery()
      response = await this.post(discovery.token_endpoint, [
        ['grant_type', 'refresh_token'],
        ['refresh_token', grant.refreshToken],
        ['client_id', this.deps.clientId],
        ['resource', ACCOUNT_AUDIENCE],
        ['resource', SOLUS_API_AUDIENCE],
      ])
    } catch (error) {
      this.log('warn', 'oauth_refresh_unreachable', { reason: String(error) })
      this.markStale(true)
      return null
    }
    if (!response.ok) {
      const { code, description, rule } = await tokenErrorOf(response)
      if (code === 'invalid_grant') {
        this.log('info', 'oauth_grant_ended')
        this.endGrant(grant)
        return null
      }
      this.refusals.set(SERVERS_TOKEN_KEY, { status: response.status, code, description, rule })
      this.log('info', 'oauth_resource_refused', { resource: SERVERS_TOKEN_KEY, status: response.status, code, description, rule })
      if (response.status >= 500) this.markStale(true)
      return null
    }
    const tokens = oauthTokenResponseSchema.safeParse(await response.json().catch(() => null))
    if (!tokens.success) {
      this.log('warn', 'oauth_refresh_malformed')
      return null
    }
    if (tokens.data.refresh_token && this.grant?.refreshToken === grant.refreshToken) {
      this.grant = { ...this.grant, refreshToken: tokens.data.refresh_token }
      this.saveStore(this.grant)
    }
    this.cache.set(SERVERS_TOKEN_KEY, { token: tokens.data.access_token, expiresAt: this.expiresAt(tokens.data) })
    this.refusals.delete(SERVERS_TOKEN_KEY)
    this.markStale(false)
    return this.isEnding ? null : tokens.data.access_token
  }

  private async exchange(uri: string, isRetry = false): Promise<string | null> {
    const subjectToken = await this.serversToken()
    if (!subjectToken || !this.grant || this.isEnding) return null
    let response: Response
    try {
      const discovery = await this.discovery()
      response = await this.post(discovery.token_endpoint, [
        ['grant_type', TOKEN_EXCHANGE_GRANT_TYPE],
        ['client_id', this.deps.clientId],
        ['subject_token', subjectToken],
        ['subject_token_type', ACCESS_TOKEN_TYPE],
        ['resource', uri],
      ])
    } catch (error) {
      this.log('warn', 'oauth_exchange_unreachable', { resource: uri, reason: String(error) })
      this.markStale(true)
      return null
    }
    if (!response.ok) {
      const refusal = await tokenErrorOf(response)
      if (!isRetry && (response.status === 401 || refusal.code === 'invalid_token' || refusal.code === 'invalid_grant')) {
        if (this.cache.get(SERVERS_TOKEN_KEY)?.token === subjectToken) this.cache.delete(SERVERS_TOKEN_KEY)
        return this.exchange(uri, true)
      }
      this.refusals.set(uri, { status: response.status, ...refusal })
      this.log('info', 'oauth_resource_refused', { resource: uri, status: response.status, code: refusal.code, description: refusal.description, rule: refusal.rule })
      if (response.status >= 500) this.markStale(true)
      return null
    }
    const tokens = oauthTokenResponseSchema.safeParse(await response.json().catch(() => null))
    if (!tokens.success) {
      this.log('warn', 'oauth_exchange_malformed', { resource: uri })
      return null
    }
    if (this.isEnding || !this.grant) return null
    this.hostTokens.set(uri, { token: tokens.data.access_token, expiresAt: this.expiresAt(tokens.data) })
    this.refusals.delete(uri)
    this.markStale(false)
    return tokens.data.access_token
  }

  private expiresAt(tokens: OAuthTokenResponse): number {
    return this.deps.now() + (tokens.expires_in ?? 300) * 1000
  }

  private async adopt(tokens: OAuthTokenResponse, discovery: Discovery, nonce: string | null): Promise<SignInEnd> {
    if (!tokens.refresh_token || !tokens.id_token) return this.failSignIn('error', 'tokens_incomplete')
    const identity = this.identityOf(tokens.id_token, discovery, nonce)
    if (!identity) return this.failSignIn('error', 'id_token_invalid')
    const access = decodeJwtClaims(tokens.access_token, serversAccessTokenSchema)
    if (!access || access.iss !== discovery.issuer || access.sub !== identity.sub || access.client_id !== this.deps.clientId
      || !access.aud.includes(ACCOUNT_AUDIENCE) || !access.aud.includes(SOLUS_API_AUDIENCE) || access.exp * 1000 <= this.deps.now()) {
      return this.failSignIn('error', 'access_token_invalid')
    }
    if (tokens.startup && tokens.startup.account.userId !== identity.sub) return this.failSignIn('error', 'startup_identity_invalid')
    const grant: StoredGrant = {
      refreshToken: tokens.refresh_token,
      idToken: tokens.id_token,
      identity,
      signedInAt: this.deps.now(),
    }
    try {
      this.deps.store.save(grant)
    } catch (error) {
      this.log('warn', 'oauth_store_failed', { reason: String(error) })
      return this.failSignIn('error', 'store_failed')
    }
    this.grant = grant
    this.startupAccount = tokens.startup?.account ?? null
    this.startupSettings = tokens.startup?.settings
    this.startupDirectory = tokens.startup?.directory ?? null
    this.startupExpiresAt = this.deps.now() + STARTUP_SNAPSHOT_MAX_AGE_MS
    this.cache.clear()
    this.cache.set(SERVERS_TOKEN_KEY, { token: tokens.access_token, expiresAt: Math.min(access.exp * 1000, this.expiresAt(tokens)) })
    this.hostTokens.clear()
    this.refusals.clear()
    this.setState(this.signedIn(grant, false))
    this.log('info', 'oauth_sign_in_ended', { end: 'approved' })
    return 'approved'
  }

  private identityOf(idToken: string, discovery: Discovery, nonce: string | null): AccountIdentity | null {
    const claims = decodeJwtClaims(idToken, idTokenSchema)
    if (!claims) return null
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (claims.iss !== discovery.issuer) return null
    if (!audiences.includes(this.deps.clientId)) return null
    if (claims.exp * 1000 <= this.deps.now()) return null
    if (nonce !== null && claims.nonce !== nonce) return null
    return decodeJwtClaims(idToken, identityClaimsSchema)
  }

  private endGrant(grant: StoredGrant): void {
    if (this.grant?.refreshToken !== grant.refreshToken) return
    this.grant = null
    this.clearStartup()
    this.cache.clear()
    this.hostTokens.clear()
    this.refusals.clear()
    this.clearStore()
    this.setState({ kind: 'invalid', reason: 'revoked' })
  }

  private failSignIn(end: SignInEnd, reason: string): SignInEnd {
    this.log('info', 'oauth_sign_in_ended', { end, reason })
    this.restoreAfterSignIn()
    return end
  }

  private restoreAfterSignIn(): void {
    this.setState(this.grant ? this.signedIn(this.grant, false) : { kind: 'signed-out' })
  }

  private markStale(isStale: boolean): void {
    if (this.current.kind !== 'signed-in' || this.current.isStale === isStale || !this.grant) return
    this.setState(this.signedIn(this.grant, isStale))
  }

  private signedIn(grant: StoredGrant, isStale: boolean): AccountState {
    return { kind: 'signed-in', identity: grant.identity, consoleUrl: this.origin, signedInAt: grant.signedInAt, isStale }
  }

  private setState(state: AccountState): void {
    this.current = state
    for (const listener of this.listeners) listener(state)
  }

  private saveStore(grant: StoredGrant): void {
    try {
      this.deps.store.save(grant)
    } catch (error) {
      this.log('warn', 'oauth_store_failed', { reason: String(error) })
    }
  }

  private clearStore(): void {
    try {
      this.deps.store.clear()
    } catch (error) {
      this.log('warn', 'oauth_store_clear_failed', { reason: String(error) })
    }
  }

  private discovery(): Promise<Discovery> {
    if (!this.discoveryRead) {
      const read = (async () => {
        const origin = this.origin
        const response = await this.deps.fetch(`${origin}/.well-known/openid-configuration`, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (!response.ok) throw new Error(`discovery_failed_${response.status}`)
        return fromIssuer(discoverySchema.parse(await response.json()), origin)
      })()
      this.discoveryRead = read
      read.catch(() => {
        if (this.discoveryRead === read) this.discoveryRead = null
      })
    }
    return this.discoveryRead
  }

  private post(url: string, form: { [name: string]: string } | Array<[string, string]>): Promise<Response> {
    return this.deps.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }

  private randomToken(): string {
    const bytes = this.deps.randomBytes ? this.deps.randomBytes(32) : globalThis.crypto.getRandomValues(new Uint8Array(32))
    return base64Url(bytes)
  }

  private async sha256(data: Uint8Array): Promise<Uint8Array> {
    if (this.deps.sha256) return this.deps.sha256(data)
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))
  }

  private log(level: 'info' | 'warn', event: string, data?: { [key: string]: string | number | boolean | null }): void {
    this.deps.log?.[level](event, data)
  }
}

function fromIssuer(discovery: Discovery, origin: string): Discovery {
  if (discovery.issuer.replace(/\/$/, '') !== origin) throw new Error('discovery_issuer_mismatch')
  return discovery
}

export function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeJwtClaims<T>(token: string, schema: z.ZodType<T>): T | null {
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
    const parsed = schema.safeParse(JSON.parse(new TextDecoder().decode(bytes)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

async function tokenErrorOf(response: Response): Promise<Omit<ResourceRefusal, 'status'>> {
  const parsed = tokenErrorSchema.safeParse(await response.json().catch(() => null))
  return parsed.success
    ? { code: parsed.data.error, description: parsed.data.error_description ?? null, rule: parsed.data.solus_refusal ?? null }
    : { code: `http_${response.status}`, description: null, rule: null }
}
