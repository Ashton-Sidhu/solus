import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { MemoryByteLru } from './memory-byte-lru'
import { utf8Length, type OfflineCache } from './offline-cache'

const MAX_MEMORY_ENTRIES = 64
const MAX_MEMORY_BYTES = 16 * 1024 * 1024
const MAX_ENTRY_BYTES = 4 * 1024 * 1024
/** Bound how long an IndexedDB lookup may wait before sending the host request. */
export const SESSION_HISTORY_CACHE_WAIT_MS = 25

export type HistoryCacheKeyRequest = Pick<
  SessionHistoryPageRequest,
  'sessionId' | 'provider' | 'turnLimit' | 'before' | 'throughEntryId' | 'find' | 'deferArtifactHtml' | 'replyLayout' | 'promptFiles' | 'turnItems'
>

export type CachedHistorySource = SessionHistoryPage | (() => Promise<SessionHistoryPage | null>)

/** Shared host-scoped history cache contract implemented across desktop, web, and warmer utilities. */
export interface HostHistoryCache {
  getSync(serverId: string, request: HistoryCacheKeyRequest): SessionHistoryPage | null
  read(serverId: string, request: HistoryCacheKeyRequest): Promise<SessionHistoryPage | null>
  write(serverId: string, request: HistoryCacheKeyRequest, page: SessionHistoryPage): void
  savedAt(serverId: string, request: HistoryCacheKeyRequest): number | undefined
  readKeys(serverId: string): Promise<void>
  cacheSource(serverId: string, request: HistoryCacheKeyRequest): CachedHistorySource | undefined
}

interface MemoryEntry {
  serverId: string
  sessionId: string
  page: SessionHistoryPage
  savedAt: number
}

function isCacheableRequest(request: HistoryCacheKeyRequest): boolean {
  return !request.before && !request.throughEntryId && !request.find
}

function storageKey(scope: string, request: HistoryCacheKeyRequest): string {
  return JSON.stringify([
    'history-page-v1',
    scope,
    request.sessionId,
    request.provider,
    request.turnLimit,
    !!request.deferArtifactHtml,
    !!request.replyLayout,
    !!request.promptFiles,
    !!request.turnItems,
  ])
}

function memoryKey(scope: string, serverId: string, request: HistoryCacheKeyRequest): string {
  return `${serverId}\u0000${storageKey(scope, request)}`
}

/**
 * Client-side cache of first session history pages, shared across desktop and
 * web for local, remote, and cloud hosts.
 *
 * L1 is a bounded in-memory LRU for synchronous frame-0 paint when reopening or
 * switching to a recently seen or warmed session. L2 is an optional persistent
 * `OfflineCache` (IndexedDB on desktop/web) so reloads and revisits supply
 * `knownHistoryBlocks` and transfer only changed blocks over the wire.
 */
export class SessionHistoryCache implements HostHistoryCache {
  private readonly memory = new MemoryByteLru<MemoryEntry>({
    maxEntries: MAX_MEMORY_ENTRIES,
    maxBytes: MAX_MEMORY_BYTES,
    maxEntryBytes: MAX_ENTRY_BYTES,
  })
  private readonly diskReads = new Map<string, Promise<SessionHistoryPage | null>>()
  private scope = 'local'
  private storage: OfflineCache | null = null

  constructor(private readonly now: () => number = Date.now) {
    this.memory.ensureScope(this.scope)
  }

  /** Attach persistent device storage once at client startup. */
  attachStorage(storage: OfflineCache): void {
    this.storage = storage
  }

  /** Change the active account/user scope; drops L1 entries from the prior scope. */
  setScope(scope: string): void {
    if (this.scope === scope) return
    this.scope = scope
    this.memory.ensureScope(scope)
    this.diskReads.clear()
  }

  /** Synchronous L1 lookup for instant frame-0 paint. */
  getSync(serverId: string, request: HistoryCacheKeyRequest): SessionHistoryPage | null {
    if (!serverId || !isCacheableRequest(request)) return null
    return this.memory.get(memoryKey(this.scope, serverId, request))?.page ?? null
  }

