import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { HostPolicies } from '@solus/contracts/host-policies'
import type { HostLoad } from '@solus/contracts/host-resources'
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

/** One host fact: not read yet, read, or failed. A fact that has not loaded is
 *  never a guessed value (docs/plans/host-model.md §3.2). */
export type HostFact<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; message: string }

export interface DetectedTools {
  editors: DetectedEditor[]
  terminals: DetectedTerminal[]
}

export interface HostFactValues {
  /** What the host can do and has, for this caller. Loaded on every new server session. */
  capabilities: HostCapabilities
  /** Identity, roles, and access settings (`connectionsGetServerInfo`). */
  serverInfo: ConnectionsServerInfo
  /** The machine's startup facts (`start()`): version, agent account, paths, agents. */
  machine: StartInfo
  /** Subscription quota of the host's agent logins. */
  usage: AgentUsageLimits[]
  voiceModel: VoiceModelStatus
  /** Editors and terminals the host found, limited to the editors it advertises. */
  tools: DetectedTools
  /** The policies that govern work on this host, as a summary (plans/030 §7). */
  policy: HostPolicies
  /** Whether work on the machine stalls now. Reading it watches it: the host
   *  samples while this connection is open and pushes `host.loadChanged`. */
  load: HostLoad
}

export type HostFactKey = keyof HostFactValues

/** How a server session changed, as the connection's supervisor reports it.
 *  `fresh` is a new server session; `recovered` continues the old one; `lost`
 *  is a drop, a failed dial, or a block. */
export type HostSessionChange = 'fresh' | 'recovered' | 'lost'

/** Whether this client knows the host (docs/plans/workspace-and-machines.md §6).
 *  A `gone` host was deleted or was never listed here; every call to it fails. */
export type HostPresence = 'present' | 'gone'

export interface HostFactsSource {
  readonly api: HostApi
  readonly events: HostEventSubscriber
  /** Absent is `present`. */
  readonly presence?: HostPresence
}

const LOADING: HostFact<never> = { state: 'loading' }
/** Facts a dropped connection clears: an absent record hides actions; it never
 *  shows the last host's answer as current. The others keep their last value. */
const SESSION_FACTS: readonly HostFactKey[] = ['capabilities', 'serverInfo', 'load']

type AnyFact = HostFact<HostFactValues[HostFactKey]>

/** How often a held usage watch reads the quota from a host that has no `usageWatch`. */
const USAGE_FALLBACK_REFRESH_MS = 60_000

/**
 * Everything the client knows about one host, loaded once and shared by every
 * reader. Plain TypeScript so desktop, web, and mobile build it from their own
 * connection layer; each client adds only its own reactivity on `subscribe`.
 */
