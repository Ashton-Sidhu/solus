import { MemoryByteLru } from '@solus/client-core/memory-byte-lru'
import { utf8Length, type OfflineCache } from '@solus/client-core/offline-cache'
import type { SessionHistoryPage } from '@solus/contracts/session-history'

const MAX_MEMORY_PAGES = 72
const MAX_MEMORY_BYTES = 24 * 1024 * 1024
const MAX_MEMORY_ENTRY_BYTES = 4 * 1024 * 1024
const HYDRATE_MEMORY_PAGES = 36

export interface PrefetchMatch {
  readonly provider?: string
  readonly projectPath?: string
  readonly turnLimit?: number
}

interface ActivePrefetch {
  readonly promise: Promise<SessionHistoryPage | null>
  readonly match?: PrefetchMatch
}

export class MobileSessionCache {
  private readonly historyMemory = new MemoryByteLru<SessionHistoryPage>({
    maxEntries: MAX_MEMORY_PAGES,
    maxBytes: MAX_MEMORY_BYTES,
    maxEntryBytes: MAX_MEMORY_ENTRY_BYTES,
  })
  private readonly hosts = new Map<string, symbol>()
  private readonly deferred = new Map<string, SessionHistoryPage>()
  private readonly serializedBytes = new WeakMap<SessionHistoryPage, number>()
  private readonly historyReads = new Map<string, Promise<SessionHistoryPage | null>>()
  private readonly historyFetches = new Map<string, ActivePrefetch>()

  constructor(
    private readonly storage: OfflineCache,
    readonly scope: () => string,
    readonly waitForIdle?: () => Promise<void> | undefined,
  ) {}

  pageBytes(page: SessionHistoryPage): number | undefined {
    return this.serializedBytes.get(page)
  }

  private readMemory(scope: string, entryId: string): SessionHistoryPage | null {
    this.historyMemory.ensureScope(scope)
    return this.deferred.get(entryId) ?? this.historyMemory.get(entryId) ?? null
  }

  private writeMemory(scope: string, entryId: string, page: SessionHistoryPage | null, knownBytes?: number): void {
    this.historyMemory.ensureScope(scope)
    if (!page) {
      this.historyMemory.delete(entryId)
      return
    }
    const bytes = knownBytes ?? this.serializedBytes.get(page) ?? utf8Length(JSON.stringify(page))
    this.serializedBytes.set(page, bytes)
    if (!this.historyMemory.set(entryId, page, bytes)) this.historyMemory.delete(entryId)
  }

  reset(): void {
    this.hosts.clear()
    this.historyMemory.clear()
    this.historyReads.clear()
    this.historyFetches.clear()
    this.deferred.clear()
  }

