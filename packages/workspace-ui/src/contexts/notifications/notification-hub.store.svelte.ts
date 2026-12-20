import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { untrack, type Component } from 'svelte'
import type { NotificationKind, NotificationSettings, NotificationView, SystemAlert, SystemAlertTarget } from '@solus/contracts/notifications'
import { NotificationAnnouncer } from '@solus/client-core/notifications/announcer'
import { NotificationHubClient, type HubCount, type HubEvents, type HubFilter, type HubPlace, type HubSourceState, type NewNotification } from '@solus/client-core/notifications/hub-client'
import type { HubRow } from '@solus/client-core/notifications/merge'
import { alertText, type AlertText } from '@solus/client-core/notifications/presentation'
import { serverConnections } from '@solus/client-core/server-connections'
import { serverNotificationLink } from '@solus/client-core/notifications/server-link'
import { notificationSources, type NotificationSourceList } from '@solus/client-core/notifications/sources'
import { accountStore } from '../account/account.store.svelte'
import { toasts } from '../../lib/toasts'
import { serversStore } from '../connections/servers.store.svelte'
import { claimAlert, isSolusInFront, playAlertSound, showUnreadBadge, showSystemAlert } from './device-alerts'

export interface NotificationAlertIcon {
  toast: Component
  systemAlert(): Promise<string>
}

export interface NotificationAlertHost {
  settings(): NotificationSettings
  isLookingAt(added: NewNotification): boolean
  isSnoozed(added: NewNotification): boolean
  icon(added: NewNotification): Promise<NotificationAlertIcon | null>
  open(added: NewNotification): void
}

class NotificationHubStore {
  readonly rows = new SvelteMap<string, HubRow>()
  readonly events = new SvelteMap<string, HubEvents>()
  readonly sources = new SvelteMap<string, HubSourceState>()
  readonly pending = new SvelteSet<string>()
  place = $state<HubPlace>('inbox')
  private timeline: Omit<HubFilter, "place" | "kinds"> = {}
  kinds = $state<NotificationKind[]>([])
  sourceIds = $state<string[]>([])
  spoken = $state.raw({ text: '', count: 0 })
  private clickedAlert = $state.raw<SystemAlertTarget | null>(null)
  private client: NotificationHubClient | null = null
  private readonly unreadRoseListeners = new Set<(serverId: string) => void>()
  private stopTracking: (() => void) | null = null
  private historyReaders = 0

  private get identity(): string {
    const account = accountStore.state
    return account.kind === 'signed-in' ? `account:${account.identity.sub}` : 'device'
  }

  private readonly sourceList: NotificationSourceList = $derived(
    notificationSources(
      serversStore.servers.map((server) => ({
        serverId: server.id, label: server.label, hostId: server.hostId, isLocal: server.local, url: server.url,
      })),
      serversStore.workspaces,
    ),
  )

  readonly conflicts = $derived(accountStore.hasAnswered ? this.sourceList.conflicts : [])

  start(host: NotificationAlertHost): () => void {
    if (this.stopTracking) return this.stopTracking
    const announcer = this.announcerFor(host)
    accountStore.start()
    const onVisible = () => { if (document.visibilityState === 'visible') void this.client?.refresh() }
    document.addEventListener('visibilitychange', onVisible)
    const stopEffects = $effect.root(() => {
      $effect(() => {
        if (!accountStore.hasAnswered) return
        const identity = this.identity
        const list = this.sourceList
        untrack(() => {
          if (this.client?.identity !== identity) {
            this.client?.signOut()
            this.client = new NotificationHubClient({
              identity,
              connect: (source) => serverNotificationLink(source),
              rows: this.rows,
              events: this.events,
              sources: this.sources,
              pending: this.pending,
              onUnreadRose: (source) => { for (const listener of this.unreadRoseListeners) listener(source.serverId) },
              onAdded: (source, eventIds) => void announcer.announce(source.sourceId, eventIds),
            })
            this.client.setFilter(this.filter)
            this.client.setHistoryVisible(this.historyReaders > 0)
          }
          this.client.setSources(list.sources)
        })
      })
      const unread = $derived(this.count.unread)
      $effect(() => showUnreadBadge(unread))
      $effect(() => {
        const alert = this.clickedAlert
        if (!alert || this.sources.get(alert.sourceId)?.status !== 'ready') return
        this.clickedAlert = null
        void this.read(alert.sourceId, alert.eventId).then((added) => { if (added) this.open(added, host) }, () => {})
      })
    })
    this.stopTracking = () => {
      stopEffects()
      document.removeEventListener('visibilitychange', onVisible)
      this.client?.stop()
      this.client = null
      this.stopTracking = null
      showUnreadBadge(0)
    }
    return this.stopTracking
  }

