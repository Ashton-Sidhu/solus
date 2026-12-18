import type { HostAccountState, HostAddressSharing } from '@solus/contracts/host-account'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { HostPolicies } from '@solus/contracts/host-policies'
import type { HostLoad } from '@solus/contracts/host-resources'
import type { HostOrganizationsStatus } from '@solus/contracts/organization-scope'
import type {
  AgentUsageLimits,
  DetectedEditor,
  DetectedTerminal,
  HostCapabilities,
  StartInfo,
  VoiceModelStatus,
} from '@solus/contracts/types'
import type { HostApi } from './host-api'
import type { HostEventSubscriber } from './host-event-subscriber'
import { normalizeHostCapabilities } from './host-capabilities'
import { keepEqual } from './keep-equal'

export type HostFact<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

export interface DetectedTools {
  editors: DetectedEditor[]
  terminals: DetectedTerminal[]
}

export interface HostFactValues {
  capabilities: HostCapabilities
  serverInfo: ConnectionsServerInfo
  machine: StartInfo
  usage: AgentUsageLimits[]
  voiceModel: VoiceModelStatus
  tools: DetectedTools
  policy: HostPolicies
  load: HostLoad
  account: HostAccountState
  addressSharing: HostAddressSharing
  organizations: HostOrganizationsStatus
}

export type HostFactKey = keyof HostFactValues

export type HostSessionChange = 'fresh' | 'recovered' | 'lost'

export type HostPresence = 'present' | 'gone'

export interface HostFactsSource {
  readonly api: HostApi
  readonly events: HostEventSubscriber
  readonly presence?: HostPresence
}

const LOADING: HostFact<never> = { state: 'loading' }
const SESSION_FACTS: readonly HostFactKey[] = ['capabilities', 'serverInfo', 'load']

type AnyFact = HostFact<HostFactValues[HostFactKey]>

const USAGE_FALLBACK_REFRESH_MS = 60_000

export class HostFacts {
  private readonly facts = new Map<HostFactKey, AnyFact>()
  private readonly requested = new Set<HostFactKey>(['capabilities'])
  private readonly inFlight = new Map<HostFactKey, Promise<void>>()
  private readonly readAt = new Map<HostFactKey, number>()
  private readonly listeners = new Set<(key: HostFactKey) => void>()
  private readonly stopEvents: Array<() => void>
  private generation = 0
  private disposed = false
  private usageWatchers = 0
  private usageFallbackTimer: ReturnType<typeof setInterval> | null = null

  constructor(
    readonly serverId: string,
    private readonly source: HostFactsSource,
    private readonly now: () => number = Date.now,
  ) {
    this.stopEvents = [
      source.events.subscribe('provider-instances.changed', () => {
        void this.refresh('machine')
        void this.refresh('capabilities')
        this.resetUsage()
      }),
      source.events.subscribe('host.environmentNameChanged', () => void this.refresh('capabilities', { force: true })),
      source.events.subscribe('host.projectsBaseDirectoryChanged', () => void this.refresh('capabilities', { force: true })),
      source.events.subscribe('host.modelProfilesChanged', () => { if (this.requested.has('machine')) void this.refresh('machine'); }),
      source.events.subscribe('host.seatChanged', () => {
        if (this.requested.has('machine')) void this.refresh('machine')
        this.resetUsage()
      }),
      source.events.subscribe('usage.limitsChanged', ({ snapshots }) => {
        this.inFlight.delete('usage')
        this.set('usage', snapshots)
      }),
      source.events.subscribe('voice.modelStatusChanged', (status) => this.set('voiceModel', status)),
      source.events.subscribe('host.policyChanged', (policy) => this.set('policy', new HostPolicies(policy))),
      source.events.subscribe('host.loadChanged', (load) => this.set('load', load)),
      source.events.subscribe('host.accountChanged', (account) => this.set('account', account)),
      source.events.subscribe('host.addressSharingChanged', (sharing) => this.set('addressSharing', sharing)),
      source.events.subscribe('host.organizationsChanged', (organizations) => this.set('organizations', organizations)),
      source.events.subscribe('connection.memberWorkspaceReady', () => void this.refresh('serverInfo')),
    ]
  }

  get presence(): HostPresence {
    return this.source.presence ?? 'present'
  }

  get<K extends HostFactKey>(key: K): HostFact<HostFactValues[K]> {
    return (this.facts.get(key) ?? LOADING) as HostFact<HostFactValues[K]>
  }

  value<K extends HostFactKey>(key: K): HostFactValues[K] | undefined {
    const fact = this.get(key)
    return fact.state === 'ready' ? fact.value : undefined
  }

  ensure(key: HostFactKey): void {
    if (this.disposed) return
    this.requested.add(key)
    if (this.get(key).state === 'loading' && !this.inFlight.has(key)) void this.load(key)
  }

  async refresh(key: HostFactKey, opts: { maxAgeMs?: number; force?: boolean } = {}): Promise<void> {
    if (this.disposed) return
    this.requested.add(key)
    const readAt = this.readAt.get(key)
    if (!opts.force && opts.maxAgeMs !== undefined && readAt !== undefined && this.now() - readAt < opts.maxAgeMs) return
    if (!opts.force) {
      const pending = this.inFlight.get(key)
      if (pending) return pending
    }
    return this.load(key, opts.force === true)
  }

