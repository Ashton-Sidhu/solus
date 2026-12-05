import { SvelteMap } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'

export function appKey(serverId: string, appId: string): string {
  return `${serverId}\n${appId}`
}

function sameQuery<Query>(a: Query, b: Query): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export class AppResource<Value, Query = null> {
  private readonly values = new SvelteMap<string, Value>()
  private readonly errors = new SvelteMap<string, string>()
  private readonly reads = new Map<string, number>()
  private readonly queries = new Map<string, Query>()
  private readonly watchers = new Map<string, number>()
  private readonly inFlight = new Set<string>()
  private readonly readAgain = new Set<string>()

  constructor(
    private readonly read: (api: HostApi, appId: string, query: Query) => Promise<Value>,
    private readonly defaultQuery: Query,
  ) {}

  get(serverId: string, appId: string): Value | undefined {
    return this.values.get(appKey(serverId, appId))
  }

  errorFor(serverId: string, appId: string): string | null {
    return this.errors.get(appKey(serverId, appId)) ?? null
  }

  queryFor(serverId: string, appId: string): Query {
    return this.queries.get(appKey(serverId, appId)) ?? this.defaultQuery
  }

  async load(serverId: string, appId: string, query?: Query): Promise<void> {
    const key = appKey(serverId, appId)
    const previous = this.queries.get(key)
    const next = query === undefined ? previous ?? this.defaultQuery : query
    if (previous !== undefined && !sameQuery(previous, next)) {
      this.values.delete(key)
      this.errors.delete(key)
    }
    this.queries.set(key, next)
    const read = (this.reads.get(key) ?? 0) + 1
    this.reads.set(key, read)
    this.inFlight.add(key)
    this.readAgain.delete(key)
    try {
      const value = await this.read(serverConnections.apiFor(serverId), appId, next)
      if (this.reads.get(key) !== read) return
      this.values.set(key, value)
      this.errors.delete(key)
    } catch (error) {
      if (this.reads.get(key) !== read) return
      this.errors.set(key, error instanceof Error && error.message ? error.message : 'The host did not answer.')
    } finally {
      if (this.reads.get(key) === read) {
        this.inFlight.delete(key)
        if (this.readAgain.delete(key)) void this.load(serverId, appId)
      }
    }
  }

  watch(serverId: string, appId: string, query?: Query): () => void {
    const key = appKey(serverId, appId)
    this.watchers.set(key, (this.watchers.get(key) ?? 0) + 1)
    void this.load(serverId, appId, query)
    let isReleased = false
    return () => {
      if (isReleased) return
      isReleased = true
      const count = (this.watchers.get(key) ?? 1) - 1
      if (count > 0) this.watchers.set(key, count)
      else this.watchers.delete(key)
    }
  }

  accept(serverId: string, appId: string, value: Value): void {
    const key = appKey(serverId, appId)
    this.reads.set(key, (this.reads.get(key) ?? 0) + 1)
    this.inFlight.delete(key)
    this.readAgain.delete(key)
    this.values.set(key, value)
    this.errors.delete(key)
  }

  reloadIfLoaded(serverId: string, appId: string): void {
    if (this.values.has(appKey(serverId, appId))) void this.load(serverId, appId)
  }

  reloadIfWatched(serverId: string, appId: string): void {
    const key = appKey(serverId, appId)
    if (!this.watchers.has(key)) return
    if (this.inFlight.has(key)) this.readAgain.add(key)
    else void this.load(serverId, appId)
  }

  drop(key: string): void {
    this.reads.set(key, (this.reads.get(key) ?? 0) + 1)
    this.inFlight.delete(key)
    this.readAgain.delete(key)
    this.queries.delete(key)
    this.values.delete(key)
    this.errors.delete(key)
  }
}
