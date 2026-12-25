import { compactFeedHistoryOptions, sessionFeedHistoryOptions } from '@solus/contracts/session-feed-item'
import { readSessionCloudPage, readSessionTurnDiff } from '@solus/client-core/session-cloud-read'
import { sessionCloudReadText } from '@solus/client-core/session-cloud-read-text'
import { COLD_HISTORY_TURNS, loadSessionHistoryPage } from '@solus/client-core/session-history-page'
import { sessionLoadPageRequest } from '@solus/client-core/session-loader'
import type { HistoryFindRequest, SessionHistoryPageRequest, SessionHistoryPage, SessionTurnDiffRef } from '@solus/contracts/session-history'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import type { AgentId } from '@solus/contracts/types'
import { Listeners } from '../../lib/listeners'
import { readThroughPrompt } from '../conversation/lib/older-history'
import { TranscriptModel } from '../conversation/lib/transcript-model'
import type { HostConnection } from '../hosts/host-connections'
import type { CloudSessions } from './cloud-sessions'
import type { MobileSessionCache } from './session-cache'

const CLOUD_CACHE_WAIT_MS = 15

export type CloudTurnDiffState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; diff: SessionTurnDiff }
  | { kind: 'error'; message: string }

interface CloudRead {
  readonly sessionId: string
  readonly provider: AgentId
  readonly turnDiffs: SessionTurnDiffRef[]
  readonly turnOfPrompt: Map<string, number>
}

const IDLE: CloudTurnDiffState = { kind: 'idle' }

export class CloudHistory {
  readonly changes = new Listeners()
  private readonly copies = new WeakMap<TranscriptModel, CloudRead>()
  private readonly diffs = new Map<string, CloudTurnDiffState>()
  private readonly newerRows = new Map<string, boolean>()
  private followed: HostConnection | null = null
  private stopFollowing: (() => void) | null = null

  constructor(
    private readonly cloud: Pick<CloudSessions, 'connection' | 'changes' | 'isKeptOnHost'>,
    private readonly sessionCache?: MobileSessionCache,
  ) {
    this.follow()
    cloud.changes.subscribe(() => { this.follow() })
  }

  async readCached(sessionId: string, provider: AgentId): Promise<TranscriptModel | null> {
    this.follow()
    if (this.cloud.isKeptOnHost(sessionId)) return null
    const connection = this.cloud.connection
    if (!connection || !this.sessionCache) return null
    const cached = await this.sessionCache.forHost(connection.hostId).warmMemory(sessionId)
    if (this.cloud.connection !== connection || this.cloud.isKeptOnHost(sessionId)) return null
    if (!cached || cached.messages.length === 0) return null
    const copy: CloudRead = { sessionId, provider, turnDiffs: [], turnOfPrompt: new Map() }
    const model = new TranscriptModel(sessionId)
    this.copies.set(model, copy)
    this.applyPage(model, copy, cached)
    return model
  }

  prefetch(sessionId: string, provider: AgentId): void {
    this.follow()
    if (this.cloud.isKeptOnHost(sessionId)) return
    const connection = this.cloud.connection
    if (!connection || !this.sessionCache) return
    const cache = this.sessionCache.forHost(connection.hostId)
    const hasSaved = cache.hasHistoryKey(sessionId) !== false
    const request = sessionLoadPageRequest(
      { sessionId, serverId: connection.hostId, source: 'cloud', provider },
      () => hasSaved,
      { turnLimit: COLD_HISTORY_TURNS, ...compactFeedHistoryOptions },
    )
    void cache.prefetchHistory(
      sessionId,
      (saved) => loadSessionHistoryPage(connection.api, request, hasSaved ? saved : undefined, CLOUD_CACHE_WAIT_MS),
      () => this.cloud.connection === connection,
      { provider, turnLimit: request.turnLimit },
    )
  }

