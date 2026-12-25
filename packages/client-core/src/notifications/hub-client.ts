import {
  NOTIFICATION_PAGE_DEFAULT,
  NOTIFICATION_PAGE_MAX,
  NOTIFICATIONS_VERSION,
  type NotificationCount,
  type NotificationEvents,
  type NotificationEventsRequest,
  type NotificationKind,
  type NotificationListRequest,
  type NotificationPage,
  type NotificationsCapability,
  type NotificationSetDone,
  type NotificationSetRead,
  type NotificationStateResult,
  type NotificationView,
  type NotificationsChanged,
  type SolusNotification,
  type SubjectEvent,
} from '@solus/contracts/notifications'
import { rpcErrorCode } from '../rpc-error'
import { compareHubRows, hubRowKey, mergedHorizon, viewOf, type HubPages, type HubRow } from './merge'
import { matchesNotificationQuery } from './presentation'


export interface NotificationSource {
  sourceId: string
  serverId: string
  kind: 'host' | 'organization'
  label: string
  organizationId?: string
}

export interface NotificationSourceApi {
  notificationsCapability(): Promise<NotificationsCapability>
  notificationsList(request: NotificationListRequest): Promise<NotificationPage>
  notificationsEvents(request: NotificationEventsRequest): Promise<NotificationEvents | null>
  notificationsCount(): Promise<NotificationCount>
  notificationsSetRead(request: NotificationSetRead): Promise<NotificationStateResult>
  notificationsSetDone(request: NotificationSetDone): Promise<NotificationStateResult>
}

export interface NotificationSourceLink {
  api: NotificationSourceApi
  onChanged(listener: (change: NotificationsChanged) => void): () => void
  onReconnected(listener: (initialConnection?: boolean) => void): () => void
  release(): void
}

export type HubSourceStatus = 'loading' | 'ready' | 'offline' | 'unsupported'

export interface HubSourceState {
  source: NotificationSource
  status: HubSourceStatus
  searching?: boolean
  error?: string
  count: NotificationCount | null
  pages: HubPages
}

export interface HubCount extends NotificationCount {
  isComplete: boolean
}

export type HubPlace = 'inbox' | 'done'

export interface HubFilter {
  place: HubPlace
  kinds?: NotificationKind[]
  query?: string
  unreadOnly?: boolean
  periods?: number[]
}

export interface HubEvents {
  status: 'loading' | 'ready' | 'failed'
  events: SubjectEvent[]
}

export interface NewNotification {
  source: NotificationSource
  notification: SolusNotification
  event: SubjectEvent
}

function viewsIn(place: HubPlace): NotificationView[] {
  return place === 'done' ? ['done'] : ['needs_you', 'updates']
}

export interface NotificationHubClientOptions {
  identity: string
  connect(source: NotificationSource): NotificationSourceLink
  rows?: Map<string, HubRow>
  events?: Map<string, HubEvents>
  sources?: Map<string, HubSourceState>
  pending?: Set<string>
  pageSize?: number
  readTimeoutMs?: number
  onUnreadRose?(source: NotificationSource): void
  onAdded?(source: NotificationSource, eventIds: readonly string[]): void
}

const READ_TIMEOUT_MS = 15_000

interface ViewPage {
  view: NotificationView
  page: NotificationPage
}

interface SourceRuntime {
  source: NotificationSource
  link: NotificationSourceLink
  generation: number
  cursors: Map<NotificationView, string>
  reading: Promise<void> | null
  readAgain: boolean
  capability: NotificationsCapability | null
  hasReadSinceConnect: boolean
  unsubscribes: (() => void)[]
}

export class NotificationHubClient {
  readonly rows: Map<string, HubRow>
  readonly events: Map<string, HubEvents>
  readonly sources: Map<string, HubSourceState>
  readonly pending: Set<string>
  private readonly runtimes = new Map<string, SourceRuntime>()
  private readonly inFlight = new Set<Promise<unknown>>()
  private isStopped = false
  private filter: HubFilter = { place: 'inbox' }
  private historyVisible = false
  private readonly depths = new Map<string, number>()
  private openKey: string | null = null