export class HostFacts {
  private readonly facts = new Map<HostFactKey, AnyFact>()
  /** Facts some reader asked for; only these reload after a reset. */
  private readonly requested = new Set<HostFactKey>(['capabilities'])
  private readonly inFlight = new Map<HostFactKey, Promise<void>>()
  private readonly readAt = new Map<HostFactKey, number>()
  private readonly listeners = new Set<(key: HostFactKey) => void>()
  private readonly stopEvents: Array<() => void>
  /** Bumps on every session change; a load from an older session never writes. */
  private generation = 0
  private disposed = false
  /** Readers that hold the usage watch (`watchUsage`). */
  private usageWatchers = 0
  /** Polls a host older than `usageWatch` while the watch is held; null otherwise. */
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
        if (this.requested.has('usage')) void this.refresh('usage', { force: true })
      }),
      source.events.subscribe('host.modelProfilesChanged', () => { if (this.requested.has('machine')) void this.refresh('machine'); }),
      source.events.subscribe('usage.limitsChanged', ({ snapshots }) => this.set('usage', snapshots)),
      source.events.subscribe('voice.modelStatusChanged', (status) => this.set('voiceModel', status)),
      source.events.subscribe('host.policyChanged', (policy) => this.set('policy', new HostPolicies(policy))),
      source.events.subscribe('host.loadChanged', (load) => this.set('load', load)),
      // The host made this member's Linux user: its server info no longer says `preparing` (docs/plans/member-isolation.md §8.1).
      source.events.subscribe('connection.memberWorkspaceReady', () => void this.refresh('serverInfo')),
    ]
  }

  get presence(): HostPresence {
    return this.source.presence ?? 'present'
  }

  get<K extends HostFactKey>(key: K): HostFact<HostFactValues[K]> {
    // SAFETY: `write` and `read` store each key's fact with that key's value type.
    return (this.facts.get(key) ?? LOADING) as HostFact<HostFactValues[K]>
  }

  /** The value when the fact is ready, else undefined. */
  value<K extends HostFactKey>(key: K): HostFactValues[K] | undefined {
    const fact = this.get(key)
    return fact.state === 'ready' ? fact.value : undefined
  }

  /** Start loading a fact that nobody has asked for yet. Idempotent. */
  ensure(key: HostFactKey): void {
    if (this.disposed) return
    this.requested.add(key)
    if (this.get(key).state === 'loading' && !this.inFlight.has(key)) void this.load(key)
  }

  /** Read the fact again. With `maxAgeMs`, a fact read more recently stays.
   *  With `force: true` on `usage`, bypasses the host's usage refresh cache. */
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

  /** The fact once it is ready. A failed fact is read once more before this
   *  rejects, so a caller that waits is never refused by an old failure.
   *  Capabilities never fail: an unreadable record is empty ("unsupported"). */
  async when<K extends HostFactKey>(key: K): Promise<HostFactValues[K]> {
    this.ensure(key)
    let retried = false
    for (;;) {
      if (this.disposed) throw new Error('Host facts were disposed')
      // A read in flight is newer than what is held (a fresh session reloads).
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

  /** Write an answer the host pushed or a mutation returned. */
  set<K extends HostFactKey>(key: K, value: HostFactValues[K]): void {
    if (this.disposed) return
    this.readAt.set(key, this.now())
    this.write(key, { state: 'ready', value })
  }

  /** The supervisor's report of a server-session edge. */
  sessionChanged(change: HostSessionChange): void {
    if (this.disposed) return
    if (change === 'recovered') {
      // The host ended the watch when the last socket closed: watch again.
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
    // A fresh session may be a restarted host: everything read before is suspect.
    this.readAt.clear()
    for (const key of this.requested) void this.load(key)
  }

  subscribe(listener: (key: HostFactKey) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * A reader shows this host's quota. The host keeps reading it while one
   * watch holds, and pushes each change as `usage.limitsChanged`; the client
   * sends no poll. Answers the release.
   */
  watchUsage(): () => void {
    if (this.disposed) return () => {}
    if (this.usageWatchers++ === 0) {
      // A plain read in flight registers no watch: this read does.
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

  /** The quota, under a watch while a reader holds one. A host older than
   *  `usageWatch` is asked again each minute, as the meter asked before. */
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
        if (this.disposed || generation !== this.generation) return
        // A failed read never holds the next one back.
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
          // An older host rejects the method; that is an empty record, never a feature error.
          return { state: 'ready', value: normalizeHostCapabilities(await api.serverGetCapabilities().catch(() => ({}))) }
        case 'serverInfo':
          return { state: 'ready', value: await api.connectionsGetServerInfo() }
        case 'machine':
          return { state: 'ready', value: await api.start() }
        case 'usage':
          return { state: 'ready', value: await this.readUsage(api, force) }
        case 'policy':
          return { state: 'ready', value: new HostPolicies(await api.hostPolicy()) }
        case 'load': {
          // The host ends the watch when the connection closes; a reconnect reads, and so watches, again.
          const capabilities = await this.when('capabilities')
          if (capabilities.hostLoad !== true) return { state: 'error', message: 'Machine load is not supported on this host.' }
          return { state: 'ready', value: await api.hostLoadWatch() }
        }
        case 'voiceModel': {
          const capabilities = await this.when('capabilities')
          // Only the desktop main process transcribes; a server without it never will.
          if (capabilities.voiceModel !== true) return { state: 'error', message: 'Voice model is not supported on this host.' }
          return { state: 'ready', value: await api.voiceModelStatus() }
        }
        case 'tools': {
          const capabilities = await this.when('capabilities')
          if (capabilities.editors === undefined) return { state: 'ready', value: { editors: [], terminals: [] } }
          const result = await api.detectEditors()
          return {
            state: 'ready',
            value: {
              editors: result.editors.filter((editor) => capabilities.editors?.includes(editor.id)),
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

  /** The one place a fact changes. An answer equal to the ready value held
   *  keeps that value and says nothing: its readers have nothing new. The
   *  read time still moves (the callers set it), and any change of state —
   *  loading, an error, a drop — still reaches every listener. */
  private write(key: HostFactKey, fact: AnyFact): void {
    const held = this.facts.get(key)
    if (fact.state === 'ready' && held?.state === 'ready' && keepEqual(fact.value, held.value) === held.value) return
    this.facts.set(key, fact)
    for (const listener of Array.from(this.listeners)) listener(key)
  }
}
