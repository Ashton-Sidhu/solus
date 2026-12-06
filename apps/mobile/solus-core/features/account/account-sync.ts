import { AgentProfileSync, type AgentProfileSyncPorts, type AgentProfileSyncStatus } from '@solus/client-core/agent-profile-sync'
import {
  syncAccountKey,
  type DocumentSyncClock,
  type DocumentSyncEnvironment,
  type DocumentSyncState,
  type DocumentSyncStorage,
  type SyncAccount,
} from '@solus/client-core/document-sync'
import type { HostApi } from '@solus/client-core/host-api'
import { SettingsSync, type SettingsSyncPorts, type SettingsSyncStatus } from '@solus/client-core/settings-sync'
import type { AgentProfileStatus } from '@solus/contracts/agent-profile'
import { Listeners } from '../../lib/listeners'
import type { AgentProfileLocalStore } from '../settings/agent-profile-local'
import type { PersonalSettingsStore } from '../settings/personal-settings'


export const timerClock: DocumentSyncClock = {
  now: () => Date.now(),
  setTimer: (callback, ms) => {
    const timer = setTimeout(callback, ms)
    return () => clearTimeout(timer)
  },
}

export const alwaysOnlineEnvironment: DocumentSyncEnvironment = {
  isOnline: () => true,
  isForeground: () => true,
  subscribe: () => () => {},
}

export interface ReachableHost {
  hostId: string
  api: HostApi
}

export interface AgentProfileHostState {
  status: AgentProfileStatus | null
  error: string | null
  busy: boolean
}

const IDLE_HOST: AgentProfileHostState = { status: null, error: null, busy: false }

export interface AccountSyncPorts {
  settingsRequests: SettingsSyncPorts['requests']
  profileRequests: AgentProfileSyncPorts['requests']
  storage: DocumentSyncStorage
  environment: DocumentSyncEnvironment
  clock: DocumentSyncClock
}

const STATE_ORDER: DocumentSyncState[] = ['signed-out', 'paused', 'error', 'conflict', 'offline', 'pending', 'loading', 'synced']

export function worseSyncState(left: DocumentSyncState, right: DocumentSyncState): DocumentSyncState {
  return STATE_ORDER.indexOf(left) <= STATE_ORDER.indexOf(right) ? left : right
}

export interface AccountSyncStatus {
  state: DocumentSyncState
  lastSyncedAt: number | null
  pendingCount: number
  conflictCount: number
  error: { code: string; message: string | null } | null
}

export class AccountSync {
  readonly changes = new Listeners()
  readonly settingsEngine: SettingsSync
  readonly profileEngine: AgentProfileSync
  settings: SettingsSyncStatus
  profile: AgentProfileSyncStatus
  private hosts = new Map<string, AgentProfileHostState>()
  private accountKey: string | null = null
  private readonly unsubscribes: Array<() => void> = []
  readonly settingsCopyChanges = new Listeners()

  constructor(
    private readonly personal: PersonalSettingsStore,
    private readonly local: AgentProfileLocalStore,
    ports: AccountSyncPorts,
    private readonly reachableHosts: () => ReachableHost[],
  ) {
    const shared = { storage: ports.storage, environment: ports.environment, clock: ports.clock }
    this.settingsEngine = new SettingsSync({ ...shared, requests: ports.settingsRequests, localCopy: () => personal.document() })
    this.profileEngine = new AgentProfileSync({ ...shared, requests: ports.profileRequests, localCopy: () => local.document() })
    this.settings = this.settingsEngine.current
    this.profile = this.profileEngine.current
    this.unsubscribes.push(
      this.settingsEngine.subscribe((status) => {
        const previous = this.settings
        this.settings = status
        this.changes.notify()
        const started = status.generation !== null && status.generation !== previous.generation
        const confirmed = status.state === 'synced' && previous.pendingKeys.length > 0 && status.pendingKeys.length === 0
        if (started || confirmed) this.settingsCopyChanges.notify()
      }),
      this.profileEngine.subscribe((status) => {
        const previous = this.profile
        this.profile = status
        this.changes.notify()
        const started = status.generation !== null && status.generation !== previous.generation
        const confirmed = status.state === 'synced' && previous.pendingKeys.length > 0 && status.pendingKeys.length === 0
        if (started || confirmed) this.pullEverywhere()
      }),
      this.settingsEngine.onRemoteChange((change) => {
        personal.applyRemote(change)
        this.settingsCopyChanges.notify()
      }),
      this.profileEngine.onRemoteChange((change) => local.applyRemote(change)),
      personal.onLocalChange((change) => { this.settingsEngine.recordLocalChange(change) }),
      local.onLocalChange((change) => { this.profileEngine.recordLocalChange(change) }),
    )
  }

