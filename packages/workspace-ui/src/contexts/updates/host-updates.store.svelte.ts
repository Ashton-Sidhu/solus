import { isServerUpdateActive, type ServerUpdateOperation } from '@solus/contracts/server-update'
import { createSubscriber, SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { serverUpdateProgress } from '@solus/client-core/server-update-steps'
import type { HostUpdateStatus } from '@solus/contracts/host-update-types'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { SetupAgent } from '@solus/contracts/types'
import { isProviderUpdateActive } from '@solus/contracts/host-update-types'

/** One release the client can install on one host: Solus itself, or a provider's CLI. */
export interface HostUpdateItem { serverId: string; target: 'solus' | SetupAgent; version: string; installation?: 'native' }
type ManualOutcome = 'up-to-date' | 'error'

type UpdateConnections = Pick<typeof serverConnections, 'resolveId' | 'readinessFor' | 'capabilitiesFor' | 'serverIds' | 'onConnectionCreated' | 'onReadinessChange'> & {
  apiFor(serverId: string): Pick<SolusAPI, 'hostUpdateStatus' | 'hostCheckForUpdates' | 'hostInstallUpdate' | 'hostCancelUpdate'>
  /** The dialed target's directory record; its `uplink.hasManagedCompute` says whether Solus cloud operates the host, and so updates it. */
  connectionFor(serverId: string): { target: { uplink?: { hasManagedCompute?: boolean } } } | undefined
}

const CLOUD_CHECK: HostUpdateStatus['check'] = { kind: 'idle', reason: 'Kept up to date by Solus cloud.' }
const UPDATE_POLL_MS = 5_000

/**
 * What a cloud host that Solus cloud operates reports once it runs a build that
 * knows it is one. An image built before `install: 'cloud'` still checks and still
 * announces a Codex or Solus release, and nothing on that host is the user's to
 * update; the client answers for it the way a current image does, so no surface
 * shows a notice. A cloud host that its operator runs reports its own updates.
 */
export function asCloudStatus(status: HostUpdateStatus): HostUpdateStatus {
  if (status.install === 'cloud') return status
  return {
    ...status, install: 'cloud', remediation: null, check: CLOUD_CHECK,
    providers: status.providers.map((provider) => ({ ...provider, check: { kind: 'idle', reason: null } })),
  }
}

export class HostUpdatesStore {
  constructor(private readonly connections: UpdateConnections = serverConnections) {}
  readonly statuses = new SvelteMap<string, HostUpdateStatus>()
  readonly operations = new SvelteMap<string, ServerUpdateOperation>()
  readonly updateRequests = new SvelteSet<string>()
  readonly errors = new SvelteMap<string, string>()
  private readonly epochs = new Map<string, number>()
  private readonly generations = new Map<string, number>()
  private readonly notices = new SvelteMap<string, string>()
  private readonly outcomes = new SvelteMap<string, ManualOutcome>()
  private readonly loading = new Map<string, Promise<void>>()
  private readonly polls = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly observeReadiness = createSubscriber((update) => this.connections.onReadinessChange(update))
  private started = false

  start(): void {
    if (this.started) return
    this.started = true
    subscribeAllHosts('host.updateStatusChanged', (serverId, status) => this.applyStatus(serverId, status))
    this.connections.onConnectionCreated((connection) => { if (connection.link.readiness === 'ready') void this.load(connection.serverId) })
    this.connections.onReadinessChange((serverId, status) => {
      if (status === 'ready') void this.load(serverId)
      else this.clear(serverId)
    })
    hostCatalog.onForgotten((server) => {
      const serverId = server.id
      this.clear(serverId)
      this.operations.delete(serverId)
      for (const key of this.notices.keys()) if (key.startsWith(`${serverId}:`)) this.notices.delete(key)
    })
    for (const serverId of this.connections.serverIds()) void this.load(serverId)
  }

  applyStatus(serverId: string, status: HostUpdateStatus): void {
    if (this.connections.readinessFor(serverId).readiness !== 'ready') return
    this.invalidate(serverId)
    this.saveStatus(serverId, status)
    this.errors.delete(serverId)
  }

  private saveStatus(serverId: string, status: HostUpdateStatus): void {
    if (this.connections.connectionFor(serverId)?.target.uplink?.hasManagedCompute) status = asCloudStatus(status)
    this.statuses.set(serverId, status)
    const operation = status.serverUpdate?.operation
    if (operation) this.operations.set(serverId, operation)
    else this.operations.delete(serverId)
    if (isServerUpdateActive(operation)) this.schedulePoll(serverId)
    else this.stopPoll(serverId)
  }

  private schedulePoll(serverId: string): void {
    if (!this.started || this.loading.has(serverId) || this.polls.has(serverId)
      || !isServerUpdateActive(this.operations.get(serverId))
      || this.connections.readinessFor(serverId).readiness !== 'ready') return
    this.polls.set(serverId, setTimeout(() => {
      this.polls.delete(serverId)
      void this.load(serverId)
    }, UPDATE_POLL_MS))
  }

  private stopPoll(serverId: string): void {
    const timer = this.polls.get(serverId)
    if (timer === undefined) return
    clearTimeout(timer)
    this.polls.delete(serverId)
  }

  /** Asks the host to start its Solus update; `hostUpdater` is the one caller. Answers why it did not start, or null. */
  install(serverId: string): Promise<string | null> { return this.update(serverId, 'hostInstallUpdate') }
  /** Answers why the update was not cancelled, or null. */
  cancelUpdate(serverId: string): Promise<string | null> { return this.update(serverId, 'hostCancelUpdate') }

  private async update(serverId: string, method: 'hostInstallUpdate' | 'hostCancelUpdate'): Promise<string | null> {
    serverId = this.connections.resolveId(serverId)
    if (this.updateRequests.has(serverId)) return 'An update request is already in progress.'
    if (this.connections.readinessFor(serverId).readiness !== 'ready') return 'The host is not connected.'
    if (!this.hostUpdateFor(serverId)?.serverUpdate?.supported) return 'Solus cannot be updated on this host from here.'
    this.updateRequests.add(serverId)
    this.errors.delete(serverId)
    const epoch = this.epochs.get(serverId) ?? 0
    const generation = this.generations.get(serverId)
    try {
      const status = await this.connections.apiFor(serverId)[method]()
      if ((this.epochs.get(serverId) ?? 0) === epoch && this.connections.readinessFor(serverId).readiness === 'ready'
        && this.generations.get(serverId) === generation) this.saveStatus(serverId, status)
      return null
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if ((this.epochs.get(serverId) ?? 0) === epoch) this.errors.set(serverId, message)
      return message
    } finally { this.updateRequests.delete(serverId) }
  }

  private invalidate(serverId: string): number {
    const generation = (this.generations.get(serverId) ?? 0) + 1
    this.generations.set(serverId, generation)
    return generation
  }

  private clear(serverId: string): void {
    this.stopPoll(serverId)
    this.invalidate(serverId)
    this.epochs.set(serverId, (this.epochs.get(serverId) ?? 0) + 1)
    this.statuses.delete(serverId)
    this.errors.delete(serverId)
    this.outcomes.delete(serverId)
    this.loading.delete(serverId)
  }

  async load(serverId: string): Promise<void> {
    if (this.loading.has(serverId)) return this.loading.get(serverId)
    if (this.connections.readinessFor(serverId).readiness !== 'ready') return
    const generation = this.invalidate(serverId)
    const promise = (async () => {
      try {
        // An active update already proves support. Its result must not depend on a separate read after restart.
        if (!isServerUpdateActive(this.operations.get(serverId)) && !(await this.connections.capabilitiesFor(serverId)).hostUpdates) return
        if (this.generations.get(serverId) !== generation) return
        const status = await this.connections.apiFor(serverId).hostUpdateStatus()
        if (this.generations.get(serverId) === generation && this.connections.readinessFor(serverId).readiness === 'ready') {
          this.saveStatus(serverId, status)
          this.errors.delete(serverId)
        }
      } catch (error) {
        if (this.generations.get(serverId) === generation) this.errors.set(serverId, error instanceof Error ? error.message : String(error))
      }
    })().finally(() => {
      if (this.loading.get(serverId) !== promise) return
      this.loading.delete(serverId)
      this.schedulePoll(serverId)
    })
    this.loading.set(serverId, promise)
    return promise
  }

  hostUpdateFor(serverId: string): HostUpdateStatus | undefined {
    return this.statuses.get(this.connections.resolveId(serverId))
  }

  progressFor(serverId: string) {
    serverId = this.connections.resolveId(serverId)
    const operation = this.operations.get(serverId)
    if (!isServerUpdateActive(operation)) return null
    this.observeReadiness()
    return serverUpdateProgress(
      operation,
      this.connections.readinessFor(serverId).readiness === 'ready',
      this.statuses.get(serverId)?.currentVersion,
    )
  }

  providerUpdatesFor(serverId: string) { return this.hostUpdateFor(serverId)?.providers ?? [] }

  pendingCountFor(serverId: string): number {
    const status = this.hostUpdateFor(serverId)
    return status ? Number(status.check.kind === 'available') + status.providers.filter((p) => p.check.kind === 'available').length : 0
  }

  /**
   * Every release this client can install on the host now, Solus first. A Solus
   * release the host cannot install from here is a fact for the host page, not
   * an item: nothing would happen when the user pressed Update.
   */
  installableUpdatesFor(serverId: string): HostUpdateItem[] {
    serverId = this.connections.resolveId(serverId)
    const status = this.statuses.get(serverId)
    if (!status || isServerUpdateActive(this.operations.get(serverId))) return []
    const items: HostUpdateItem[] = []
    if (status.check.kind === 'available' && status.serverUpdate?.supported) items.push({ serverId, target: 'solus', version: status.check.latestVersion })
    for (const provider of status.providers) {
      if (provider.check.kind === 'available' && provider.installation?.canUpdate !== false && !isProviderUpdateActive(provider.update)) items.push({ serverId, target: provider.agent, version: provider.check.latestVersion })
    }
    return items
  }

  /** Every installable release on every connected host. */
  get installableUpdates(): HostUpdateItem[] { return [...this.statuses.keys()].flatMap((serverId) => this.installableUpdatesFor(serverId)) }

  isNoticeShown(item: HostUpdateItem): boolean { return this.notices.get(`${item.serverId}:${item.target}`) === item.version }
  markNoticeShown(item: HostUpdateItem): void { this.notices.set(`${item.serverId}:${item.target}`, item.version) }
  manualCheckOutcomeFor(serverId: string): ManualOutcome | null { return this.outcomes.get(serverId) ?? null }
  markManualCheckReported(serverId: string): void { this.outcomes.delete(serverId) }

  async check(serverId: string): Promise<void> {
    serverId = this.connections.resolveId(serverId)
    if (this.connections.readinessFor(serverId).readiness !== 'ready') return
    this.outcomes.delete(serverId)
    // A reconnect invalidates this request; intermediate status events do not.
    const epoch = this.epochs.get(serverId) ?? 0
    try {
      if (!(await this.connections.capabilitiesFor(serverId)).hostUpdates) return
      const generation = this.generations.get(serverId)
      const status = await this.connections.apiFor(serverId).hostCheckForUpdates()
      if ((this.epochs.get(serverId) ?? 0) !== epoch || this.connections.readinessFor(serverId).readiness !== 'ready') return
      if (this.generations.get(serverId) === generation) this.saveStatus(serverId, status)
      this.errors.delete(serverId)
      const current = this.statuses.get(serverId) ?? status
      const checks = [current.check, ...current.providers.map((p) => p.check)]
      if (checks.some((check) => check.kind === 'error')) this.outcomes.set(serverId, 'error')
      else if (checks.some((check) => check.kind === 'up-to-date') && checks.every((check) => check.kind === 'up-to-date' || check.kind === 'idle')) this.outcomes.set(serverId, 'up-to-date')
    } catch (error) {
      if ((this.epochs.get(serverId) ?? 0) !== epoch || this.connections.readinessFor(serverId).readiness !== 'ready') return
      this.errors.set(serverId, error instanceof Error ? error.message : String(error))
      this.outcomes.set(serverId, 'error')
    }
  }

  async checkAll(): Promise<void> { await Promise.all(this.connections.serverIds().map((id) => this.check(id))) }
}

export const hostUpdatesStore = new HostUpdatesStore()
