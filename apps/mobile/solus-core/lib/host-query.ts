import { isWaitingForHost } from '@solus/client-core/host-readiness'
import { keepEqual } from '@solus/client-core/keep-equal'
import type { HostConnection } from '../features/hosts/host-connections'
import { Listeners } from './listeners'
import { settle } from './settle'

export type LoadState<T> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly value: T | null }
  | { readonly kind: 'ready'; readonly value: T }
  | { readonly kind: 'failed'; readonly error: Error; readonly value: T | null }

export const IDLE = { kind: 'idle' } as const

const UNREACHABLE = new Error('This host cannot be reached now.')

export function isHostUnreachable(error: Error | null): boolean {
  return error === UNREACHABLE
}

export function shownValue<T>(state: LoadState<T>): T | null {
  return state.kind === 'idle' ? null : state.value
}

export interface ReadContext<T> {
  readonly previous: T | null
  show(partial: T): void
}

export type HostRead<I, T> = (connection: HostConnection, input: I, context: ReadContext<T>) => Promise<T>

export interface HostQueryCache<I> {
  store: { read<V>(hostId: string, key: string): Promise<V | null>; write<V>(hostId: string, key: string, value: V): Promise<void> }
  key: (input: I) => string
}

export interface HostQueryDeps<I, T> {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  read: HostRead<I, T>
  staleTimeMs?: number
  idleMs?: number
  retain?: (next: T, shown: T) => T
  cache?: HostQueryCache<I>
  follow?: (connection: HostConnection, changed: (matches?: (input: I) => boolean) => void) => () => void
  resumed?: Pick<Listeners, 'subscribe'>
}

interface Entry<I, T> {
  readonly hostId: string
  readonly input: I
  readonly scope: string
  state: LoadState<T>
  request: number
  pending: Promise<void> | null
  connection: HostConnection | null
  generation: number
  settledAt: number
}

interface Followed {
  readers: number
  connection: HostConnection | null
  stop: () => void
}

export class HostQuery<I, T> {
  readonly changes = new Listeners()
  private readonly entries = new Map<string, Entry<I, T>>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly followed = new Map<string, Followed>()
  private stopFollowing: (() => void) | null = null

  constructor(private readonly deps: HostQueryDeps<I, T>) {}

  key(hostId: string, input: I): string {
    return JSON.stringify([hostId, input])
  }

  stateOf = (key: string): LoadState<T> => {
    const entry = this.entries.get(key)
    return entry && entry.scope === this.deps.scope() ? entry.state : IDLE
  }

  readAt(key: string): number {
    const entry = this.entries.get(key)
    return entry && entry.scope === this.deps.scope() ? entry.settledAt : 0
  }

  subscribe(key: string, listener: () => void): () => void {
    const readers = this.listeners.get(key) ?? new Set<() => void>()
    this.listeners.set(key, readers)
    readers.add(listener)
    this.disarmIdle(key)
    if (!this.stopFollowing) {
      const stopConnections = this.deps.connectionChanges.subscribe(() => this.followConnections())
      const stopResumed = this.deps.resumed?.subscribe(() => this.loadListened())
      this.stopFollowing = () => {
        stopConnections()
        stopResumed?.()
      }
    }
    const hostId = this.entryFor(key).hostId
    this.followHost(hostId, 1)
    void this.load(key)
    return () => {
      if (!readers.delete(listener)) return
      this.followHost(hostId, -1)
      if (readers.size > 0 || this.listeners.get(key) !== readers) return
      this.listeners.delete(key)
      if (this.listeners.size === 0) {
        this.stopFollowing?.()
        this.stopFollowing = null
      }
      this.armIdle(key)
    }
  }

  load(key: string): Promise<void> {
    const entry = this.entryFor(key)
    if (!this.isOnConnection(entry)) return this.read(key, entry, this.deps.read)
    if (entry.pending) return entry.pending
    const staleTimeMs = this.deps.staleTimeMs ?? 30_000
    return Date.now() - entry.settledAt < staleTimeMs ? Promise.resolve() : this.read(key, entry, this.deps.read)
  }