  async when<K extends HostFactKey>(key: K): Promise<HostFactValues[K]> {
    this.ensure(key)
    let retried = false
    for (;;) {
      if (this.disposed) throw new Error('Host facts were disposed')
      const pending = this.inFlight.get(key)
      if (pending) {
        await pending
        continue
      }
      const fact = this.get(key)
      if (fact.state === 'ready') return fact.value
      if (fact.state === 'error') {
        if (retried) throw new Error(fact.message)
        retried = true
      }
      await this.load(key)
    }
  }

  set<K extends HostFactKey>(key: K, value: HostFactValues[K]): void {
    if (this.disposed) return
    this.readAt.set(key, this.now())
    this.write(key, { state: 'ready', value })
  }

  sessionChanged(change: HostSessionChange): void {
    if (this.disposed) return
    if (change === 'recovered') {
      if (this.usageWatchers > 0 && !this.inFlight.has('usage')) void this.load('usage')
      for (const key of this.requested) {
        if (this.get(key).state !== 'ready' && !this.inFlight.has(key)) void this.load(key)
      }
      return
    }
    this.generation += 1
    this.inFlight.clear()
    if (change === 'lost') {
      for (const key of SESSION_FACTS) {
        this.readAt.delete(key)
        this.write(key, LOADING)
      }
      return
    }
    this.readAt.clear()
    this.write('usage', LOADING)
    for (const key of this.requested) void this.load(key)
  }

  subscribe(listener: (key: HostFactKey) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private resetUsage(): void {
    if (!this.requested.has('usage')) return
    this.write('usage', LOADING)
    void this.refresh('usage', { force: true })
  }

  watchUsage(): () => void {
    if (this.disposed) return () => {}
    if (this.usageWatchers++ === 0) {
      this.requested.add('usage')
      void this.load('usage')
    }
    let released = false
    return () => {
      if (released) return
      released = true
      if (--this.usageWatchers > 0 || this.disposed) return
      this.stopUsageFallback()
      void this.source.api.usageUnwatch().catch(() => {})
    }
  }

  private stopUsageFallback(): void {
    if (this.usageFallbackTimer) clearInterval(this.usageFallbackTimer)
    this.usageFallbackTimer = null
  }

  private async readUsage(api: HostApi, force = false): Promise<AgentUsageLimits[]> {
    if (force) return api.usageLimits({ force: true })
    if (this.usageWatchers === 0) return api.usageLimits()
    try {
      const snapshots = await api.usageWatch()
      this.stopUsageFallback()
      return snapshots
    } catch {
      this.usageFallbackTimer ??= setInterval(() => {
        if (this.usageWatchers > 0) void this.refresh('usage')
        else this.stopUsageFallback()
      }, USAGE_FALLBACK_REFRESH_MS)
      return api.usageLimits()
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopUsageFallback()
    for (const stop of this.stopEvents) stop()
    this.listeners.clear()
    this.inFlight.clear()
  }

  private load(key: HostFactKey, force = false): Promise<void> {
    const generation = this.generation
    const promise = this.read(key, force)
      .then((fact) => {
        if (this.disposed || generation !== this.generation || this.inFlight.get(key) !== promise) return
        if (fact.state === 'ready') this.readAt.set(key, this.now())
        else this.readAt.delete(key)
        this.write(key, fact)
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) this.inFlight.delete(key)
      })
    this.inFlight.set(key, promise)
    return promise
  }

  private async read(key: HostFactKey, force = false): Promise<AnyFact> {
    const { api } = this.source
    try {
      switch (key) {
        case 'capabilities':
          return { state: 'ready', value: normalizeHostCapabilities(await api.serverGetCapabilities().catch(() => ({}))) }
        case 'serverInfo':
          return { state: 'ready', value: await api.connectionsGetServerInfo() }
        case 'machine':
          return { state: 'ready', value: await api.start() }
        case 'usage':
          return { state: 'ready', value: await this.readUsage(api, force) }
        case 'account':
          return { state: 'ready', value: await api.hostAccountGet() }
        case 'addressSharing':
          return { state: 'ready', value: await api.hostAddressSharingGet() }
        case 'policy':
          return { state: 'ready', value: new HostPolicies(await api.hostPolicy()) }
        case 'organizations':
          return { state: 'ready', value: await api.hostOrganizations() }
        case 'load': {
          const capabilities = await this.when('capabilities')
          if (capabilities.hostLoad !== true) return { state: 'error', message: 'Machine load is not supported on this host.' }
          return { state: 'ready', value: await api.hostLoadWatch() }
        }
        case 'voiceModel': {
          const capabilities = await this.when('capabilities')
          if (capabilities.voiceModel !== true) return { state: 'error', message: 'Voice model is not supported on this host.' }
          return { state: 'ready', value: await api.voiceModelStatus() }
        }
        case 'tools': {
          const result = await api.detectEditors()
          return {
            state: 'ready',
            value: {
              editors: result.editors,
              terminals: result.terminals,
            },
          }
        }
      }
    } catch (error) {
      if (key === 'tools') return { state: 'ready', value: { editors: [], terminals: [] } }
      return { state: 'error', message: error instanceof Error ? error.message : String(error) }
    }
  }

  private write(key: HostFactKey, fact: AnyFact): void {
    const held = this.facts.get(key)
    if (fact.state === 'ready' && held?.state === 'ready' && keepEqual(fact.value, held.value) === held.value) return
    this.facts.set(key, fact)
    for (const listener of Array.from(this.listeners)) listener(key)
  }
}