  /** Read L1 first, then L2 persistent storage, promoting L2 hits into L1. */
  async read(serverId: string, request: HistoryCacheKeyRequest): Promise<SessionHistoryPage | null> {
    if (!serverId || !isCacheableRequest(request)) return null
    const mem = this.getSync(serverId, request)
    if (mem) return mem
    if (!this.storage) return null
    const activeScope = this.scope
    const key = memoryKey(activeScope, serverId, request)
    const inflight = this.diskReads.get(key)
    if (inflight) return inflight
    const diskKey = storageKey(activeScope, request)
    const read = this.storage.read<SessionHistoryPage>(serverId, diskKey).then((page) => {
      if (!page || this.scope !== activeScope) return null
      this.writeMemory(activeScope, serverId, request, page, this.storage?.responseWrittenAt(serverId, diskKey) ?? this.now())
      return page
    }, () => null).finally(() => {
      if (this.diskReads.get(key) === read) this.diskReads.delete(key)
    })
    this.diskReads.set(key, read)
    return read
  }

  /** Save a first page into L1 synchronously and L2 asynchronously. */
  write(serverId: string, request: HistoryCacheKeyRequest, page: SessionHistoryPage): void {
    if (!serverId || !isCacheableRequest(request) || page.messages.length === 0) return
    const savedAt = this.now()
    const activeScope = this.scope
    if (!this.writeMemory(activeScope, serverId, request, page, savedAt)) return
    if (this.storage) {
      void this.storage.write(serverId, storageKey(activeScope, request), page)
    }
  }

  /** When this page was last cached in L1 or L2 (undefined if never cached or keys not read). */
  savedAt(serverId: string, request: HistoryCacheKeyRequest): number | undefined {
    if (!serverId || !isCacheableRequest(request)) return undefined
    const mem = this.memory.peek(memoryKey(this.scope, serverId, request))
    if (mem) return mem.savedAt
    return this.storage?.responseWrittenAt(serverId, storageKey(this.scope, request))
  }

  /** Load L2 response key timestamps for a host so warming can skip already-fresh sessions. */
  async readKeys(serverId: string): Promise<void> {
    await this.storage?.readResponseKeys(serverId)
  }

  /**
   * Return the fastest cache source for `loadSessionHistoryPage`:
   * - L1 memory hit: the `SessionHistoryPage` directly (0 awaits before network send)
   * - Known miss (no L2 storage or L2 key absent): `undefined` (0 awaits)
   * - Potential L2 hit: async reader function bounded by `SESSION_HISTORY_CACHE_WAIT_MS`
   */
  cacheSource(serverId: string, request: HistoryCacheKeyRequest): CachedHistorySource | undefined {
    if (!serverId || !isCacheableRequest(request)) return undefined
    const mem = this.getSync(serverId, request)
    if (mem) return mem
    if (!this.storage) return undefined
    if (this.storage.hasResponseKey(serverId, storageKey(this.scope, request)) === false) return undefined
    return () => this.read(serverId, request)
  }

  /** Remove all cached entries for a forgotten or removed host. */
  forgetHost(serverId: string): void {
    this.memory.deleteMatching((entry) => entry.serverId === serverId)
    this.diskReads.clear()
    void this.storage?.forgetHost(serverId)
  }

  /** Clear in-memory entries (used on scope change and in tests). */
  clearMemory(): void {
    this.memory.clear()
    this.diskReads.clear()
  }

  private writeMemory(
    scope: string,
    serverId: string,
    request: HistoryCacheKeyRequest,
    page: SessionHistoryPage,
    savedAt: number,
  ): boolean {
    const bytes = utf8Length(JSON.stringify(page))
    return this.memory.set(
      memoryKey(scope, serverId, request),
      { serverId, sessionId: request.sessionId, page, savedAt },
      bytes,
    )
  }
}

export const sessionHistoryCache = new SessionHistoryCache()