  openAlert(alert: SystemAlertTarget): void {
    this.clickedAlert = alert
  }

  private read(sourceId: string, eventId: string): Promise<NewNotification | null> {
    return this.client?.readEvent(sourceId, eventId) ?? Promise.resolve(null)
  }

  private open(added: NewNotification, host: NotificationAlertHost): void {
    host.open(added)
    void this.client?.setEventRead(added.source.sourceId, added.event.id)
  }

  private announcerFor(host: NotificationAlertHost): NotificationAnnouncer {
    return new NotificationAnnouncer({
      settings: () => host.settings(),
      isForeground: isSolusInFront,
      isLookingAt: (added) => host.isLookingAt(added) || host.isSnoozed(added),
      read: (sourceId, eventId) => this.read(sourceId, eventId),
      claim: claimAlert,
      channels: {
        toast: async (added) => {
          const { title, body } = textOf(added)
          const icon = await host.icon(added)
          toasts.show({
            id: `notification:${added.source.sourceId}:${added.notification.subjectKey}`,
            message: title,
            description: body,
            icon: icon?.toast,
            action: { label: 'Open', onAction: () => this.open(added, host) },
          })
        },
        sound: playAlertSound,
        system: async (added) => {
          const alert: SystemAlert = { sourceId: added.source.sourceId, eventId: added.event.id, ...textOf(added) }
          const icon = await host.icon(added)
          if (icon) alert.icon = await icon.systemAlert().catch(() => undefined)
          await showSystemAlert(alert, () => this.open(added, host)).catch(() => {})
        },
      },
      speak: (added) => {
        const { title, body } = textOf(added)
        this.spoken = { text: `${title}: ${body}`, count: this.spoken.count + 1 }
      },
    })
  }

  private get filter(): HubFilter {
    return { ...this.timeline, place: this.place, kinds: this.kinds.length ? [...this.kinds] : undefined }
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

  setTimeline({ place, kinds, ...options }: HubFilter): void {
    this.timeline = options
    this.place = place
    this.kinds = kinds ?? []
    this.client?.setFilter(this.filter)
  }

  keepOpen(key: string | null): void {
    this.client?.keepOpen(key)
  }

  loadPeriod(start: number, depth: number): Promise<void> {
    return this.client?.loadPeriod(start, depth) ?? Promise.resolve()
  }

  refresh(sourceId?: string): Promise<void> {
    return this.client?.refresh(sourceId) ?? Promise.resolve()
  }

  loadMore(): Promise<void> {
    return this.client?.loadMore() ?? Promise.resolve()
  }

  entries(view: NotificationView): HubRow[] {
    void this.rows.size
    void this.sources.size
    const sourceIds = this.sourceIds.length ? new Set(this.sourceIds) : undefined
    return this.client?.entries(view, sourceIds) ?? []
  }

  get count(): HubCount {
    void this.sources.size
    return this.client?.count() ?? { needsYou: 0, unread: 0, isComplete: true }
  }

  get hasMore(): boolean {
    for (const state of this.sources.values()) {
      for (const page of Object.values(state.pages)) if (page.hasMore) return true
    }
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

  readAutomationRun(serverId: string, runId: string): void {
    void this.client?.readAutomationRun(serverId, runId)
  }

  restore(row: HubRow): Promise<boolean> {
    return this.client?.restore(row) ?? Promise.resolve(false)
  }

  setDone(rowKey: string, done: boolean): Promise<boolean> {
    return this.client?.setDone(rowKey, done) ?? Promise.resolve(false)
  }

  loadEvents(rowKey: string): Promise<void> {
    return this.client?.loadEvents(rowKey) ?? Promise.resolve()
  }

  setReadMany(rowKeys: readonly string[], read: boolean): Promise<number> {
    return this.client?.setReadMany(rowKeys, read) ?? Promise.resolve(rowKeys.length)
  }

  setDoneMany(rowKeys: readonly string[], done: boolean): Promise<number> {
    return this.client?.setDoneMany(rowKeys, done) ?? Promise.resolve(rowKeys.length)
  }
}

function textOf(added: NewNotification): AlertText {
  const { serverId, label } = added.source
  return alertText(added, serverConnections.defaultServerId() === serverId ? null : label)
}

export const notificationHubStore = new NotificationHubStore()