  async read(sessionId: string, provider: AgentId): Promise<TranscriptModel> {
    this.follow()
    const copy: CloudRead = { sessionId, provider, turnDiffs: [], turnOfPrompt: new Map() }
    const model = new TranscriptModel(sessionId)
    this.copies.set(model, copy)
    if (this.cloud.isKeptOnHost(sessionId)) return model
    this.setNewerRows(sessionId, false)
    const connection = this.cloud.connection
    if (!connection) throw new Error('Sign in to Solus Cloud to read this session.')
    this.applyPage(model, copy, await this.readFirstCachedPage(connection, copy))
    return model
  }

  isCopy(model: TranscriptModel): boolean {
    return this.copies.has(model)
  }

  hasNewerRows = (sessionId: string): boolean => this.newerRows.get(sessionId) === true

  turnOf(model: TranscriptModel, promptId: string): number | null {
    return this.copies.get(model)?.turnOfPrompt.get(promptId) ?? null
  }

  async workDetails(model: TranscriptModel, request: Pick<SessionHistoryPageRequest, 'before' | 'turnLimit' | 'workKeys'>) {
    const copy = this.copies.get(model)
    const connection = this.cloud.connection
    if (!copy || !connection) return null
    const generation = connection.state.sessionGeneration
    const page = await readSessionCloudPage(connection.api, {
      ...compactFeedHistoryOptions, sessionId: copy.sessionId, provider: copy.provider, ...request,
    })
    return this.cloud.connection === connection && generation === connection.state.sessionGeneration ? page : null
  }

  async readOlder(model: TranscriptModel, throughEntryId?: string, beforeInsert?: () => void, active = () => true): Promise<void> {
    const copy = this.copies.get(model)
    const cursor = model.olderCursor
    if (!copy || !cursor) return
    const connection = this.cloud.connection
    if (!connection) throw new Error('Sign in to Solus Cloud to read this session.')
    const generation = connection.state.sessionGeneration
    const current = () => active() && this.cloud.connection === connection && generation === connection.state.sessionGeneration && model.olderCursor === cursor
    const read = (before: string) => readSessionCloudPage(connection.api, {
      ...compactFeedHistoryOptions, sessionId: copy.sessionId, provider: copy.provider, before, throughEntryId,
    })
    const load = () => readThroughPrompt(cursor, read, current)
    const cache = this.sessionCache?.forHost(connection.hostId)
    const page = throughEntryId ? await read(cursor)
      : await (cache?.olderPage(copy.sessionId, model.historyRevision, cursor, load, current) ?? load())
    if (!page) return
    beforeInsert?.()
    if (current()) this.applyPage(model, copy, page)
  }

  async find(model: TranscriptModel, find: HistoryFindRequest) {
    const copy = this.copies.get(model)
    const connection = this.cloud.connection
    if (!copy || !connection || !model.olderCursor) throw new Error('This history copy is no longer available.')
    const page = await readSessionCloudPage(connection.api, {
      ...sessionFeedHistoryOptions, sessionId: copy.sessionId, provider: copy.provider, before: model.olderCursor, find,
    })
    if (this.cloud.connection !== connection) throw new Error('This history copy is no longer available.')
    return page
  }

  noteFindWindow(model: TranscriptModel, diffs: SessionTurnDiffRef[]): void {
    const copy = this.copies.get(model)
    if (!copy) return
    const known = new Set(copy.turnDiffs.map(diff => diff.turnIndex))
    copy.turnDiffs.push(...diffs.filter(diff => !known.has(diff.turnIndex)))
    joinTurnDiffs(model, copy)
  }

  diffOf = (sessionId: string, turnIndex: number): CloudTurnDiffState => this.diffs.get(diffKey(sessionId, turnIndex)) ?? IDLE

