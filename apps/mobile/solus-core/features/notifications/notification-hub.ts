import type { NotificationView } from '@solus/contracts/notifications'
import { NotificationHubClient, type HubCount, type HubEvents, type HubPlace, type HubSourceState, type NotificationSource, type NotificationSourceLink } from '@solus/client-core/notifications/hub-client'
import type { HubRow } from '@solus/client-core/notifications/merge'
import { Listeners } from '../../lib/listeners'
import type { HostConnection, HostConnections } from '../hosts/host-connections'
import type { HostRegistry } from '../hosts/host-registry'

class ObservedMap<K, V> extends Map<K, V> {
  constructor(private readonly onChange: () => void) {
    super()
  }

  override set(key: K, value: V): this {
    super.set(key, value)
    this.onChange()
    return this
  }

  override delete(key: K): boolean {
    const deleted = super.delete(key)
    if (deleted) this.onChange()
    return deleted
  }

  override clear(): void {
    super.clear()
    this.onChange()
  }
}

class ObservedSet<V> extends Set<V> {
  constructor(private readonly onChange: () => void) {
    super()
  }

  override add(value: V): this {
    super.add(value)
    this.onChange()
    return this
  }

  override delete(value: V): boolean {
    const deleted = super.delete(value)
    if (deleted) this.onChange()
    return deleted
  }

  override clear(): void {
    super.clear()
    this.onChange()
  }
}

export interface NotificationHubSnapshot {
  place: HubPlace
  entries: Record<NotificationView, HubRow[]>
  sources: HubSourceState[]
  count: HubCount
  hasMore: boolean
}

export interface NativeNotificationHubDeps {
  registry: HostRegistry
  connections: HostConnections
  identity(): string
  onUnreadRose?(hostId: string): void
}

export class NativeNotificationHub {
  readonly changes = new Listeners()
  private readonly rows = new ObservedMap<string, HubRow>(() => this.changed())
  private readonly events = new ObservedMap<string, HubEvents>(() => this.changed())
  private readonly sources = new ObservedMap<string, HubSourceState>(() => this.changed())
  private readonly pending = new ObservedSet<string>(() => this.changed())
  private client: NotificationHubClient | null = null
  private place: HubPlace = 'inbox'
  private cached: NotificationHubSnapshot | null = null
  private historyReaders = 0

  constructor(private readonly deps: NativeNotificationHubDeps) {}

  start(identityChanges: Listeners): () => void {
    this.open()
    const stopHosts = this.deps.registry.changes.subscribe(() => this.client?.setSources(this.hostSources()))
    const stopConnections = this.deps.connections.changes.subscribe(() => {
      for (const state of this.sources.values()) {
        if (state.status === 'offline' && this.deps.connections.state(state.source.serverId)?.readiness === 'ready') void this.client?.refresh(state.source.sourceId)
      }
    })
    const stopIdentity = identityChanges.subscribe(() => {
      if (this.client?.identity !== this.deps.identity()) this.open()
    })
    return () => {
      stopHosts()
      stopConnections()
      stopIdentity()
      this.client?.stop()
      this.client = null
    }
  }

  refresh(): Promise<void> {
    return this.client?.refresh() ?? Promise.resolve()
  }

  loadMore(): Promise<void> {
    return this.client?.loadMore() ?? Promise.resolve()
  }

  showHistory(): () => void {
    this.historyReaders++
    this.client?.setHistoryVisible(true)
    let released = false
    return () => {
      if (released) return
      released = true
      if (--this.historyReaders === 0) this.client?.setHistoryVisible(false)
    }
  }

  setPlace(place: HubPlace): void {
    this.place = place
    this.client?.setFilter({ place })
    this.changed()
  }

  canChange(rowKey: string): boolean {
    return this.client?.canChange(rowKey) ?? false
  }

  setRead(rowKey: string, read: boolean): Promise<boolean> {
    return this.client?.setRead(rowKey, read) ?? Promise.resolve(false)
  }