  keepOpen(key: string | null): void {
    this.openKey = key
  }

  private depthKey(start: number): string {
    return [this.filter.place, !!this.filter.unreadOnly, start].join(':')
  }

  constructor(private readonly options: NotificationHubClientOptions) {
    this.rows = options.rows ?? new Map()
    this.events = options.events ?? new Map()
    this.sources = options.sources ?? new Map()
    this.pending = options.pending ?? new Set()
  }

  get identity(): string {
    return this.options.identity
  }

  setSources(next: readonly NotificationSource[]): void {
    if (this.isStopped) return
    const nextIds = new Set(next.map((source) => source.sourceId))
    for (const sourceId of this.runtimes.keys()) {
      if (!nextIds.has(sourceId)) this.removeSource(sourceId)
    }
    for (const source of next) {
      const runtime = this.runtimes.get(source.sourceId)
      if (!runtime) this.addSource(source)
      else if (runtime.source.label !== source.label) this.relabel(runtime, source.label)
    }
  }

  setHistoryVisible(visible: boolean): void {
    if (this.historyVisible === visible) return
    this.historyVisible = visible
    for (const runtime of this.runtimes.values()) {
      if (visible) {
        this.setStatus(runtime.source.sourceId, 'loading')
        void this.refresh(runtime.source.sourceId)
      } else {
        runtime.generation++
        this.dropSourceRows(runtime.source.sourceId)
        runtime.cursors.clear()
        this.patchSource(runtime.source.sourceId, { pages: {} })
        if (runtime.reading) void this.refresh(runtime.source.sourceId)
      }
    }
  }

  setFilter(filter: HubFilter): void {
    const queryChanged = this.filter.query !== filter.query
    const scopeChanged = JSON.stringify(this.filter.periods) !== JSON.stringify(filter.periods)
      || JSON.stringify(this.filter.kinds) !== JSON.stringify(filter.kinds)
    const sameView = !scopeChanged && this.filter.place === filter.place && this.filter.unreadOnly === filter.unreadOnly
    if (sameView && !queryChanged) return
    if (scopeChanged || queryChanged) this.depths.clear()
    this.filter = filter
    if (!this.historyVisible) return
    for (const runtime of this.runtimes.values()) {
      const { sourceId } = runtime.source
      const searching = sameView && this.sources.get(sourceId)?.status === 'ready'
      runtime.generation++
      this.dropSourceRows(sourceId, searching ? filter.query ?? '' : undefined)
      runtime.cursors.clear()
      this.patchSource(sourceId, { pages: {}, searching })
      if (!searching) this.setStatus(sourceId, 'loading')
      void this.refresh(sourceId)
    }
  }

  refresh(sourceId?: string): Promise<void> {
    if (sourceId === undefined) return Promise.all(Array.from(this.runtimes.keys(), (id) => this.refresh(id))).then(() => {})
    const runtime = this.runtimes.get(sourceId)
    if (!runtime) return Promise.resolve()
    if (runtime.reading) {
      runtime.readAgain = true
      return runtime.reading
    }
    runtime.reading = this.track(this.readFirstPage(runtime)).finally(() => {
      runtime.reading = null
      if (runtime.readAgain && this.runtimes.get(sourceId) === runtime) {
        runtime.readAgain = false
        void this.refresh(sourceId)
      }
    })
    return runtime.reading
  }