  forgetHost(hostId: string): void {
    this.hosts.delete(hostId)
    const prefix = `[${JSON.stringify(hostId)},`
    this.historyMemory.deleteMatching((_, key) => key.startsWith(prefix))
    for (const pending of [this.historyReads, this.historyFetches, this.deferred]) {
      for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key)
    }
  }

  forHost(hostId: string) {
    const scope = this.scope()
    const host = this.hosts.get(hostId) ?? Symbol()
    this.hosts.set(hostId, host)
    const current = () => this.hosts.get(hostId) === host && this.scope() === scope
    const key = (parts: readonly string[]) => JSON.stringify(['sessions-v1', scope, ...parts])
    const id = (sessionId: string) => JSON.stringify([hostId, scope, sessionId])
    const write = <T>(parts: string[], value: T) =>
      current() ? this.storage.write(hostId, key(parts), value) : Promise.resolve()
    const memoryPage = (sessionId: string) => current() ? this.readMemory(scope, id(sessionId)) : null
    const olderKey = (sessionId: string, revision: string, cursor: string) => ['older-turns', sessionId, revision, cursor]
    const olderEntry = (parts: readonly string[]) => JSON.stringify([hostId, scope, ...parts])
    const savedOlder = async (parts: readonly string[]) => {
      const memory = current() && this.readMemory(scope, olderEntry(parts))
      if (memory) return memory
      if (this.storage.hasResponseKey(hostId, key(parts)) === false) return null
      const saved = await this.storage.readWithSize<SessionHistoryPage>(hostId, key(parts))
      if (!saved || !current()) return null
      this.writeMemory(scope, olderEntry(parts), saved.value, saved.bytes)
      return saved.value
    }
    const diskHistory = (sessionId: string) => {
      if (!current()) return Promise.resolve(null)
      const mem = memoryPage(sessionId)
      if (mem) return Promise.resolve(mem)
      const pending = this.historyReads.get(id(sessionId))
      if (pending) return pending
      if (this.storage.hasResponseKey(hostId, key(['history-items', sessionId])) === false) return Promise.resolve(null)
      const result = this.storage.readWithSize<SessionHistoryPage | null>(hostId, key(['history-items', sessionId])).then(async readResult => {
        if (this.historyReads.get(id(sessionId)) !== result) return memoryPage(sessionId)
        if (!readResult?.value || !current()) return null
        const page = readResult.value
        if (page.before && page.historyRevision) {
          await savedOlder(olderKey(sessionId, page.historyRevision, page.before)).catch(() => null)
          if (this.historyReads.get(id(sessionId)) !== result) return memoryPage(sessionId)
          if (!current()) return null
        }
        this.writeMemory(scope, id(sessionId), page, readResult.bytes)
        return page
      }).finally(() => {
        if (this.historyReads.get(id(sessionId)) === result) this.historyReads.delete(id(sessionId))
      })
      this.historyReads.set(id(sessionId), result)
      return result
    }
    const persistHistory = async (sessionId: string, page: SessionHistoryPage | null): Promise<void> => {
      if (!current()) return
      const entryId = id(sessionId)
      this.historyReads.delete(entryId)
      this.deferred.delete(entryId)
      if (!page) {
        this.writeMemory(scope, id(sessionId), null)
        return write(['history-items', sessionId], null)
      }
      const idle = this.waitForIdle?.()
      if (idle) {
        this.deferred.set(entryId, page)
        await idle
        if (this.deferred.get(entryId) !== page) return
        this.deferred.delete(entryId)
        if (!current()) return
      }
      const payload = JSON.stringify(page)
      const bytes = utf8Length(payload)
      this.writeMemory(scope, id(sessionId), page, bytes)
      return this.storage.writePayload(hostId, key(['history-items', sessionId]), payload, bytes)
    }
    const saveHistory = (sessionId: string, page: SessionHistoryPage | null) => {
      if (!current()) return Promise.resolve()
      this.historyFetches.delete(id(sessionId))
      return persistHistory(sessionId, page)
    }
    return {
      readKeys: () => this.storage.readResponseKeys(hostId),
      hasHistoryKey: (sessionId: string) => {
        if (!current()) return false
        this.historyMemory.ensureScope(scope)
        if (this.deferred.has(id(sessionId)) || this.historyMemory.has(id(sessionId))) return true
        return this.historyFetches.has(id(sessionId)) ||
          this.storage.hasResponseKey(hostId, key(['history-items', sessionId]))
      },
      historySavedAt: (sessionId: string) =>
        this.storage.responseWrittenAt(hostId, key(['history-items', sessionId])),
      memoryPage,
      /** The page before `page`, when a read of `page` from this device also brought it to memory. */
      memoryOlderPage: (sessionId: string, page: SessionHistoryPage) => current() && page.before && page.historyRevision
        ? this.readMemory(scope, olderEntry(olderKey(sessionId, page.historyRevision, page.before)))
        : null,
      warmMemory: diskHistory,
      hydrateMemory: async (sessionIds: readonly string[]) => {
        await this.storage.readResponseKeys(hostId)
        if (!current()) return
        let loaded = 0
        for (const sessionId of sessionIds) {
          if (loaded >= HYDRATE_MEMORY_PAGES || !current()) break
          if (memoryPage(sessionId)) {
            loaded++
            continue
          }
          if (this.storage.hasResponseKey(hostId, key(['history-items', sessionId])) !== true) continue
          const idle = this.waitForIdle?.()
          if (idle) await idle
          await diskHistory(sessionId).catch(() => null)
          loaded++
          if (loaded % 2 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0))
        }
      },
      history: (sessionId: string) => {
        if (!current()) return Promise.resolve(null)
        const mem = memoryPage(sessionId)
        if (mem) return Promise.resolve(mem)
        return this.historyFetches.get(id(sessionId))?.promise ?? diskHistory(sessionId)
      },
      prefetching: (sessionId: string) => this.historyFetches.has(id(sessionId)),
      inFlightPrefetch: (sessionId: string, match: PrefetchMatch): Promise<SessionHistoryPage | null> | null => {
        const active = this.historyFetches.get(id(sessionId))
        if (!active?.match) return null
        if (active.match.provider !== match.provider || active.match.projectPath !== match.projectPath || active.match.turnLimit !== match.turnLimit) return null
        return active.promise
      },
      prefetchHistory: (
        sessionId: string,
        readPage: (saved: () => Promise<SessionHistoryPage | null>) => Promise<SessionHistoryPage>,
        isCurrent: () => boolean,
        match?: PrefetchMatch,
      ) => {
        if (!current()) return Promise.resolve(null)
        const held = this.historyFetches.get(id(sessionId))
        if (held) return held.promise
        const entry: ActivePrefetch = {
          match,
          promise: readPage(() => diskHistory(sessionId)).then(page => {
            if (!isCurrent() || !current() || this.historyFetches.get(id(sessionId)) !== entry) return null
            void persistHistory(sessionId, page).catch(() => {})
            return page
          }, () => null).finally(() => {
            if (this.historyFetches.get(id(sessionId)) === entry) this.historyFetches.delete(id(sessionId))
          }),
        }
        this.historyFetches.set(id(sessionId), entry)
        return entry.promise
      },
      olderPage: async (
        sessionId: string, revision: string | undefined, cursor: string,
        load: () => Promise<SessionHistoryPage | null>, active: () => boolean,
      ) => {
        if (!revision) return load()
        const parts = olderKey(sessionId, revision, cursor)
        const saved = await savedOlder(parts)
        if (!current() || !active()) return null
        if (saved) return saved
        const page = await load()
        if (page && active() && current()) {
          const payload = JSON.stringify(page)
          const bytes = utf8Length(payload)
          this.writeMemory(scope, olderEntry(parts), page, bytes)
          void this.storage.writePayload(hostId, key(parts), payload, bytes)
        }
        return page
      },
      saveHistory,
    }
  }
}
