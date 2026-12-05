import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { untrack } from 'svelte'
import type { NotificationKind, NotificationView } from '@solus/contracts/notification-hub'
import { NotificationHubClient, type HubSourceState } from '@solus/client-core/notifications/hub-client'
import type { HubRow } from '@solus/client-core/notifications/merge'
import { serverNotificationLink } from '@solus/client-core/notifications/server-link'
import { notificationSources, type NotificationSourceList } from '@solus/client-core/notifications/sources'
import { accountStore } from '../account/account.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'

class NotificationHubStore {
  readonly rows = new SvelteMap<string, HubRow>()
  readonly sources = new SvelteMap<string, HubSourceState>()
  readonly pending = new SvelteSet<string>()
  view = $state<NotificationView>('all')
  kinds = $state<NotificationKind[]>([])
  sourceIds = $state<string[]>([])
  conflicts = $state<string[]>([])
  private client: NotificationHubClient | null = null
  private readonly unreadRoseListeners = new Set<(serverId: string) => void>()
  private stopTracking: (() => void) | null = null
  private historyReaders = 0

  private get identity(): string {
    const account = accountStore.state
    return account.kind === 'signed-in' ? `account:${account.identity.sub}` : 'device'
  }

  private get sourceList(): NotificationSourceList {
    return notificationSources(
      serversStore.servers.map((server) => ({
        serverId: server.id, label: server.label, installationId: server.installationId, isLocal: server.local, url: server.url,
      })),
      serversStore.workspaces,
    )
  }

  start(): () => void {
    if (this.stopTracking) return this.stopTracking
    accountStore.start()
    const onVisible = () => { if (document.visibilityState === 'visible') void this.client?.refresh() }
    document.addEventListener('visibilitychange', onVisible)
    const stopEffects = $effect.root(() => {
      $effect(() => {
        if (!accountStore.hasAnswered) return
        const identity = this.identity
        const list = this.sourceList
        this.conflicts = list.conflicts
        untrack(() => {
          if (this.client?.identity !== identity) {
            this.client?.signOut()
            this.client = new NotificationHubClient({
              identity,
              connect: (source) => serverNotificationLink(source),
              rows: this.rows,
              sources: this.sources,
              pending: this.pending,
              onUnreadRose: (source) => { for (const listener of this.unreadRoseListeners) listener(source.serverId) },
            })
            this.client.setFilter(this.filter)
            this.client.setHistoryVisible(this.historyReaders > 0)
          }
          this.client.setSources(list.sources)
        })
      })
    })
    this.stopTracking = () => {
      stopEffects()
      document.removeEventListener('visibilitychange', onVisible)
      this.client?.stop()
      this.client = null
      this.stopTracking = null
    }
    return this.stopTracking
  }

  private get filter() {
    return this.kinds.length ? { view: this.view, kinds: [...this.kinds] } : { view: this.view }
  }

  onUnreadRose(listener: (serverId: string) => void): () => void {
    this.unreadRoseListeners.add(listener)
    return () => { this.unreadRoseListeners.delete(listener) }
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

  setView(view: NotificationView): void {
    this.view = view
    this.client?.setFilter(this.filter)
  }

  setKinds(kinds: NotificationKind[]): void {
    this.kinds = kinds
    this.client?.setFilter(this.filter)
  }

  refresh(): Promise<void> {
    return this.client?.refresh() ?? Promise.resolve()
  }

  loadMore(): Promise<void> {
    return this.client?.loadMore() ?? Promise.resolve()
  }

  get entries(): HubRow[] {
    void this.rows.size
    void this.sources.size
    const sourceIds = this.sourceIds.length ? new Set(this.sourceIds) : undefined
    return this.client?.entries(sourceIds) ?? []
  }

  get unreadCount(): { unread: number; isCapped: boolean; isComplete: boolean } {
    void this.sources.size
    for (const state of this.sources.values()) void state.count
    return this.client?.unreadCount() ?? { unread: 0, isCapped: false, isComplete: true }
  }

  get hasMore(): boolean {
    for (const state of this.sources.values()) if (state.hasMore) return true
    return false
  }

  get isLoading(): boolean {
    for (const state of this.sources.values()) if (state.status === 'loading') return true
    return false
  }

  canChange(rowKey: string): boolean {
    void this.pending.size
    for (const state of this.sources.values()) void state.status
    return this.client?.canChange(rowKey) ?? false
  }

  setRead(rowKey: string, read: boolean): Promise<boolean> {
    return this.client?.setRead(rowKey, read) ?? Promise.resolve(false)
  }

  setArchived(rowKey: string, archived: boolean): Promise<boolean> {
    return this.client?.setArchived(rowKey, archived) ?? Promise.resolve(false)
  }

  setReadMany(rowKeys: readonly string[], read: boolean): Promise<number> {
    return this.client?.setReadMany(rowKeys, read) ?? Promise.resolve(rowKeys.length)
  }

  setArchivedMany(rowKeys: readonly string[], archived: boolean): Promise<number> {
    return this.client?.setArchivedMany(rowKeys, archived) ?? Promise.resolve(rowKeys.length)
  }
}

export const notificationHubStore = new NotificationHubStore()
