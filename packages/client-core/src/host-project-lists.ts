import type { HostEventName } from '@solus/contracts/host-events'
import type { IntegrationPlace } from '@solus/contracts/integration-types'
import { mcpPlaceKey } from './mcp-scope'
import type { HostApi } from './host-api'
import type { HostEventSubscriber } from './host-event-subscriber'

export interface KeptList<T> {
  status: 'loading' | 'loaded' | 'error'
  value: T
  error?: string
}

interface HostLists<T> {
  lists: Map<string, KeptList<T>>
  places: Map<string, IntegrationPlace | undefined>
  reads: Map<string, number>
  stopEvents: () => void
  stopReconnects: () => void
}

export interface HostListsSource {
  connection(serverId: string): { api: HostApi; events: HostEventSubscriber } | null
  watchReconnects(serverId: string, reconnected: () => void): () => void
  onForgotten(forgotten: (serverId: string) => void): () => void
}

export interface HostProjectListsOptions<T> {
  read(api: HostApi, place: IntegrationPlace | undefined): Promise<T>
  empty: T
  refreshOnOpen?: boolean
  rereadOn: readonly HostEventName[]
}

export interface HostProjectListsDeps<T> extends HostProjectListsOptions<T> {
  source: HostListsSource
  map<V>(): Map<string, V>
  onChange?(): void
}

export class HostProjectLists<T> {
  private readonly hosts: Map<string, HostLists<T>>
  private stopForgotten: (() => void) | null = null

  constructor(private readonly deps: HostProjectListsDeps<T>) {
    this.hosts = deps.map()
  }

  keptFor(serverId: string, place: IntegrationPlace | undefined): KeptList<T> | undefined {
    return this.hosts.get(serverId)?.lists.get(keyOf(place))
  }

  listFor(serverId: string, place: IntegrationPlace | undefined): T {
    return this.keptFor(serverId, place)?.value ?? this.deps.empty
  }

  ensure(serverId: string, place: IntegrationPlace | undefined): void {
    const status = this.keptFor(serverId, place)?.status
    if (status === 'loading' || (status === 'loaded' && !this.deps.refreshOnOpen)) return
    const key = keyOf(place)
    this.hostLists(serverId).places.set(key, place)
    void this.load(serverId, key)
  }

  reload(serverId: string): void {
    for (const key of Array.from(this.hosts.get(serverId)?.lists.keys() ?? [])) void this.load(serverId, key)
  }

  private async load(serverId: string, projectPath: string): Promise<void> {
    const host = this.hostLists(serverId)
    const read = (host.reads.get(projectPath) ?? 0) + 1
    host.reads.set(projectPath, read)
    const isCurrent = () => this.hosts.get(serverId) === host && host.reads.get(projectPath) === read
    if (this.deps.refreshOnOpen || host.lists.get(projectPath)?.status !== 'loaded') {
      host.lists.set(projectPath, { status: 'loading', value: this.deps.empty })
      this.deps.onChange?.()
    }
    const connection = this.deps.source.connection(serverId)
    if (!connection) return
    try {
      const value = await this.deps.read(connection.api, host.places.get(projectPath))
      if (!isCurrent()) return
      host.lists.set(projectPath, { status: 'loaded', value })
      this.deps.onChange?.()
    } catch (cause) {
      if (!isCurrent() || host.lists.get(projectPath)?.status === 'loaded') return
      host.lists.set(projectPath, { status: 'error', value: this.deps.empty, error: cause instanceof Error ? cause.message : String(cause) })
      this.deps.onChange?.()
    }
  }

  private hostLists(serverId: string): HostLists<T> {
    const known = this.hosts.get(serverId)
    if (known) return known
    this.stopForgotten ??= this.deps.source.onForgotten((forgotten) => this.forget(forgotten))
    const host: HostLists<T> = { lists: this.deps.map(), places: new Map(), reads: new Map(), stopEvents: () => {}, stopReconnects: () => {} }
    const followEvents = () => {
      host.stopEvents()
      const events = this.deps.source.connection(serverId)?.events
      const stops = events ? this.deps.rereadOn.map((topic) => events.subscribe(topic, () => this.reload(serverId))) : []
      host.stopEvents = () => { for (const stop of stops) stop() }
    }
    followEvents()
    host.stopReconnects = this.deps.source.watchReconnects(serverId, () => {
      followEvents()
      this.reload(serverId)
    })
    this.hosts.set(serverId, host)
    return host
  }

  private forget(serverId: string): void {
    const host = this.hosts.get(serverId)
    if (!host) return
    host.stopEvents()
    host.stopReconnects()
    this.hosts.delete(serverId)
    this.deps.onChange?.()
  }
}

function keyOf(place: IntegrationPlace | undefined): string {
  return place ? mcpPlaceKey(place) : ''
}
