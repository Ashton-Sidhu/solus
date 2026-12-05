import type { Message, SessionMeta } from '@solus/contracts/types'
import type { SessionHistoryPage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { INITIAL_HISTORY_TURNS, OLDER_HISTORY_TURNS } from '@solus/client-core/session-history-page'
import { readSessionRecordMeta } from '@solus/client-core/session-meta'
import { serverConnections } from '@solus/client-core/server-connections'
import type { SurfaceContext } from '../app/surface-context.svelte'
import { readSessionRecordPage, type SessionRecordPage } from './session-record-transcript'

export interface SessionRecordOlderPage {
  key: number
  messages: Message[]
}

const MAX_WIDEN_TURNS = 8

export class SessionRecordStore {
  meta = $state<SessionMeta | null>(null)
  runnerHostId = $state<string | null>(null)
  messages = $state<Message[] | null>(null)
  olderPages = $state<SessionRecordOlderPage[]>([])
  olderCursor = $state<string | null>(null)
  loadingOlder = $state(false)
  olderError = $state<string | null>(null)
  loading = $state(true)
  error = $state<string | null>(null)
  transcriptError = $state<string | null>(null)
  private disposed = false
  private loadingNow = false
  private wanted = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private boundary: string | null = null
  private newestTurns = INITIAL_HISTORY_TURNS
  private pendingMessages: WireSessionLoadMessage[] | undefined
  private nextPageKey = 0
  private readGeneration = 0
  private queue: Promise<void> = Promise.resolve()
  private readonly unsubscribe: () => void
  private readonly unsubscribeLive: (() => void) | null = null
  private readonly unsubscribeTree: (() => void) | null = null
  private readonly stopStatus: () => void
  private readonly unsubscribeLinks: (() => void) | null = null
  constructor(private readonly workspace: SurfaceContext, private readonly serverId: string, private readonly sessionId: string, private readonly options: { watch?: boolean; viaParentId?: string; linkedHostId?: string } = {}) {
    this.runnerHostId = options.linkedHostId ?? null
    const events = serverConnections.eventsFor(serverId)
    this.unsubscribe = events.subscribe('session.transcriptChanged', (event) => {
      if (event.sessionId === sessionId) this.loadSoon(200)
    })
    if (options.viaParentId) this.unsubscribeTree = events.subscribe('session.digestChanged', (event) => {
      if (event.sessionId === options.viaParentId) this.loadSoon(250)
    })
    if (options.linkedHostId) this.unsubscribeLinks = events.subscribe('host.listChanged', () => this.loadSoon(250))
    if (options.watch) {
      this.unsubscribeLive = events.subscribe('session.eventReceived', (event) => {
        if (event.sessionId === sessionId) this.loadSoon(400)
      })
    }
    this.stopStatus = serverConnections.onReadinessChange((id, status) => {
      if (id !== serverId) return
      if (status !== 'ready') {
        if (options.linkedHostId) {
          this.readGeneration++
          this.resetLinkedRead('Reconnect to the source machine to read this session.')
        }
        return
      }
      if (options.watch) void this.watch()
      void this.load()
    })
    if (options.watch) void this.watch()
    void this.load()
  }
  private loadSoon(delayMs: number): void {
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = null; void this.load() }, delayMs)
  }
  private async watch(): Promise<void> {
    try {
      await serverConnections.apiFor(this.serverId).watchSession({ sessionId: this.sessionId })
    } catch {
    }
  }
  async load(): Promise<void> {
    if (this.disposed) return
    if (this.loadingNow) { this.wanted = true; return }
    this.loadingNow = true
    const generation = this.readGeneration
    try {
      await this.exclusive(() => this.refresh())
    } catch (error) {
      if (!this.disposed && generation === this.readGeneration) {
        const message = error instanceof Error ? error.message : String(error)
        if (this.options.linkedHostId) this.resetLinkedRead(message)
        else this.transcriptError = message
      }
    } finally {
      this.loadingNow = false
      if (!this.disposed) {
        this.loading = false
        if (this.wanted) { this.wanted = false; void this.load() }
      }
    }
  }
  async loadOlder(): Promise<void> {
    if (this.disposed || this.loadingOlder || this.olderCursor === null) return
    this.loadingOlder = true
    this.olderError = null
    const generation = this.readGeneration
    try {
      await this.exclusive(async () => {
        const meta = this.meta
        const before = this.olderCursor
        if (!meta || before === null) return
        const page = await readSessionRecordPage(this.workspace, this.serverId, meta, { ...this.options, turnLimit: OLDER_HISTORY_TURNS, before, pendingMessages: this.pendingMessages })
        if (this.disposed || generation !== this.readGeneration || this.olderCursor !== before) return
        if (page.before === before) throw new Error('History paging made no progress.')
        if (this.olderPages.length === 0) this.boundary = before
        this.olderPages.unshift({ key: this.nextPageKey++, messages: page.messages })
        this.olderCursor = page.before
        this.pendingMessages = page.pendingMessages
      })
    } catch (error) {
      if (!this.disposed && generation === this.readGeneration) this.olderError = error instanceof Error ? error.message : String(error)
    } finally {
      if (!this.disposed) this.loadingOlder = false
    }
  }
  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    this.unsubscribeLive?.()
    this.unsubscribeTree?.()
    this.unsubscribeLinks?.()
    this.stopStatus()
    if (this.timer) clearTimeout(this.timer)
    if (this.unsubscribeLive) void serverConnections.apiFor(this.serverId).unwatchSession(this.sessionId).catch(() => {})
  }

  private async refresh(): Promise<void> {
    const generation = this.readGeneration
    const linked = this.options.linkedHostId
    const read = linked
      ? await serverConnections.apiFor(this.serverId).hostsLinkedSessionPage(linked, this.sessionId, null, this.newestTurns)
      : await readSessionRecordMeta(this.serverId, this.sessionId)
    const { meta } = read
    if (this.disposed || generation !== this.readGeneration) return
    this.meta = meta
    this.runnerHostId = 'runnerHostId' in read ? read.runnerHostId : linked ?? null
    if (!meta) { this.error = 'The workspace has no record of this session.'; return }
    this.error = null
    const page = await this.readNewest(meta, 'page' in read ? read.page : undefined)
    if (this.disposed || generation !== this.readGeneration) return
    this.transcriptError = null
    if (this.boundary === null) {
      this.olderCursor = page.before
      this.pendingMessages = page.pendingMessages
    }
    const messages = page.messages
    if (!this.messages) this.messages = messages
    else {
      for (let index = 0; index < messages.length; index++) {
        if (JSON.stringify(this.messages[index]) !== JSON.stringify(messages[index])) this.messages[index] = messages[index]!
      }
      if (this.messages.length > messages.length) this.messages.splice(messages.length)
    }
  }

  private resetLinkedRead(error: string): void {
    this.error = error
    this.meta = null
    this.messages = null
    this.olderPages.splice(0)
    this.olderCursor = null
    this.boundary = null
    this.pendingMessages = undefined
  }

  private async readNewest(meta: SessionMeta, initialPage?: SessionHistoryPage): Promise<SessionRecordPage> {
    const read = (page?: SessionHistoryPage) => readSessionRecordPage(this.workspace, this.serverId, meta, { ...this.options, turnLimit: this.newestTurns }, page)
    let page = await read(initialPage)
    if (this.boundary === null) return page
    for (let widened = 0; page.before !== this.boundary && page.before !== null && widened < MAX_WIDEN_TURNS; widened++) {
      this.newestTurns++
      page = await read()
    }
    if (page.before !== this.boundary) {
      this.olderPages.splice(0)
      this.boundary = null
    }
    return page
  }

  private exclusive(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => {})
    return run
  }
}
