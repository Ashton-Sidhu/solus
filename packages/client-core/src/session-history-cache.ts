import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { MemoryByteLru } from './memory-byte-lru'
import { utf8Length, type OfflineCache } from './offline-cache'

const MAX_MEMORY_ENTRIES = 96
const MAX_MEMORY_BYTES = 24 * 1024 * 1024
const MAX_ENTRY_BYTES = 4 * 1024 * 1024
export const SESSION_HISTORY_CACHE_WAIT_MS = 12

export type HistoryCacheKeyRequest = Pick<
  SessionHistoryPageRequest,
  'sessionId' | 'provider' | 'turnLimit' | 'before' | 'throughEntryId' | 'find' | 'deferArtifactHtml' | 'deferArtifactUpdates' | 'replyLayout' | 'promptFiles' | 'turnItems'
>

export type CachedHistorySource = SessionHistoryPage | (() => Promise<SessionHistoryPage | null>)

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

function storageKey(request: HistoryCacheKeyRequest): string {
  return JSON.stringify([
    request.deferArtifactUpdates ? 'history-page-v2' : 'history-page-v1',
    'local',
    request.sessionId,
    request.provider,
    request.turnLimit,
    !!request.deferArtifactHtml,
    !!request.replyLayout,
    !!request.promptFiles,
    !!request.turnItems,
  ])
}

function memoryKey(serverId: string, request: HistoryCacheKeyRequest): string {
  return `${serverId}\u0000${storageKey(request)}`
}

export class SessionHistoryCache implements HostHistoryCache {
  private readonly memory = new MemoryByteLru<MemoryEntry>({
    maxEntries: MAX_MEMORY_ENTRIES,
    maxBytes: MAX_MEMORY_BYTES,
    maxEntryBytes: MAX_ENTRY_BYTES,
  })
  private readonly diskReads = new Map<string, Promise<SessionHistoryPage | null>>()
  private storage: OfflineCache | null = null

  constructor(private readonly now: () => number = Date.now) {}

  attachStorage(storage: OfflineCache): void {
    this.storage = storage
  }

  getSync(serverId: string, request: HistoryCacheKeyRequest): SessionHistoryPage | null {
    if (!serverId || !isCacheableRequest(request)) return null
    return this.memory.get(memoryKey(serverId, request))?.page ?? null
  }

  private savedKey(serverId: string, request: HistoryCacheKeyRequest): string {
    const key = storageKey(request)
    if (request.deferArtifactUpdates && this.storage?.hasResponseKey(serverId, key) === false) {
      const legacy = storageKey({ ...request, deferArtifactUpdates: false })
      if (this.storage.hasResponseKey(serverId, legacy)) return legacy
    }
    return key
  }

  async read(serverId: string, request: HistoryCacheKeyRequest): Promise<SessionHistoryPage | null> {
    if (!serverId || !isCacheableRequest(request)) return null
    const mem = this.getSync(serverId, request)
    if (mem) return mem
    if (!this.storage) return null
    const key = memoryKey(serverId, request)
    const inflight = this.diskReads.get(key)
    if (inflight) return inflight
    const diskKey = this.savedKey(serverId, request)
    const read = this.storage.readWithSize<SessionHistoryPage>(serverId, diskKey).then((stored) => {
      if (!stored) return null
      const { value: page, bytes } = stored
      this.writeMemory(serverId, request, page, bytes, this.storage?.responseWrittenAt(serverId, diskKey) ?? this.now())
      return page
    }, () => null).finally(() => {
      if (this.diskReads.get(key) === read) this.diskReads.delete(key)
    })
    this.diskReads.set(key, read)
    return read
  }

  write(serverId: string, request: HistoryCacheKeyRequest, page: SessionHistoryPage): void {
    if (!serverId || !isCacheableRequest(request) || page.messages.length === 0) return
    const savedAt = this.now()
    const saved = this.memory.peek(memoryKey(serverId, request))
    if (saved?.page === page) {
      saved.savedAt = savedAt
      return
    }
    const payload = JSON.stringify(page)
    const bytes = utf8Length(payload)
    if (!this.writeMemory(serverId, request, page, bytes, savedAt)) return
    if (this.storage) {
      void this.storage.writePayload(serverId, storageKey(request), payload, bytes)
    }
  }

  savedAt(serverId: string, request: HistoryCacheKeyRequest): number | undefined {
    if (!serverId || !isCacheableRequest(request)) return undefined
    const mem = this.memory.peek(memoryKey(serverId, request))
    if (mem) return mem.savedAt
    return this.storage?.responseWrittenAt(serverId, this.savedKey(serverId, request))
  }

  async readKeys(serverId: string): Promise<void> {
    await this.storage?.readResponseKeys(serverId)
  }

  async hydrateMemory(
    serverId: string,
    requests: readonly HistoryCacheKeyRequest[],
    limit = 20,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    if (!serverId || !this.storage || !requests.length) return
    await this.storage.readResponseKeys(serverId)
    if (!isCurrent()) return
    let loaded = 0
    for (const request of requests) {
      if (loaded >= limit || !isCurrent()) break
      if (!isCacheableRequest(request)) continue
      if (this.getSync(serverId, request)) {
        loaded++
        continue
      }
      if (this.storage.hasResponseKey(serverId, this.savedKey(serverId, request)) !== true) continue
      await this.read(serverId, request).catch(() => null)
      loaded++
      if (loaded % 2 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  cacheSource(serverId: string, request: HistoryCacheKeyRequest): CachedHistorySource | undefined {
    if (!serverId || !isCacheableRequest(request)) return undefined
    const mem = this.getSync(serverId, request)
    if (mem) return mem
    if (!this.storage) return undefined
    if (this.storage.hasResponseKey(serverId, this.savedKey(serverId, request)) === false) return undefined
    return () => this.read(serverId, request)
  }

  forgetHost(serverId: string): void {
    this.memory.deleteMatching((entry) => entry.serverId === serverId)
    this.diskReads.clear()
    void this.storage?.forgetHost(serverId)
  }

  clearMemory(): void {
    this.memory.clear()
    this.diskReads.clear()
  }

  private writeMemory(
    serverId: string,
    request: HistoryCacheKeyRequest,
    page: SessionHistoryPage,
    bytes: number,
    savedAt: number,
  ): boolean {
    return this.memory.set(
      memoryKey(serverId, request),
      { serverId, sessionId: request.sessionId, page, savedAt },
      bytes,
    )
  }
}

export const sessionHistoryCache = new SessionHistoryCache()