  setDone(rowKey: string, done: boolean): Promise<boolean> {
    return this.client?.setDone(rowKey, done) ?? Promise.resolve(false)
  }

  setReadMany(rowKeys: readonly string[], read: boolean): Promise<number> {
    return this.client?.setReadMany(rowKeys, read) ?? Promise.resolve(rowKeys.length)
  }

  setDoneMany(rowKeys: readonly string[], done: boolean): Promise<number> {
    return this.client?.setDoneMany(rowKeys, done) ?? Promise.resolve(rowKeys.length)
  }

  snapshot = (): NotificationHubSnapshot => {
    this.cached ??= {
      place: this.place,
      entries: {
        needs_you: this.client?.entries('needs_you') ?? [],
        updates: this.client?.entries('updates') ?? [],
        done: this.client?.entries('done') ?? [],
      },
      sources: [...this.sources.values()],
      count: this.client?.count() ?? { needsYou: 0, unread: 0, isComplete: true },
      hasMore: [...this.sources.values()].some((state) => Object.values(state.pages).some((page) => page.hasMore)),
    }
    return this.cached
  }

  private changed(): void {
    this.cached = null
    this.changes.notify()
  }

  private open(): void {
    this.client?.signOut()
    this.client = new NotificationHubClient({
      identity: this.deps.identity(),
      connect: (source) => this.link(source.serverId),
      rows: this.rows,
      events: this.events,
      sources: this.sources,
      pending: this.pending,
      onUnreadRose: (source) => this.deps.onUnreadRose?.(source.serverId),
    })
    this.client.setFilter({ place: this.place })
    this.client.setHistoryVisible(this.historyReaders > 0)
    this.client.setSources(this.hostSources())
  }

  private hostSources(): NotificationSource[] {
    return this.deps.registry.hosts().map((host) => ({ sourceId: `host:${host.id}`, serverId: host.id, kind: 'host', label: this.deps.connections.nameOf(host.id) ?? host.id }))
  }

  private link(hostId: string): NotificationSourceLink {
    const changed: Parameters<NotificationSourceLink['onChanged']>[0][] = []
    const reconnected: ((initialConnection?: boolean) => void)[] = []
    let hasConnected = this.deps.connections.state(hostId)?.readiness === 'ready'
    let attachedTo: HostConnection | null = null
    let detach: (() => void)[] = []
    const attach = (): HostConnection | null => {
      const found = this.deps.connections.connection(hostId)
      if (found && found !== attachedTo) {
        for (const stop of detach) stop()
        detach = [
          ...changed.map((listener) => found.events.subscribe('notifications.changed', listener)),
          found.onAccepted(() => {
            const initialConnection = !hasConnected
            hasConnected = true
            for (const listener of reconnected) listener(initialConnection)
          }),
        ]
        attachedTo = found
      }
      return found
    }
    const connection = (): HostConnection => {
      const found = attach()
      if (!found) throw new Error('This host has no connection yet.')
      return found
    }
    const listen = <Listener>(list: Listener[], listener: Listener) => {
      list.push(listener)
      attachedTo = null
      attach()
      return () => { list.splice(list.indexOf(listener), 1) }
    }
    return {
      api: {
        notificationsCapability: () => connection().api.notificationsCapability(),
        notificationsList: (request) => connection().api.notificationsList(request),
        notificationsEvents: (request) => connection().api.notificationsEvents(request),
        notificationsCount: () => connection().api.notificationsCount(),
        notificationsSetRead: (request) => connection().api.notificationsSetRead(request),
        notificationsSetDone: (request) => connection().api.notificationsSetDone(request),
      },
      onChanged: (listener) => listen(changed, listener),
      onReconnected: (listener) => {
        reconnected.push(listener)
        attachedTo = null
        attach()
        return () => { reconnected.splice(reconnected.indexOf(listener), 1) }
      },
      release: () => { for (const stop of detach) stop() },
    }
  }
}
