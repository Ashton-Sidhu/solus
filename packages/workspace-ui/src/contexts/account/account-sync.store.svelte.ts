import { AgentProfileSync, type AgentProfileSyncPorts, type AgentProfileSyncStatus } from '@solus/client-core/agent-profile-sync'
import { agentProfileCloudRequests, type AgentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import { accountDocumentCall, type AccountDocumentCall } from '@solus/client-core/account-documents'
import { cloudAccount } from '@solus/client-core/cloud-account'
import { accountUser, type AccountUser } from '@solus/client-core/account-user'
import {
  syncAccountKey,
  type ClearOutcome,
  type DocumentSyncBroadcast,
  type DocumentSyncClock,
  type DocumentSyncEnvironment,
  type DocumentSyncState,
  type DocumentSyncStatus,
  type DocumentSyncStorage,
  type DocumentSyncUnavailable,
  type SyncAccount,
} from '@solus/client-core/document-sync'
import { localApi } from '@solus/client-core/local-api'
import { webCloudApi } from '@solus/client-core/sdk/cloud-api'
import { settingsCloudRequests, type SettingsCloudRequests } from '@solus/client-core/settings-requests'
import { SettingsSync, type SettingsSyncPorts, type SettingsSyncStatus } from '@solus/client-core/settings-sync'
import type { AgentProfileKey } from '@solus/contracts/agent-profile'
import type { PersonalSettingKey } from '@solus/contracts/settings'
import type { PersonalSettingsStore } from '../app/personal-settings.store.svelte'
import type { AgentProfileLocalStore } from '../seats/agent-profile-local.store.svelte'
import { agentProfileStore, type AgentProfileStore } from '../seats/agent-profile.store.svelte'
import { browserSyncBroadcast, browserSyncClock, browserSyncEnvironment } from './lib/browser-sync-ports'



export function accountSettingsRequests(): SettingsCloudRequests | null {
  if (localApi.accountSettingsGet !== undefined) return localApi
  const account = cloudAccount()
  return account ? settingsCloudRequests(webCloudApi(account.consoleUrl, account.session), () => account.takeShellSettings()) : null
}

export function accountDocuments(): AccountDocumentCall | null {
  if (localApi.accountDocument !== undefined) return (request) => localApi.accountDocument!(request)
  const account = cloudAccount()
  return account ? accountDocumentCall(webCloudApi(account.consoleUrl, account.session)) : null
}

export function accountAgentProfileRequests(): AgentProfileCloudRequests | null {
  if (localApi.accountAgentProfileGet !== undefined) return localApi
  const account = cloudAccount()
  return account ? agentProfileCloudRequests(webCloudApi(account.consoleUrl, account.session)) : null
}


export type SyncedDocumentName = 'settings' | 'profile'

export interface AccountSyncPorts {
  settingsRequests: SettingsSyncPorts['requests'] | null
  profileRequests: AgentProfileSyncPorts['requests'] | null
  storage: DocumentSyncStorage
  environment: DocumentSyncEnvironment
  clock: DocumentSyncClock
  broadcast: (channel: string) => DocumentSyncBroadcast | undefined
}

interface ClearableDocument<Key extends string> {
  clearCloud(options: { discardUnsent: boolean }): Promise<ClearOutcome<Key>>
}

export type AccountSyncNotice =
  | { document: SyncedDocumentName; kind: 'offline' }
  | { document: SyncedDocumentName; kind: 'error'; message: string }
  | { document: 'settings'; kind: 'has-unsent'; keys: PersonalSettingKey[] }
  | { document: 'profile'; kind: 'has-unsent'; keys: AgentProfileKey[] }
  | { document: SyncedDocumentName; kind: 'cleared' }

function signedOut<D, K extends string>(): DocumentSyncStatus<D, K> {
  return { state: 'signed-out', account: null, generation: null, lastSyncedAt: null, pendingKeys: [], conflicts: [], error: null }
}

const STATE_ORDER: DocumentSyncState[] = ['signed-out', 'paused', 'error', 'conflict', 'offline', 'pending', 'loading', 'synced']

export function worseSyncState(left: DocumentSyncState, right: DocumentSyncState): DocumentSyncState {
  return STATE_ORDER.indexOf(left) <= STATE_ORDER.indexOf(right) ? left : right
}

export function isSyncOn(state: DocumentSyncState): boolean {
  return state !== 'signed-out'
}


export class AccountSyncStore {
  settings = $state<SettingsSyncStatus>(signedOut())
  profile = $state<AgentProfileSyncStatus>(signedOut())
  busy = $state(false)
  notice = $state<AccountSyncNotice | null>(null)
  private settingsEngine: SettingsSync | null = null
  private profileEngine: AgentProfileSync | null = null
  private personal: PersonalSettingsStore | null = null
  private local: AgentProfileLocalStore | null = null
  private account: SyncAccount | null = null
  private readonly stops: Array<() => void> = []
  private readonly settingsCopyListeners = new Set<() => void>()

  constructor(private readonly hosts: AgentProfileStore = agentProfileStore) {}

  get isAvailable(): boolean {
    return this.settingsEngine !== null || this.profileEngine !== null
  }

  get state(): DocumentSyncState {
    if (!this.settingsEngine) return this.profile.state
    if (!this.profileEngine) return this.settings.state
    return worseSyncState(this.settings.state, this.profile.state)
  }

  get lastSyncedAt(): number | null {
    const { settings, profile } = this
    if (settings.lastSyncedAt === null || profile.lastSyncedAt === null) return settings.lastSyncedAt ?? profile.lastSyncedAt
    return Math.min(settings.lastSyncedAt, profile.lastSyncedAt)
  }

  get conflictCount(): number {
    return this.settings.conflicts.length + this.profile.conflicts.length
  }

  get pendingCount(): number {
    return this.settings.pendingKeys.length + this.profile.pendingKeys.length
  }

  get error(): { code: string; message: string | null } | null {
    return this.settings.error ?? this.profile.error
  }

  start(personal: PersonalSettingsStore, local: AgentProfileLocalStore, ports?: Partial<AccountSyncPorts>): () => void {
    if (this.settingsEngine || this.profileEngine) return () => this.stop()
    this.personal = personal
    this.local = local
    const shared = {
      storage: ports?.storage ?? localStorage,
      environment: ports?.environment ?? browserSyncEnvironment(),
      clock: ports?.clock ?? browserSyncClock,
    }
    const broadcast = ports?.broadcast ?? browserSyncBroadcast
    const settingsRequests = ports && 'settingsRequests' in ports ? ports.settingsRequests : accountSettingsRequests()
    const profileRequests = ports && 'profileRequests' in ports ? ports.profileRequests : accountAgentProfileRequests()
    if (settingsRequests) {
      const engine = new SettingsSync({ ...shared, requests: settingsRequests, broadcast: broadcast('solus.settings-sync'), localCopy: () => personal.storedDocument })
      this.settingsEngine = engine
      this.settings = engine.current
      this.stops.push(engine.subscribe((status) => this.noteSettingsStatus(status)))
      this.stops.push(engine.onRemoteChange((change) => {
        personal.applyRemote(change)
        this.settingsCopyChanged()
      }))
      this.stops.push(personal.onChange((change, origin) => {
        if (origin === 'local') engine.recordLocalChange(change)
      }))
    }
    if (profileRequests) {
      const engine = new AgentProfileSync({ ...shared, requests: profileRequests, broadcast: broadcast('solus.agent-profile-sync'), localCopy: () => local.storedEntries })
      this.profileEngine = engine
      this.noteProfileStatus(engine.current)
      this.stops.push(engine.subscribe((status) => this.noteProfileStatus(status)))
      this.stops.push(engine.onRemoteChange((change) => local.applyRemote(change)))
      this.stops.push(local.onLocalChange((change) => engine.recordLocalChange(change)))
    }
    return () => this.stop()
  }

  setAccount(account: SyncAccount | null, isPaused = false): void {
    const previous = this.account
    if (previous && account && syncAccountKey(previous) === syncAccountKey(account)) {
      if (isPaused) this.pause()
      else {
        this.settingsEngine?.setAccount(account)
        this.profileEngine?.setAccount(account)
      }
      return
    }
    this.account = account
    this.notice = null
    if (!account && previous) {
      this.settingsEngine?.signOut()
      this.profileEngine?.signOut()
      this.personal?.removeProfile(syncAccountKey(previous))
      this.local?.removeProfile(syncAccountKey(previous))
      this.settingsCopyChanged()
      return
    }
    const accountKey = account ? syncAccountKey(account) : null
    this.personal?.setAccount(accountKey)
    this.local?.setAccount(accountKey)
    this.settingsEngine?.setAccount(account)
    this.profileEngine?.setAccount(account)
    if (isPaused) this.pause()
    this.settingsCopyChanged()
  }

  onSettingsCopyChanged(listener: () => void): () => void {
    this.settingsCopyListeners.add(listener)
    return () => { this.settingsCopyListeners.delete(listener) }
  }

  followAccount(account: { start(): void }, user: AccountUser = accountUser): () => void {
    const follow = () => {
      const next = user.syncAccount
      if (next !== undefined) this.setAccount(next, user.isPaused)
    }
    const stop = user.subscribe(follow)
    account.start()
    follow()
    return stop
  }

  clearSettings(discardUnsent = false): Promise<void> {
    return this.clear('settings', this.settingsEngine, discardUnsent, (keys) => ({ document: 'settings', kind: 'has-unsent', keys }))
  }

  clearProfile(discardUnsent = false): Promise<void> {
    return this.clear('profile', this.profileEngine, discardUnsent, (keys) => ({ document: 'profile', kind: 'has-unsent', keys }))
  }

  resolveSettingConflict(key: PersonalSettingKey, choice: 'keep-mine' | 'take-theirs'): void {
    this.settingsEngine?.resolveConflict(key, choice)
  }

  resolveProfileConflict(key: AgentProfileKey, choice: 'keep-mine' | 'take-theirs'): void {
    this.profileEngine?.resolveConflict(key, choice)
  }

  refresh(): void {
    void this.settingsEngine?.refresh()
    void this.profileEngine?.refresh()
  }

  dismissNotice(): void {
    this.notice = null
  }

  private pause(): void {
    this.settingsEngine?.pause()
    this.profileEngine?.pause()
  }

  private async clear<Key extends string>(
    document: SyncedDocumentName,
    engine: ClearableDocument<Key> | null,
    discardUnsent: boolean,
    unsentNotice: (keys: Key[]) => AccountSyncNotice,
  ): Promise<void> {
    if (!engine || this.busy) return
    this.busy = true
    try {
      const outcome = await engine.clearCloud({ discardUnsent })
      if (outcome.kind === 'cleared') this.notice = { document, kind: 'cleared' }
      else if (outcome.kind === 'has-unsent') this.notice = unsentNotice(outcome.keys)
      else if (outcome.kind !== 'cancelled') this.noteUnavailable(document, outcome)
    } finally {
      this.busy = false
    }
  }

  private noteSettingsStatus(status: SettingsSyncStatus): void {
    const previous = this.settings
    this.settings = status
    const started = status.generation !== null && status.generation !== previous.generation
    const confirmed = previous.state === 'pending' && status.state === 'synced'
    if (started || confirmed) this.settingsCopyChanged()
  }

  private settingsCopyChanged(): void {
    for (const listener of this.settingsCopyListeners) listener()
  }

  private noteProfileStatus(status: AgentProfileSyncStatus): void {
    const previous = this.profile
    this.profile = status
    this.hosts.setSync(isSyncOn(status.state))
    const started = status.generation !== null && status.generation !== previous.generation
    const confirmed = previous.state === 'pending' && status.state === 'synced'
    if (started || confirmed) this.hosts.pullEverywhere()
  }

  private noteUnavailable(document: SyncedDocumentName, outcome: DocumentSyncUnavailable): void {
    if (outcome.kind === 'offline') this.notice = { document, kind: 'offline' }
    else if (outcome.kind === 'signed-out') this.notice = { document, kind: 'error', message: 'Sign in to Solus again to sync.' }
    else this.notice = { document, kind: 'error', message: outcome.message ?? `Solus could not reach your account (${outcome.code}).` }
  }

  private stop(): void {
    for (const stop of this.stops.splice(0)) stop()
    this.settingsEngine?.dispose()
    this.profileEngine?.dispose()
    this.settingsEngine = null
    this.profileEngine = null
  }
}

export const accountSyncStore = new AccountSyncStore()