  async loadDiff(sessionId: string, turnIndex: number): Promise<void> {
    const key = diffKey(sessionId, turnIndex)
    const state = this.diffs.get(key)
    if (state?.kind === 'loading' || state?.kind === 'loaded') return
    const connection = this.cloud.connection
    if (!connection) {
      this.setDiff(key, { kind: 'error', message: 'Sign in to Solus Cloud to see the changes of this turn.' })
      return
    }
    this.setDiff(key, { kind: 'loading' })
    try {
      const diff = await readSessionTurnDiff(connection.api, sessionId, turnIndex)
      if (this.cloud.connection === connection) this.setDiff(key, { kind: 'loaded', diff })
    } catch (error) {
      if (this.cloud.connection === connection) this.setDiff(key, { kind: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  private follow(): void {
    const connection = this.cloud.connection
    if (connection === this.followed) return
    this.stopFollowing?.()
    this.followed = connection
    this.stopFollowing = connection?.events.subscribe('session.transcriptChanged', ({ sessionId }) => {
      if (this.newerRows.get(sessionId) === false) this.setNewerRows(sessionId, true)
    }) ?? null
    this.diffs.clear()
    this.newerRows.clear()
    this.changes.notify()
  }

  private applyPage(model: TranscriptModel, copy: CloudRead, page: SessionHistoryPage): void {
    model.historyRevision ??= page.historyRevision
    model.prependHistory(page)
    if (page.turnDiffs) copy.turnDiffs.push(...page.turnDiffs)
    if (copy.turnDiffs.length > 0) joinTurnDiffs(model, copy)
  }

  private async readFirstCachedPage(connection: HostConnection, copy: CloudRead): Promise<SessionHistoryPage> {
    if (!this.sessionCache) {
      return readSessionCloudPage(connection.api, {
        ...compactFeedHistoryOptions,
        sessionId: copy.sessionId,
        provider: copy.provider,
        turnLimit: COLD_HISTORY_TURNS,
      })
    }
    const cache = this.sessionCache.forHost(connection.hostId)
    const syncCached = cache.memoryPage(copy.sessionId)
    const hasSaved = syncCached !== null || cache.hasHistoryKey(copy.sessionId) !== false
    const request = sessionLoadPageRequest(
      { sessionId: copy.sessionId, serverId: connection.hostId, source: 'cloud', provider: copy.provider },
      () => hasSaved,
      { turnLimit: COLD_HISTORY_TURNS, ...compactFeedHistoryOptions },
    )
    const inFlight = cache.inFlightPrefetch(copy.sessionId, { provider: copy.provider, turnLimit: request.turnLimit })
    const prefetched = inFlight ? await inFlight : null
    if (prefetched) return prefetched
    const cachedSource = syncCached ?? (hasSaved ? () => cache.history(copy.sessionId) : undefined)
    const page = await loadSessionHistoryPage(connection.api, request, cachedSource, hasSaved ? CLOUD_CACHE_WAIT_MS : 0)
    if (page.messages.length > 0) void cache.saveHistory(copy.sessionId, page).catch(() => {})
    return page
  }

  private setNewerRows(sessionId: string, hasNewerRows: boolean): void {
    if (this.newerRows.get(sessionId) === hasNewerRows) return
    this.newerRows.set(sessionId, hasNewerRows)
    this.changes.notify()
  }

  private setDiff(key: string, state: CloudTurnDiffState): void {
    this.diffs.set(key, state)
    this.changes.notify()
  }
}

function joinTurnDiffs(model: TranscriptModel, copy: CloudRead): void {
  const prompts: Array<{ id: string; startedAt: number }> = []
  for (const id of model.visibleOrder) {
    const item = model.visibleItem(id)
    if (item?.kind === 'user' && item.timestamp !== undefined) prompts.push({ id, startedAt: item.timestamp })
  }
  copy.turnOfPrompt.clear()
  for (const diff of copy.turnDiffs) {
    let promptId: string | null = null
    for (const prompt of prompts) {
      if (prompt.startedAt > diff.endedAt) break
      promptId = prompt.id
    }
    if (promptId !== null && (copy.turnOfPrompt.get(promptId) ?? -1) < diff.turnIndex) copy.turnOfPrompt.set(promptId, diff.turnIndex)
  }
}

export function keptOnHostText(): string {
  const { message, detail } = sessionCloudReadText({ kind: 'sync-off' }, '')
  return detail ? `${message} ${detail}` : message
}

function diffKey(sessionId: string, turnIndex: number): string {
  return `${sessionId}\u0000${turnIndex}`
}