  async loadPeriod(start: number, depth: number): Promise<void> {
    const key = this.depthKey(start)
    this.depths.set(key, Math.max(this.depths.get(key) ?? 0, depth))
    await Promise.all([...this.runtimes.values()].map(async runtime => {
      const { sourceId } = runtime.source
      const state = this.sources.get(sourceId)
      if (state?.status !== 'ready') return
      if (runtime.reading) {
        runtime.readAgain = true
        return runtime.reading
      }
      const generation = runtime.generation
      try {
        for (const view of viewsIn(this.filter.place)) {
          const periods = state.pages[view]?.periods
          const period = periods?.find(p => p.start === start)
          if (!period?.cursor || !periods) continue
          const items = [...this.rows.values()].filter(row => row.sourceId === sourceId && viewOf(row.notification) === view).map(row => row.notification)
          const page = { items, periods: periods.map(p => ({ ...p })), cursor: null }
          const previous = items.length
          await this.fillPeriods(runtime, view, page, generation, start)
          if (!this.isCurrent(runtime, generation)) return
          this.takePage(runtime, { view, page: { ...page, items: items.slice(previous) } })
        }
      } catch (error) {
        if (this.isCurrent(runtime, generation)) this.setStatus(sourceId, 'offline', String(error))
      }
    }))
  }

  async loadMore(): Promise<void> {
    if (!this.historyVisible) return
    await this.track(Promise.all([...this.runtimes.values()].map(async (runtime) => {
      const state = this.sources.get(runtime.source.sourceId)
      if (state?.status !== 'ready' || runtime.cursors.size === 0 || runtime.reading) return
      const generation = runtime.generation
      try {
        const pages = await Promise.all([...runtime.cursors].map(([view, cursor]) => this.readPage(runtime, view, this.pageSize(), cursor)))
        if (!this.historyVisible || !this.isCurrent(runtime, generation)) return
        for (const page of pages) this.takePage(runtime, page)
      } catch (error) {
        if (this.isCurrent(runtime, generation)) this.setStatus(runtime.source.sourceId, 'offline', error instanceof Error ? error.message : String(error))
      }
    })))
  }

  canChange(rowKey: string): boolean {
    const row = this.rows.get(rowKey)
    return !!row && this.sources.get(row.sourceId)?.status === 'ready' && !this.pending.has(rowKey)
  }

  setRead(rowKey: string, read: boolean): Promise<boolean> {
    return this.change(rowKey, (api, id) => api.notificationsSetRead({ id, read }))
  }

  async restore(row: HubRow): Promise<boolean> {
    const runtime = this.runtimes.get(row.sourceId)
    if (!runtime) return false
    try {
      const result = await this.track(runtime.link.api.notificationsSetDone({ id: row.notification.id, done: false }))
      return result.ok
    } catch {
      return false
    } finally {
      void this.refresh(row.sourceId)
    }
  }

  setDone(rowKey: string, done: boolean): Promise<boolean> {
    return this.change(rowKey, (api, id) => api.notificationsSetDone({ id, done }))
  }

  setReadMany(rowKeys: readonly string[], read: boolean): Promise<number> {
    const undecided = rowKeys.filter((key) => (this.rows.get(key)?.notification.readAt === null) === read)
    return this.countRefused(undecided.map((key) => this.setRead(key, read)))
  }

  setDoneMany(rowKeys: readonly string[], done: boolean): Promise<number> {
    const undecided = rowKeys.filter((key) => (this.rows.get(key)?.notification.doneAt !== null) !== done)
    return this.countRefused(undecided.map((key) => this.setDone(key, done)))
  }

  async loadEvents(rowKey: string): Promise<void> {
    const row = this.rows.get(rowKey)
    const runtime = row && this.runtimes.get(row.sourceId)
    if (!row || !runtime) return
    const loading: HubEvents = { status: 'loading', events: this.events.get(rowKey)?.events ?? [] }
    this.events.set(rowKey, loading)
    const settle = (next: HubEvents) => {
      if (this.events.get(rowKey) === loading) this.events.set(rowKey, next)
    }
    try {
      const answer = await this.track(runtime.link.api.notificationsEvents({ id: row.notification.id }))
      settle({ status: 'ready', events: answer?.events ?? [] })
    } catch {
      settle({ ...loading, status: 'failed' })
    }
  }