  refresh(key: string): Promise<void> {
    return this.read(key, this.entryFor(key), this.deps.read)
  }

  readWith(key: string, read: HostRead<I, T>): Promise<void> {
    return this.read(key, this.entryFor(key), read)
  }

  async fetch(key: string, options: { refresh?: boolean } = {}): Promise<T> {
    await (options.refresh ? this.refresh(key) : this.load(key))
    for (let pending = this.entries.get(key)?.pending; pending; pending = this.entries.get(key)?.pending) await pending
    const state = this.stateOf(key)
    if (state.kind === 'ready') return state.value
    throw state.kind === 'failed' ? state.error : UNREACHABLE
  }

  patch(key: string, update: (value: T) => T): void {
    const entry = this.entries.get(key)
    if (!entry || entry.scope !== this.deps.scope()) return
    const state = entry.state
    if (state.kind === 'idle' || state.value === null) return
    const next = update(state.value)
    if (next !== state.value) this.set(key, entry, { ...state, value: next })
  }

  patchHost(hostId: string, update: (value: T, input: I) => T): void {
    for (const [key, entry] of Array.from(this.entries)) {
      if (entry.hostId === hostId) this.patch(key, (value) => update(value, entry.input))
    }
  }

  shownOf(hostId: string): { input: I; value: T }[] {
    const scope = this.deps.scope()
    const shown: { input: I; value: T }[] = []
    for (const entry of this.entries.values()) {
      const value = entry.hostId === hostId && entry.scope === scope ? shownValue(entry.state) : null
      if (value !== null) shown.push({ input: entry.input, value })
    }
    return shown
  }

  invalidate(hostId: string, matches?: (input: I) => boolean): void {
    const scope = this.deps.scope()
    for (const [key, entry] of Array.from(this.entries)) {
      if (entry.hostId !== hostId || entry.scope !== scope || (matches && !matches(entry.input))) continue
      entry.settledAt = 0
      if (this.listeners.has(key)) void this.read(key, entry, this.deps.read)
    }
  }

  release(key: string): void {
    this.disarmIdle(key)
    if (this.entries.delete(key) && this.listeners.has(key)) void this.load(key)
  }

  forgetHost(hostId: string): void {
    for (const [key, entry] of Array.from(this.entries)) {
      if (entry.hostId === hostId) this.release(key)
    }
  }

  forgetScope(): void {
    const scope = this.deps.scope()
    for (const [key, entry] of Array.from(this.entries)) {
      if (entry.scope !== scope) this.release(key)
    }
  }

  private entryFor(key: string): Entry<I, T> {
    const scope = this.deps.scope()
    const existing = this.entries.get(key)
    if (existing?.scope === scope) return existing
    const [hostId, input]: [string, I] = JSON.parse(key)
    const entry: Entry<I, T> = { hostId, input, scope, state: IDLE, request: 0, pending: null, connection: null, generation: 0, settledAt: 0 }
    this.entries.set(key, entry)
    return entry
  }

  private isOnConnection(entry: Entry<I, T>): boolean {
    const connection = this.deps.connectionFor(entry.hostId)
    return connection !== null && entry.connection === connection && entry.generation === connection.state.sessionGeneration
  }

  private followConnections(): void {
    for (const hostId of Array.from(this.followed.keys())) this.followHost(hostId, 0)
    for (const key of Array.from(this.listeners.keys())) {
      const entry = this.entryFor(key)
      if (!this.isOnConnection(entry)) void this.read(key, entry, this.deps.read)
    }
  }

  private followHost(hostId: string, readers: number): void {
    const follow = this.deps.follow
    if (!follow) return
    const held = this.followed.get(hostId) ?? { readers: 0, connection: null, stop: () => {} }
    held.readers += readers
    const connection = held.readers > 0 ? this.deps.connectionFor(hostId) : null
    if (held.connection !== connection) {
      held.stop()
      held.connection = connection
      held.stop = connection ? follow(connection, (matches) => this.invalidate(hostId, matches)) : () => {}
    }
    if (held.readers > 0) this.followed.set(hostId, held)
    else this.followed.delete(hostId)
  }

