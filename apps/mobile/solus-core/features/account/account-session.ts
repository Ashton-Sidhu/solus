import type { AccountState, SignInEnd } from '@solus/contracts/account-types'
import type { DiscoveredServer } from '@solus/contracts/types'
import { SOLUS_CLIENT_IDS, type AccountIdentity } from '@solus/contracts/auth/clients'
import { OAuthSession, type BrowserAuthorizer, type OAuthSessionDeps } from '@solus/client-core/oauth-session'
import { ACTIVE_ORGANIZATION_KEY, OrganizationSelection } from '@solus/client-core/organization-selection'
import { accountDocumentCall } from '@solus/client-core/account-documents'
import { agentProfileCloudRequests, type AgentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import { httpClient } from '@solus/client-core/http-request'
import { cloudApi, type ApiFailure, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import { serviceInstallationRequests, type ServiceInstallationRequests } from '@solus/client-core/service-installations'
import { settingsCloudRequests, type SettingsCloudRequests } from '@solus/client-core/settings-requests'
import type { SyncAccount } from '@solus/client-core/document-sync'
import { AccountUser } from '@solus/client-core/account-user'
import { managedHostNeedsStart, type KnownHost } from '@solus/client-core/known-host'
import type { HostDirectoryReader } from '@solus/client-core/host-catalog'
import { hostListSourceFor } from '@solus/client-core/host-list-source'
import { organizationIdFor, uplinkRequests, type UplinkRequests } from '@solus/client-core/uplink-session'
import type { AccountOrganization, AccountResponse, DirectoryWorkspace, UplinkDirectory } from '@solus/contracts/uplink'
import { cloudUnreachableText, parseCloudAddress, type CloudAddressChange, type CloudAddressState } from '@solus/contracts/cloud-address'
import { Listeners } from '../../lib/listeners'
import type { KeyValueStore, SecretStore } from '../../platform/ports'
import type { HostRegistry } from '../hosts/host-registry'
import { KeychainTokenStore } from './keychain-token-store'


export type AccountView =
  | { kind: 'loading' }
  | { kind: 'signed-out'; message?: string }
  | { kind: 'signing-in' }
  | { kind: 'signed-in'; identity: AccountIdentity; origin: string; isStale: boolean }

export type DirectoryView =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; organizations: AccountOrganization[]; workspaces: DirectoryWorkspace[] }
  | { kind: 'error'; message: string }

const SESSION_ENDED_MESSAGE = 'Your Solus session ended. Sign in again.'
export const CLOUD_ADDRESS_KEY = 'solus.mobile.cloudAddress'

export interface AccountSessionDeps {
  cloudOrigin: string
  registry: HostRegistry
  secrets: SecretStore
  storage: KeyValueStore
  fetch: typeof fetch
  now(): number
  authorizer?: BrowserAuthorizer
  crypto?: Pick<OAuthSessionDeps, 'randomBytes' | 'sha256'>
  scanLocalNetwork?: () => Promise<DiscoveredServer[]>
}

export class AccountSession implements HostDirectoryReader {
  view: AccountView = { kind: 'loading' }
  directory: DirectoryView = { kind: 'idle' }
  cloudAddress: CloudAddressState
  readonly changes = new Listeners()
  readonly organizations: OrganizationSelection
  readonly user = new AccountUser()
  private readonly cloud: SolusCloudApi
  private readonly uplink: UplinkRequests
  private readonly tokens: KeychainTokenStore
  private readonly oauth: OAuthSession
  private identity: AccountIdentity | null = null
  private generation = 0
  private loaded: Promise<void> | null = null
  private hostListAccount: string | null | undefined = undefined
  private directoryError: string | null = null
  hostListRead: Promise<void> = Promise.resolve()

  constructor(private readonly deps: AccountSessionDeps) {
    const chosen = parseCloudAddress(deps.storage.getItem(CLOUD_ADDRESS_KEY) ?? '')
    const cloudOrigin = chosen.ok ? chosen.origin : deps.cloudOrigin
    this.cloudAddress = this.addressOf(cloudOrigin)
    this.cloud = cloudApi({
      request: (path, init) => httpClient({
        baseUrl: this.cloudAddress.origin,
        token: (options) => this.oauth.accessToken({ kind: 'account' }, options),
        fetch: deps.fetch,
      }).request(path, init),
    })
    this.uplink = uplinkRequests(this.cloud, () => this.cloudAddress.origin)
    this.tokens = new KeychainTokenStore(deps.secrets)
    this.oauth = new OAuthSession({
      cloudOrigin,
      clientId: SOLUS_CLIENT_IDS.mobile,
      store: this.tokens,
      authorizer: deps.authorizer,
      fetch: deps.fetch,
      now: deps.now,
      ...deps.crypto,
    })
    this.oauth.onChange((state) => {
      if (this.view.kind !== 'loading') this.follow(state)
    })
    const device = {
      getItem: (key: string) => deps.storage.getItem(key),
      setItem: (key: string, value: string) => deps.storage.setItem(key, value),
      removeItem: (key: string) => deps.storage.removeItem(key),
    }
    this.organizations = new OrganizationSelection(() => ({ window: null, device }))
    this.organizations.subscribe(() => this.changes.notify())
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      await this.tokens.read()
      this.oauth.reload()
      this.follow(this.oauth.state())
    })()
    return this.loaded
  }

  get organizationId(): string | null {
    return this.organizations.organizationId
  }

  get isSignedIn(): boolean {
    return this.identity !== null
  }

  get syncAccount(): SyncAccount | null | undefined {
    return this.user.syncAccount
  }

  setCloudAddress(input: string | null): CloudAddressChange {
    let origin = this.deps.cloudOrigin
    if (input !== null) {
      const parsed = parseCloudAddress(input)
      if (!parsed.ok) return parsed
      origin = parsed.origin
    }
    if (!this.oauth.useCloudOrigin(origin)) return { ok: false, refusal: 'signed-in' }
    if (origin === this.deps.cloudOrigin) this.deps.storage.removeItem(CLOUD_ADDRESS_KEY)
    else this.deps.storage.setItem(CLOUD_ADDRESS_KEY, origin)
    this.cloudAddress = this.addressOf(origin)
    this.changes.notify()
    return { ok: true, address: this.cloudAddress }
  }

  private addressOf(origin: string): CloudAddressState {
    return { origin, source: origin === this.deps.cloudOrigin ? 'default' : 'setting' }
  }

  written(): Promise<void> {
    return this.tokens.written()
  }

  settingsRequests(): SettingsCloudRequests {
    return settingsCloudRequests(this.cloud, () => this.oauth.takeStartupSettings())
  }

  agentProfileRequests(): AgentProfileCloudRequests {
    return agentProfileCloudRequests(this.cloud)
  }

  serviceInstallationRequests(): ServiceInstallationRequests {
    return serviceInstallationRequests(this.cloud)
  }

  async startSignIn(): Promise<void> {
    const end = await this.oauth.signIn()
    if (end === 'approved') {
      await this.refreshDirectory()
      return
    }
    const state = this.oauth.state()
    if (state.kind === 'invalid' && state.reason === 'unreachable') return
    if (this.view.kind === 'signed-out' && end !== 'cancelled') this.setView({ kind: 'signed-out', message: signInEndMessage(end) })
  }

  cancelSignIn(): void {
    this.oauth.cancelSignIn()
  }

  refreshIdentity(): Promise<void> {
    return this.oauth.refreshIdentity()
  }

  async refreshDirectory(): Promise<void> {
    if (!this.identity) return
    const generation = this.generation
    const previous = this.directory
    this.setDirectory({ kind: 'loading' })
    const [account] = await Promise.all([this.readAccount(), this.deps.registry.refreshDirectory()])
    if (generation !== this.generation) return
    if (this.directoryError) {
      this.setDirectory({ kind: 'error', message: this.directoryError })
      return
    }
    if (this.deps.scanLocalNetwork && this.deps.registry.hosts().some((host) => host.uplink && host.routes.length === 0)) {
      void this.deps.scanLocalNetwork().then((found) => this.deps.registry.applyNearby(found)).catch(() => {})
    }
    const workspaces = [...this.deps.registry.workspaces()]
    this.organizations.reconcile(workspaces)
    const organizations = account?.organizations ?? (previous.kind === 'loaded' ? previous.organizations : [])
    this.setDirectory({ kind: 'loaded', organizations, workspaces })
  }

  async listDirectory(): Promise<UplinkDirectory | null> {
    for (;;) {
      const generation = this.generation
      this.directoryError = null
      if (!this.identity) return null
      await this.oauth.accessToken({ kind: 'account' })
      const startup = this.oauth.takeStartupDirectory()
      const result = startup ? { kind: 'ok' as const, value: startup } : await this.cloud.getHostDirectory()
      if (generation !== this.generation) continue
      if (result.kind === 'ok') return { directoryUrl: this.cloudAddress.origin, ...result.value }
      this.directoryError = directoryErrorText(result)
      return null
    }
  }

  private async readAccount(): Promise<AccountResponse | null> {
    await this.oauth.accessToken({ kind: 'account' })
    return this.oauth.takeStartupAccount() ?? this.uplink.readAccount()
  }

  selectOrganization(organizationId: string): void {
    this.organizations.set(organizationId)
  }

  hostAccessToken(host: KnownHost, options?: { refused?: string }): Promise<string | null> {
    if (!this.identity || !host.uplink) return Promise.resolve(null)
    return this.oauth.accessToken({ kind: 'host', hostId: host.uplink.hostId }, options)
  }

  solusApiAccessToken(options?: { refused?: string }): Promise<string | null> {
    if (!this.identity) return Promise.resolve(null)
    return this.oauth.accessToken({ kind: 'api' }, options)
  }

  solusApiRoutes(organizationId: string): DirectoryWorkspace['routes'] {
    return this.deps.registry.workspaces().find((workspace) => workspace.organizationId === organizationId)?.routes ?? []
  }

  savesSessionsToCloud(organizationId: string): boolean {
    return this.deps.registry.workspaces().find((workspace) => workspace.organizationId === organizationId)?.sessionCloudSync !== false
  }

  isSignedOut(): boolean {
    return !this.identity
  }

  dialOrganizationId(host: KnownHost): string | null {
    return organizationIdFor(null, host.uplink, this.organizationId)
  }

  async startManagedHost(host: KnownHost): Promise<boolean> {
    if (!this.identity || !host.uplink || !managedHostNeedsStart(host.uplink.managedState)) return false
    if (!await this.uplink.startManagedHost(host.uplink.hostId)) return false
    await this.refreshDirectory()
    return true
  }

  async removeHost(host: KnownHost): Promise<boolean> {
    if (!this.identity || !host.uplink) return false
    if (!await this.uplink.removeHost(host.uplink.hostId)) return false
    await this.refreshDirectory()
    return true
  }

  async keepHost(host: KnownHost): Promise<boolean> {
    if (!this.identity || !host.uplink?.serviceMachine?.canKeep) return false
    if (!await this.uplink.keepHost(host.uplink.hostId)) return false
    await this.refreshDirectory()
    return true
  }

  async renameHost(hostId: string, label: string): Promise<boolean> {
    return this.identity !== null && this.uplink.renameHost(hostId, label)
  }

  async signOut(): Promise<void> {
    await this.oauth.signOut()
  }

  private follow(state: AccountState): void {
    this.user.follow(state)
    this.followState(state)
    this.followHostList()
  }

  private followState(state: AccountState): void {
    switch (state.kind) {
      case 'signed-in':
        if (this.identity?.sub !== state.identity.sub) {
          if (this.identity) this.endAccount()
          this.generation += 1
          const organizationId = this.deps.storage.getItem(ACTIVE_ORGANIZATION_KEY)
          if (organizationId) this.organizations.set(organizationId)
        }
        this.identity = state.identity
        this.setView({ kind: 'signed-in', identity: state.identity, origin: state.consoleUrl, isStale: state.isStale })
        return
      case 'signing-in':
        this.setView({ kind: 'signing-in' })
        return
      case 'invalid':
        if (this.identity) {
          this.endAccount()
          this.setView({ kind: 'signed-out', message: SESSION_ENDED_MESSAGE })
          return
        }
        this.setView({ kind: 'signed-out', message: state.reason === 'unreachable' ? cloudUnreachableText(this.oauth.cloudOrigin) : SESSION_ENDED_MESSAGE })
        return
      case 'signed-out':
      case 'unavailable':
        if (this.identity) this.endAccount()
        this.setView({ kind: 'signed-out' })
    }
  }

  private followHostList(): void {
    const account = this.identity?.sub ?? null
    if (account === this.hostListAccount) return
    this.hostListAccount = account
    const accountDocuments = this.identity
      ? accountDocumentCall(this.cloud)
      : null
    this.hostListRead = this.deps.registry.useListSource(hostListSourceFor({ accountDocuments, deviceHost: null, deviceStorage: this.deps.storage }))
    if (!account) void this.deps.registry.refreshDirectory().then(() => this.deps.registry.refreshDirectory())
  }

  private endAccount(): void {
    this.generation += 1
    this.identity = null
    this.organizations.reconcile([])
    this.deps.storage.removeItem(ACTIVE_ORGANIZATION_KEY)
    this.setDirectory({ kind: 'idle' })
  }

  private setView(view: AccountView): void {
    this.view = view
    this.changes.notify()
  }

  private setDirectory(directory: DirectoryView): void {
    this.directory = directory
    this.changes.notify()
  }
}

function signInEndMessage(end: Exclude<SignInEnd, 'approved' | 'cancelled'>): string {
  if (end === 'denied') return 'The sign-in was denied in the browser.'
  return 'Sign-in did not finish. Check your connection and try again.'
}

function directoryErrorText(failure: ApiFailure): string {
  switch (failure.kind) {
    case 'signed-out': return 'Solus Cloud did not answer. Check your connection and try again.'
    case 'unreachable': return 'The account website did not answer.'
    case 'invalid-response': return 'The host directory response was not understood.'
    case 'problem': return failure.status === 401 ? 'The Solus account refused the access token.' : `The account website answered ${failure.status}.`
  }
}