  async readEvent(sourceId: string, eventId: string): Promise<NewNotification | null> {
    const runtime = this.runtimes.get(sourceId)
    if (!runtime) return null
    const answer = await this.track(runtime.link.api.notificationsEvents({ id: eventId }))
    const event = answer?.events.find(({ id }) => id === eventId)
    return answer && event ? { source: runtime.source, notification: answer.notification, event } : null
  }

  async readAutomationRun(serverId: string, automationRunId: string): Promise<void> {
    const runtime = [...this.runtimes.values()].find(item => item.source.serverId === serverId)
    if (!runtime || !runtime.capability) return
    const result = await this.track(runtime.link.api.notificationsSetRead({ automationRunId, read: true })).catch(() => null)
    if (result?.ok) await this.refresh(runtime.source.sourceId)
  }

  async setEventRead(sourceId: string, eventId: string): Promise<void> {
    const runtime = this.runtimes.get(sourceId)
    if (!runtime) return
    await this.track(runtime.link.api.notificationsSetRead({ id: eventId, read: true })).catch(() => {})
    await this.refresh(sourceId)
  }

  entries(view: NotificationView, sourceIds?: ReadonlySet<string>): HubRow[] {
    const horizon = mergedHorizon(this.sources.values(), view)
    const visible: HubRow[] = []
    for (const row of this.rows.values()) {
      if (viewOf(row.notification) !== view || row.notification.head.createdAt < horizon) continue
      if (sourceIds && !sourceIds.has(row.sourceId)) continue
      visible.push(row)
    }
    return visible.sort(compareHubRows)
  }