  private loadListened(): void {
    for (const key of Array.from(this.listeners.keys())) void this.load(key)
  }

  private read(key: string, entry: Entry<I, T>, run: HostRead<I, T>): Promise<void> {
    const connection = this.deps.connectionFor(entry.hostId)
    const request = ++entry.request
    const value = shownValue(entry.state)
    if (!this.listeners.has(key)) this.armIdle(key)
    if (value === null && connection?.state.readiness !== 'refused') this.showCached(key, entry, request)
    if (connection?.state.readiness !== 'ready') {
      entry.pending = null
      entry.connection = null
      if (connection && isWaitingForHost(connection.state.readiness)) {
        if (entry.state.kind !== 'loading') this.set(key, entry, { kind: 'loading', value })
      } else if (entry.state.kind !== 'failed' || entry.state.error !== UNREACHABLE) {
        this.set(key, entry, { kind: 'failed', error: UNREACHABLE, value })
      }
      return Promise.resolve()
    }
    entry.connection = connection
    entry.generation = connection.state.sessionGeneration
    if (entry.state.kind !== 'loading') this.set(key, entry, { kind: 'loading', value })
    const done = this.answer(key, entry, request, connection, run)
    entry.pending = done
    return done
  }

  private showCached(key: string, entry: Entry<I, T>, request: number): void {
    const cache = this.deps.cache
    if (!cache) return
    void cache.store.read<T>(entry.hostId, this.cacheKey(entry)).then((copy) => {
      if (copy === null || entry.request !== request || this.entries.get(key) !== entry) return
      if (entry.state.kind === 'idle' || entry.state.kind === 'ready' || entry.state.value !== null) return
      this.set(key, entry, { ...entry.state, value: copy })
    }, () => {})
  }

  private cacheKey(entry: Entry<I, T>): string {
    return JSON.stringify([entry.scope, this.deps.cache!.key(entry.input)])
  }

  private kept(entry: Entry<I, T>, next: T): T {
    const shown = shownValue(entry.state)
    return shown === null ? next : (this.deps.retain ?? keepEqual)(next, shown)
  }

  private async answer(key: string, entry: Entry<I, T>, request: number, connection: HostConnection, run: HostRead<I, T>): Promise<void> {
    const isCurrent = () => entry.request === request && this.entries.get(key) === entry && entry.scope === this.deps.scope() && this.isOnConnection(entry)
    let running = true
    const context: ReadContext<T> = {
      previous: shownValue(entry.state),
      show: (partial) => {
        if (!running || !isCurrent()) return
        const value = this.kept(entry, partial)
        if (entry.state.kind !== 'loading' || entry.state.value !== value) this.set(key, entry, { kind: 'loading', value })
      },
    }
    const result = await settle(() => run(connection, entry.input, context))
    running = false
    if (entry.request !== request) return
    entry.pending = null
    if (!isCurrent()) return
    const shown = shownValue(entry.state)
    if (!result.ok && connection.state.readiness !== 'ready') entry.connection = null
    entry.settledAt = Date.now()
    if (!result.ok) {
      this.set(key, entry, { kind: 'failed', error: result.error instanceof Error ? result.error : new Error(String(result.error)), value: shown })
      return
    }
    const value = this.kept(entry, result.value)
    this.set(key, entry, { kind: 'ready', value })
    if (this.deps.cache) void this.deps.cache.store.write(entry.hostId, this.cacheKey(entry), value)
  }

  private set(key: string, entry: Entry<I, T>, state: LoadState<T>): void {
    entry.state = state
    for (const listener of Array.from(this.listeners.get(key) ?? [])) listener()
    this.changes.notify()
  }

  private armIdle(key: string): void {
    this.disarmIdle(key)
    this.idleTimers.set(key, setTimeout(() => this.release(key), this.deps.idleMs ?? 300_000))
  }

  private disarmIdle(key: string): void {
    clearTimeout(this.idleTimers.get(key))
    this.idleTimers.delete(key)
  }
}
