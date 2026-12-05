import {
  NOTIFICATION_HUB_VERSION,
  NOTIFICATION_PAGE_DEFAULT,
  type NotificationCount,
  type NotificationFilter,
  type NotificationHubCapability,
  type NotificationListRequest,
  type NotificationPage,
  type NotificationSetArchived,
  type NotificationSetRead,
  type NotificationStateResult,
} from '@solus/contracts/notification-hub'
import { rpcErrorCode } from '../rpc-error'
import { compareHubRows, hubRowKey, matchesHubFilter, mergedHorizon, type HubRow } from './merge'


export interface NotificationSource {
  sourceId: string
  serverId: string
  kind: 'host' | 'organization'
  label: string
  organizationId?: string
}

export interface NotificationSourceApi {
  notificationsCapability(): Promise<NotificationHubCapability>
  notificationsList(request: NotificationListRequest): Promise<NotificationPage>
  notificationsCount(): Promise<NotificationCount>
  notificationsSetRead(request: NotificationSetRead): Promise<NotificationStateResult>
  notificationsSetArchived(request: NotificationSetArchived): Promise<NotificationStateResult>
}

export interface NotificationSourceLink {
  api: NotificationSourceApi
  onChanged(listener: () => void): () => void
  onReconnected(listener: (initialConnection?: boolean) => void): () => void
  release(): void
}

export type HubSourceStatus = 'loading' | 'ready' | 'offline' | 'unsupported'

export interface HubSourceState {
  source: NotificationSource
  status: HubSourceStatus
  error?: string
  count: NotificationCount | null
  hasMore: boolean
  oldestLoadedAt: number | null
}

export interface HubUnreadCount {
  unread: number
  isCapped: boolean
  isComplete: boolean
}

export interface NotificationHubClientOptions {
  identity: string
  connect(source: NotificationSource): NotificationSourceLink
  rows?: Map<string, HubRow>
  sources?: Map<string, HubSourceState>
  pending?: Set<string>
  pageSize?: number
  readTimeoutMs?: number
  onUnreadRose?(source: NotificationSource): void
}

const READ_TIMEOUT_MS = 15_000

interface SourceRuntime {
  source: NotificationSource
  link: NotificationSourceLink
  generation: number
  cursor: string | null
  reading: Promise<void> | null
  readAgain: boolean
  capability: NotificationHubCapability | null
  unsubscribes: (() => void)[]
}

export class NotificationHubClient {
  readonly rows: Map<string, HubRow>
  readonly sources: Map<string, HubSourceState>
  readonly pending: Set<string>
  private readonly runtimes = new Map<string, SourceRuntime>()
  private readonly inFlight = new Set<Promise<unknown>>()
  private isStopped = false
  private filter: NotificationFilter = { view: 'all' }
  private historyVisible = false

  constructor(private readonly options: NotificationHubClientOptions) {
    this.rows = options.rows ?? new Map()
    this.sources = options.sources ?? new Map()
    this.pending = options.pending ?? new Set()
  }

  get identity(): string {
    return this.options.identity
  }