  count(): HubCount {
    let needsYou = 0
    let unread = 0
    let isComplete = true
    for (const state of this.sources.values()) {
      if (state.status === 'unsupported') continue
      if (state.status !== 'ready' || !state.count) isComplete = false
      if (!state.count) continue
      needsYou += state.count.needsYou
      unread += state.count.unread
    }
    return { needsYou, unread, isComplete }
  }

  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled(this.inFlight)
  }

  stop(): void {
    this.isStopped = true
    for (const sourceId of this.runtimes.keys()) this.detach(sourceId)
  }

  signOut(): void {
    this.stop()
    this.rows.clear()
    this.events.clear()
    this.sources.clear()
    this.pending.clear()
  }


  private addSource(source: NotificationSource): void {
    this.sources.set(source.sourceId, { source, status: 'loading', count: null, pages: {} })
    const runtime: SourceRuntime = {
      source, link: this.options.connect(source), generation: 0, cursors: new Map(), reading: null, readAgain: false, capability: null, hasReadSinceConnect: false, unsubscribes: [],
    }
    this.runtimes.set(source.sourceId, runtime)
    runtime.unsubscribes.push(runtime.link.onChanged(({ added }) => {
      void this.refresh(source.sourceId)
      if (runtime.hasReadSinceConnect && added.length) this.options.onAdded?.(runtime.source, added)
    }))
    runtime.unsubscribes.push(runtime.link.onReconnected((initialConnection) => {
      if (initialConnection && (runtime.reading || runtime.capability)) return
      runtime.capability = null
      runtime.hasReadSinceConnect = false
      runtime.generation++
      void this.refresh(source.sourceId)
    }))
    void this.refresh(source.sourceId)
  }

  private relabel(runtime: SourceRuntime, label: string): void {
    runtime.source = { ...runtime.source, label }
    this.patchSource(runtime.source.sourceId, { source: runtime.source })
  }

  private removeSource(sourceId: string): void {
    this.detach(sourceId)
    this.dropSourceRows(sourceId)
    this.sources.delete(sourceId)
  }

  private detach(sourceId: string): void {
    const runtime = this.runtimes.get(sourceId)
    if (!runtime) return
    runtime.generation++
    for (const unsubscribe of runtime.unsubscribes) unsubscribe()
    runtime.link.release()
    this.runtimes.delete(sourceId)
  }

  private dropSourceRows(sourceId: string, keepMatching?: string): void {
    for (const [key, row] of this.rows) {
      if (row.sourceId !== sourceId) continue
      if (keepMatching !== undefined && matchesNotificationQuery(row.notification, keepMatching)) continue
      this.rows.delete(key)
      this.pending.delete(key)
    }
  }

  private async countRefused(choices: readonly Promise<boolean>[]): Promise<number> {
    return (await Promise.all(choices)).filter((confirmed) => !confirmed).length
  }

  private track<T>(work: Promise<T>): Promise<T> {
    this.inFlight.add(work)
    void work.finally(() => this.inFlight.delete(work)).catch(() => {})
    return work
  }

  private isCurrent(runtime: SourceRuntime, generation: number): boolean {
    return !this.isStopped && this.runtimes.get(runtime.source.sourceId) === runtime && runtime.generation === generation
  }

  private patchSource(sourceId: string, patch: Partial<HubSourceState>): void {
    const state = this.sources.get(sourceId)
    if (state) this.sources.set(sourceId, { ...state, ...patch })
  }

  private setStatus(sourceId: string, status: HubSourceStatus, error?: string): void {
    const state = this.sources.get(sourceId)
    if (!state) return
    const { error: _previous, searching: _searching, ...rest } = state
    this.sources.set(sourceId, error ? { ...rest, status, error } : { ...rest, status })
  }

  private pageSize(): number {
    return this.options.pageSize ?? NOTIFICATION_PAGE_DEFAULT
  }


  private async readFirstPage(runtime: SourceRuntime): Promise<void> {
    const generation = ++runtime.generation
    const { sourceId } = runtime.source
    try {
      await this.withinReadTimeout(this.readSource(runtime, generation))
    } catch (error) {
      if (!this.isCurrent(runtime, generation)) return
      if (error instanceof Error && isUnsupported(error)) return this.unsupported(sourceId)
      this.setStatus(sourceId, 'offline', error instanceof Error ? error.message : String(error))
    }
  }

  private async readSource(runtime: SourceRuntime, generation: number): Promise<void> {
    const { sourceId } = runtime.source
    const capability = runtime.capability ?? await runtime.link.api.notificationsCapability()
    if (!this.isCurrent(runtime, generation)) return
    runtime.capability = capability
    if (capability.version < NOTIFICATIONS_VERSION) return this.unsupported(sourceId)
    const [pages, count] = await Promise.all([
      this.historyVisible ? Promise.all(viewsIn(this.filter.place).map((view) => this.initialPage(runtime, view, generation))) : null,
      runtime.link.api.notificationsCount(),
    ])
    if (!this.isCurrent(runtime, generation)) return
    const previous = this.sources.get(sourceId)?.count
    this.patchSource(sourceId, { count })
    if (previous && count.unread > previous.unread) this.options.onUnreadRose?.(runtime.source)
    if (pages && this.historyVisible) {
      this.dropSourceRows(sourceId)
      runtime.cursors.clear()
      this.patchSource(sourceId, { pages: {} })
      for (const page of pages) this.takePage(runtime, page)
    }
    runtime.hasReadSinceConnect = true
    this.setStatus(sourceId, 'ready')
  }

  private withinReadTimeout(read: Promise<void>): Promise<void> {
    const timeoutMs = this.options.readTimeoutMs ?? READ_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The source did not answer in time')), timeoutMs)
    })
    return Promise.race([read, timeout]).finally(() => clearTimeout(timer))
  }

  private async initialPage(runtime: SourceRuntime, view: NotificationView, generation: number): Promise<ViewPage> {
    const { periods, query, unreadOnly, kinds } = this.filter
    if (!periods) return this.readPage(runtime, view, this.loadedSize(runtime.source.sourceId, view))
    const open = this.openKey && this.rows.get(this.openKey)
    const keepOpen = open && open.sourceId === runtime.source.sourceId ? open.notification.id : undefined
    const page = await runtime.link.api.notificationsList({
      view, kinds, query, unreadOnly, keepOpen, periods, limit: NOTIFICATION_PAGE_MAX,
    })
    await this.fillPeriods(runtime, view, page, generation)
    return { view, page }
  }

  private async fillPeriods(runtime: SourceRuntime, view: NotificationView, page: NotificationPage, generation: number, only?: number): Promise<void> {
    const { query, unreadOnly, kinds } = this.filter
    const open = this.openKey && this.rows.get(this.openKey)
    const keepOpen = open && open.sourceId === runtime.source.sourceId ? open.notification.id : undefined
    let end = Infinity
    for (const period of page.periods ?? []) {
      const { start } = period
      const wanted = this.depths.get(this.depthKey(start)) ?? 0
      if (period.cursor && wanted && (only === undefined || only === start)) {
        let loaded = page.items.filter(item => item.head.createdAt >= start && item.head.createdAt < end).length
        while (period.cursor && loaded < wanted && this.isCurrent(runtime, generation)) {
          const more = await runtime.link.api.notificationsList({
            view, kinds, query, unreadOnly, keepOpen, since: start, cursor: period.cursor, limit: Math.min(NOTIFICATION_PAGE_MAX, wanted - loaded),
          })
          page.items.push(...more.items)
          loaded += more.items.length
          period.cursor = more.cursor
        }
      }
      end = start
    }
  }

  private loadedSize(sourceId: string, view: NotificationView): number {
    let loaded = 0
    for (const row of this.rows.values()) if (row.sourceId === sourceId && viewOf(row.notification) === view) loaded++
    return Math.min(Math.max(loaded, this.pageSize()), NOTIFICATION_PAGE_MAX)
  }

  private async readPage(runtime: SourceRuntime, view: NotificationView, limit: number, cursor?: string): Promise<ViewPage> {
    return { view, page: await runtime.link.api.notificationsList({ view, kinds: this.filter.kinds, limit, cursor }) }
  }

  private takePage(runtime: SourceRuntime, { view, page }: ViewPage): void {
    const { sourceId } = runtime.source
    for (const notification of page.items) {
      const row = { sourceId, notification }
      this.rows.set(hubRowKey(row), row)
    }
    if (page.cursor) runtime.cursors.set(view, page.cursor)
    else runtime.cursors.delete(view)
    const pages = this.sources.get(sourceId)?.pages
    if (!pages) return
    const oldestLoadedAt = page.items.at(-1)?.head.createdAt ?? pages[view]?.oldestLoadedAt ?? null
    this.patchSource(sourceId, { pages: { ...pages, [view]: { hasMore: page.cursor !== null, oldestLoadedAt, periods: page.periods } } })
  }

  private unsupported(sourceId: string): void {
    this.dropSourceRows(sourceId)
    this.setStatus(sourceId, 'unsupported')
  }


  private async change(rowKey: string, send: (api: NotificationSourceApi, id: string) => Promise<NotificationStateResult>): Promise<boolean> {
    const row = this.rows.get(rowKey)
    const runtime = row ? this.runtimes.get(row.sourceId) : undefined
    if (!row || !runtime || !this.canChange(rowKey)) return false
    this.pending.add(rowKey)
    const { sourceId } = row
    const filter = this.filter
    try {
      const result = await this.track(send(runtime.link.api, row.notification.id))
      if (this.runtimes.get(sourceId) !== runtime) return false
      if (filter !== this.filter || !this.historyVisible) return result.ok
      if (!result.ok) {
        this.rows.delete(rowKey)
        return false
      }
      if (viewsIn(this.filter.place).includes(viewOf(result.notification))) this.rows.set(rowKey, { sourceId, notification: result.notification })
      else this.rows.delete(rowKey)
      return true
    } catch (error) {
      this.setStatus(sourceId, 'offline', error instanceof Error ? error.message : String(error))
      return false
    } finally {
      this.pending.delete(rowKey)
      void this.refresh(sourceId)
    }
  }
}

function isUnsupported(error: Error): boolean {
  return error.message.startsWith('Unknown method') || rpcErrorCode(error) === 'PLANE_DISABLED'
}