  current = (): AccountSyncStatus => {
    const { settings, profile } = this
    const lastSyncedAt = settings.lastSyncedAt === null || profile.lastSyncedAt === null
      ? settings.lastSyncedAt ?? profile.lastSyncedAt
      : Math.min(settings.lastSyncedAt, profile.lastSyncedAt)
    const next: AccountSyncStatus = {
      state: worseSyncState(settings.state, profile.state),
      lastSyncedAt,
      pendingCount: settings.pendingKeys.length + profile.pendingKeys.length,
      conflictCount: settings.conflicts.length + profile.conflicts.length,
      error: settings.error ?? profile.error,
    }
    const last = this.status
    if (last && last.state === next.state && last.lastSyncedAt === next.lastSyncedAt && last.pendingCount === next.pendingCount
      && last.conflictCount === next.conflictCount && last.error === next.error) return last
    this.status = next
    return next
  }
  private status: AccountSyncStatus | null = null

  currentSettings = (): SettingsSyncStatus => this.settings

  currentProfile = (): AgentProfileSyncStatus => this.profile

  hostStates = (): ReadonlyMap<string, AgentProfileHostState> => this.hosts

  hostState(hostId: string): AgentProfileHostState {
    return this.hosts.get(hostId) ?? IDLE_HOST
  }

  followAccount(account: SyncAccount | null, isPaused = false): void {
    const accountKey = account ? syncAccountKey(account) : null
    this.personal.setAccount(account)
    this.local.setAccount(account)
    if (accountKey === null && this.accountKey !== null) {
      this.settingsEngine.signOut()
      this.profileEngine.signOut()
    } else if (!isPaused || accountKey !== this.accountKey) {
      this.settingsEngine.setAccount(account)
      this.profileEngine.setAccount(account)
    }
    if (isPaused) {
      this.settingsEngine.pause()
      this.profileEngine.pause()
    }
    const changed = accountKey !== this.accountKey
    this.accountKey = accountKey
    if (changed) this.settingsCopyChanges.notify()
  }

  clearSettings(options: { discardUnsent?: boolean } = {}): ReturnType<SettingsSync['clearCloud']> {
    return this.settingsEngine.clearCloud(options)
  }

  clearProfile(options: { discardUnsent?: boolean } = {}): ReturnType<AgentProfileSync['clearCloud']> {
    return this.profileEngine.clearCloud(options)
  }

  async syncNow(): Promise<void> {
    await Promise.all([this.settingsEngine.refresh(), this.profileEngine.refresh()])
  }


  async load(hostId: string): Promise<void> {
    await this.run(hostId, (api) => api.agentProfileStatus())
  }

  async pull(hostId: string): Promise<void> {
    await this.run(hostId, async (api) => {
      try {
        return await api.agentProfilePull()
      } catch (error) {
        const entries = this.local.document()
        if (Object.keys(entries).length === 0) throw error
        return api.agentProfileApply({ profile: entries, skipped: [] })
      }
    })
  }

  pullEverywhere(): void {
    for (const host of this.reachableHosts()) void this.pull(host.hostId)
  }

  async remove(hostId: string): Promise<void> {
    await this.run(hostId, (api) => api.agentProfileApply({ profile: {}, skipped: [] }))
  }

  forgetHost(hostId: string): void {
    if (!this.hosts.delete(hostId)) return
    this.hosts = new Map(this.hosts)
    this.changes.notify()
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe()
    this.settingsEngine.dispose()
    this.profileEngine.dispose()
  }

  private async run(hostId: string, task: (api: HostApi) => Promise<AgentProfileStatus>): Promise<void> {
    const host = this.reachableHosts().find((candidate) => candidate.hostId === hostId)
    const current = this.hostState(hostId)
    if (current.busy) return
    if (!host) {
      this.setHost(hostId, { ...current, error: 'This host is not connected.' })
      return
    }
    this.setHost(hostId, { ...current, busy: true, error: null })
    try {
      const status = await task(host.api)
      this.setHost(hostId, { status, error: null, busy: false })
    } catch (cause) {
      this.setHost(hostId, { ...this.hostState(hostId), busy: false, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }

  private setHost(hostId: string, state: AgentProfileHostState): void {
    this.hosts = new Map(this.hosts).set(hostId, state)
    this.changes.notify()
  }
}