  setSources(next: readonly NotificationSource[]): void {
    if (this.isStopped) return
    const nextIds = new Set(next.map((source) => source.sourceId))
    for (const sourceId of [...this.runtimes.keys()]) {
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
        runtime.cursor = null
        this.patchSource(runtime.source.sourceId, { hasMore: false, oldestLoadedAt: null })
        if (runtime.reading) void this.refresh(runtime.source.sourceId)
      }
    }
  }

  setFilter(filter: NotificationFilter): void {
    if (this.filter.view === filter.view
      && JSON.stringify([...(this.filter.kinds ?? [])].sort()) === JSON.stringify([...(filter.kinds ?? [])].sort())) return
    this.filter = filter
    if (!this.historyVisible) return
    for (const runtime of this.runtimes.values()) {
      runtime.generation++
      this.setStatus(runtime.source.sourceId, 'loading')
      void this.refresh(runtime.source.sourceId)
    }
  }

  refresh(sourceId?: string): Promise<void> {
    if (sourceId === undefined) return Promise.all([...this.runtimes.keys()].map((id) => this.refresh(id))).then(() => {})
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

  async loadMore(): Promise<void> {
    if (!this.historyVisible) return
    await this.track(Promise.all([...this.runtimes.values()].map(async (runtime) => {
      const state = this.sources.get(runtime.source.sourceId)
      if (state?.status !== 'ready' || !state.hasMore || !runtime.cursor || runtime.reading) return
      const generation = runtime.generation
      try {
        const page = await runtime.link.api.notificationsList({ filter: this.filter, limit: this.pageSize(), cursor: runtime.cursor })
        if (!this.historyVisible || !this.isCurrent(runtime, generation)) return
        this.takePage(runtime, page)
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

  setArchived(rowKey: string, archived: boolean): Promise<boolean> {
    return this.change(rowKey, (api, id) => api.notificationsSetArchived({ id, archived }))
  }

  setReadMany(rowKeys: readonly string[], read: boolean): Promise<number> {
    const undecided = rowKeys.filter((key) => (this.rows.get(key)?.notification.readAt === null) === read)
    return this.countRefused(undecided.map((key) => this.setRead(key, read)))
  }

  setArchivedMany(rowKeys: readonly string[], archived: boolean): Promise<number> {
    const undecided = rowKeys.filter((key) => (this.rows.get(key)?.notification.archivedAt !== null) !== archived)
    return this.countRefused(undecided.map((key) => this.setArchived(key, archived)))
  }

  entries(sourceIds?: ReadonlySet<string>): HubRow[] {
    const horizon = mergedHorizon(this.sources.values())
    const visible: HubRow[] = []
    for (const row of this.rows.values()) {
      if (row.notification.createdAt < horizon) continue
      if (sourceIds && !sourceIds.has(row.sourceId)) continue
      visible.push(row)
    }
    return visible.sort(compareHubRows)
  }

  unreadCount(): HubUnreadCount {
    let unread = 0
    let isCapped = false
    let isComplete = true
    for (const state of this.sources.values()) {
      if (state.status === 'unsupported') continue
      if (state.status !== 'ready' || !state.count) isComplete = false
      if (!state.count) continue
      unread += state.count.unread
      isCapped ||= state.count.isCapped
    }
    return { unread, isCapped, isComplete }
  }

  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight])
  }

  stop(): void {
    this.isStopped = true
    for (const sourceId of [...this.runtimes.keys()]) this.detach(sourceId)
  }

  signOut(): void {
    this.stop()
    this.rows.clear()
    this.sources.clear()
    this.pending.clear()
  }


  private addSource(source: NotificationSource): void {
    this.sources.set(source.sourceId, { source, status: 'loading', count: null, hasMore: false, oldestLoadedAt: null })
    const runtime: SourceRuntime = {
      source, link: this.options.connect(source), generation: 0, cursor: null, reading: null, readAgain: false, capability: null, unsubscribes: [],
    }
    this.runtimes.set(source.sourceId, runtime)
    runtime.unsubscribes.push(runtime.link.onChanged(() => { void this.refresh(source.sourceId) }))
    runtime.unsubscribes.push(runtime.link.onReconnected((initialConnection) => {
      if (initialConnection && (runtime.reading || runtime.capability)) return
      runtime.capability = null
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

  private dropSourceRows(sourceId: string): void {
    for (const [key, row] of [...this.rows]) {
      if (row.sourceId !== sourceId) continue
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
    const { error: _previous, ...rest } = state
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
    if (capability.version < NOTIFICATION_HUB_VERSION) return this.unsupported(sourceId)
    const [page, count] = await Promise.all([
      this.historyVisible ? runtime.link.api.notificationsList({ filter: this.filter, limit: this.pageSize() }) : null,
      runtime.link.api.notificationsCount(),
    ])
    if (!this.isCurrent(runtime, generation)) return
    const previous = this.sources.get(sourceId)?.count
    this.patchSource(sourceId, { count })
    if (previous && count.unread > previous.unread) this.options.onUnreadRose?.(runtime.source)
    if (page && this.historyVisible) {
      this.dropSourceRows(sourceId)
      this.patchSource(sourceId, { oldestLoadedAt: null })
      this.takePage(runtime, page)
    }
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

  private takePage(runtime: SourceRuntime, page: NotificationPage): void {
    const { sourceId } = runtime.source
    for (const notification of page.items) this.rows.set(hubRowKey(sourceId, notification.id), { sourceId, notification })
    runtime.cursor = page.cursor
    const state = this.sources.get(sourceId)
    if (!state) return
    this.patchSource(sourceId, { hasMore: page.cursor !== null, oldestLoadedAt: page.items.at(-1)?.createdAt ?? state.oldestLoadedAt })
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
    try {
      const result = await this.track(send(runtime.link.api, row.notification.id))
      if (this.runtimes.get(sourceId) !== runtime) return false
      if (!result.ok) {
        this.rows.delete(rowKey)
        return false
      }
      if (matchesHubFilter(result.notification, this.filter)) this.rows.set(rowKey, { sourceId, notification: result.notification })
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
