import type { AccountState, SignInEnd } from '@solus/contracts/account-types'
import { SOLUS_CLIENT_IDS, type TokenResource } from '@solus/contracts/auth/clients'
import { OAuthSession, type BrowserAuthorizer } from '@solus/client-core/oauth-session'
import { httpClient, type HttpRequest, type HttpResult } from '@solus/client-core/http-request'
import { cloudApi, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import type { AccountSettingsResponse } from '@solus/contracts/settings'
import type { AccountResponse, DirectoryResponse } from '@solus/contracts/uplink'
import { createLogger } from '@solus/server/logger'
import type { AccountStore } from './account-store'

const log = createLogger('main', 'account-session')

export const VERIFY_INTERVAL_MS = 10 * 60_000

export interface AccountSessionDeps {
  cloudOrigin: string
  store: AccountStore
  authorizer: BrowserAuthorizer
  machineName: string
  fetch: typeof fetch
  now: () => number
  onStateChange: (state: AccountState) => void
}

export class AccountSession {
  private readonly oauth: OAuthSession
  private isEncryptionUnavailable: boolean
  private lastVerifyAttemptAt = 0
  private readonly listeners = new Set<(state: AccountState) => void>()

  constructor(private readonly deps: AccountSessionDeps) {
    this.isEncryptionUnavailable = !deps.store.canPersist()
    this.oauth = new OAuthSession({
      cloudOrigin: deps.cloudOrigin,
      clientId: SOLUS_CLIENT_IDS.desktop,
      store: deps.store,
      authorizer: deps.authorizer,
      machineName: deps.machineName,
      fetch: deps.fetch,
      now: deps.now,
      log: { info: (event, data) => log.info(event, data ?? {}), warn: (event, data) => log.warn(event, data ?? {}) },
    })
    this.oauth.onChange(() => this.announce())
    log.info('account_boot_state', { kind: this.current().kind, canPersist: !this.isEncryptionUnavailable })
  }

  current(): AccountState {
    return this.isEncryptionUnavailable ? { kind: 'unavailable', reason: 'encryption' } : this.oauth.state()
  }

  reloadFromDisk(): void {
    if (!this.deps.store.canPersist()) return
    const wasUnavailable = this.isEncryptionUnavailable
    this.isEncryptionUnavailable = false
    const before = this.oauth.state().kind
    this.oauth.reload()
    if (this.oauth.state().kind !== before) log.info('account_reloaded_after_ready')
    else if (wasUnavailable) this.announce()
  }

  onChange(listener: (state: AccountState) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private announce(): void {
    const state = this.current()
    this.deps.onStateChange(state)
    for (const listener of this.listeners) listener(state)
  }

  get cloudOrigin(): string {
    return this.oauth.cloudOrigin
  }

  useCloudOrigin(origin: string): boolean {
    return this.oauth.useCloudOrigin(origin)
  }

  get isSignedIn(): boolean {
    return this.current().kind === 'signed-in'
  }

  accessToken(resource: TokenResource, options?: { refused?: string }): Promise<string | null> {
    return this.oauth.accessToken(resource, options)
  }

  cloud(timeoutMs?: number): SolusCloudApi {
    return cloudApi({ request: (path, init = {}) => this.requestCloud(path, { ...init, timeoutMs: init.timeoutMs ?? timeoutMs }) })
  }

  private async requestCloud(path: string, init: HttpRequest): Promise<HttpResult> {
    const method = init.method ?? 'GET'
    if (method !== 'GET') {
      this.oauth.takeStartupAccount()
      this.oauth.takeStartupDirectory()
      await this.oauth.takeStartupSettings().catch(() => null)
    }
    if (!this.isSignedIn) return { kind: 'signed-out' }
    const client = httpClient({ baseUrl: this.oauth.cloudOrigin, token: (options) => this.oauth.accessToken({ kind: 'account' }, options), fetch: this.deps.fetch })
    const result = await client.request(path, init)
    if (result.kind === 'signed-out') {
      log.info('cloud_request_skipped_no_token', { path, state: this.current().kind })
      return this.isSignedIn ? { kind: 'unreachable', error: new Error('Solus Cloud gave no token for this account.') } : result
    }
    if (result.kind === 'unreachable') log.warn('cloud_request_failed', { method, path, error: result.error.message })
    else if (method !== 'GET' || !result.response.ok) log.info('cloud_request_answered', { method, path, status: result.response.status })
    return result
  }

  takeStartupAccount(): AccountResponse | null {
    return this.oauth.takeStartupAccount()
  }

  takeStartupDirectory(): DirectoryResponse | null {
    return this.oauth.takeStartupDirectory()
  }

  takeStartupSettings(): Promise<AccountSettingsResponse | null> {
    return this.oauth.takeStartupSettings()
  }

  async signIn(): Promise<SignInEnd> {
    if (!this.deps.store.canPersist()) {
      this.isEncryptionUnavailable = true
      this.announce()
      throw new Error('Sign-in needs secure system storage. Install or unlock your desktop keyring, then try again.')
    }
    this.reloadFromDisk()
    return this.oauth.signIn()
  }

  cancelSignIn(): void {
    this.oauth.cancelSignIn()
  }

  signOut(): Promise<void> {
    return this.oauth.signOut()
  }

  async verify(reason: 'boot' | 'focus' | 'retry'): Promise<void> {
    if (!this.isSignedIn) return
    const now = this.deps.now()
    if (reason === 'focus' && now - this.lastVerifyAttemptAt < VERIFY_INTERVAL_MS) return
    this.lastVerifyAttemptAt = now
    await this.oauth.refreshIdentity()
  }
}
