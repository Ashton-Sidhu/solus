import { MemoryByteLru } from '@solus/client-core/memory-byte-lru'
import { utf8Length, type OfflineCache } from '@solus/client-core/offline-cache'
import type { SessionHistoryPage } from '@solus/contracts/session-history'
import type { HostThreads } from './thread-directory'

const MAX_MEMORY_PAGES = 32
const MAX_MEMORY_BYTES = 12 * 1024 * 1024
const MAX_MEMORY_ENTRY_BYTES = 4 * 1024 * 1024

/** Device copies use an L1 in-memory LRU for synchronous frame-0 opens backed
 * by the bounded SQLite response store. A scope change drops L1 entries and
 * ends every read and write opened by the previous account. */
export class MobileSessionCache {
  private readonly historyMemory = new MemoryByteLru<SessionHistoryPage>({
    maxEntries: MAX_MEMORY_PAGES,
    maxBytes: MAX_MEMORY_BYTES,
    maxEntryBytes: MAX_MEMORY_ENTRY_BYTES,
  })
  private readonly historyReads = new Map<string, Promise<SessionHistoryPage | null>>()
  /** History pages read from the host ahead of an open, until their copy is written. */
  private readonly historyFetches = new Map<string, Promise<SessionHistoryPage | null>>()

  constructor(private readonly storage: OfflineCache, readonly scope: () => string) {}

  private readMemory(scope: string, entryId: string): SessionHistoryPage | null {
    this.historyMemory.ensureScope(scope)
    return this.historyMemory.get(entryId) ?? null
  }

  private writeMemory(scope: string, entryId: string, page: SessionHistoryPage | null): void {
    this.historyMemory.ensureScope(scope)
    if (!page) {
      this.historyMemory.delete(entryId)
      return
    }
    this.historyMemory.set(entryId, page, utf8Length(JSON.stringify(page)))
  }

  forHost(hostId: string) {
    const scope = this.scope()
    const key = (parts: readonly string[]) => JSON.stringify(['sessions-v1', scope, ...parts])
    const id = (sessionId: string) => JSON.stringify([scope, hostId, sessionId])
    const read = async <T>(parts: string[]) => {
      const value = await this.storage.read<T>(hostId, key(parts))
      return this.scope() === scope ? value : null
    }
    const write = <T>(parts: string[], value: T) =>
      this.scope() === scope ? this.storage.write(hostId, key(parts), value) : Promise.resolve()
    const historySync = (sessionId: string) =>
      this.scope() === scope ? this.readMemory(scope, id(sessionId)) : null
    const diskHistory = (sessionId: string) => {
      const mem = historySync(sessionId)
      if (mem) return Promise.resolve(mem)
      const pending = this.historyReads.get(id(sessionId))
      if (pending) return pending
      const result = read<SessionHistoryPage>(['history-items', sessionId]).then(page => {
        if (page && this.scope() === scope) this.writeMemory(scope, id(sessionId), page)
        return page
      }).finally(() => {
        if (this.historyReads.get(id(sessionId)) === result) this.historyReads.delete(id(sessionId))
      })
      this.historyReads.set(id(sessionId), result)
      return result
    }
    const saveHistory = (sessionId: string, page: SessionHistoryPage | null) => {
      this.historyReads.delete(id(sessionId))
      if (this.scope() === scope) this.writeMemory(scope, id(sessionId), page)
      return write(['history-items', sessionId], page)
    }
    return {
      directory: () => read<HostThreads>(['directory']),
      clearDirectory: () => write(['directory'], null),
      saveDirectory: (directory: HostThreads) => {
        const pins = new Set(directory.opening?.pins.map(pin => pin.sessionId))
        const threads = directory.threads.filter((row, index) => index < 200 || pins.has(row.record.sessionId))
        return write(['directory'], {
          ...directory, revision: threads.length === directory.threads.length ? directory.revision : undefined,
          threads, unlisted: directory.unlisted?.filter(row => pins.has(row.record.sessionId)) ?? [],
        })
      },
      /** Reads which pages this device keeps for the host, so that `hasHistoryKey` answers true or false. */
      readKeys: () => this.storage.readResponseKeys(hostId),
      /** True when a page is held in memory, prefetching, or stored on disk. Undefined until keys are read. */
      hasHistoryKey: (sessionId: string) => {
        if (this.scope() === scope) {
          this.historyMemory.ensureScope(scope)
          if (this.historyMemory.has(id(sessionId))) return true
        }
        return this.historyFetches.has(id(sessionId)) ||
          this.storage.hasResponseKey(hostId, key(['history-items', sessionId]))
      },
      /** When this device wrote its page of the session; undefined when it keeps none or the keys are not read yet. */
      historySavedAt: (sessionId: string) =>
        this.storage.responseWrittenAt(hostId, key(['history-items', sessionId])),
      /** Synchronous L1 memory hit for frame-0 paint and zero-delay network dispatch. */
      historySync,
      /** The page in memory or prefetching now, else the saved page on disk. */
      history: (sessionId: string) => {
        const mem = historySync(sessionId)
        if (mem) return Promise.resolve(mem)
        return this.historyFetches.get(id(sessionId)) ?? diskHistory(sessionId)
      },
      prefetching: (sessionId: string) => this.historyFetches.has(id(sessionId)),
      /**
       * Reads the page of a session ahead of its open and saves it. One read of
       * a session at a time: a second call gets the first read. `read` gets the
       * saved page, to send the blocks it holds. `isCurrent` is false when the
       * connection the read went on is gone: its page is then not kept.
       */
      prefetchHistory: (sessionId: string, readPage: (saved: () => Promise<SessionHistoryPage | null>) => Promise<SessionHistoryPage>, isCurrent: () => boolean) => {
        const held = this.historyFetches.get(id(sessionId))
        if (held) return held
        const fetch: Promise<SessionHistoryPage | null> = readPage(() => diskHistory(sessionId)).then(async page => {
          if (!isCurrent() || this.scope() !== scope) return null
          await saveHistory(sessionId, page)
          return page
        }, () => null).finally(() => {
          if (this.historyFetches.get(id(sessionId)) === fetch) this.historyFetches.delete(id(sessionId))
        })
        this.historyFetches.set(id(sessionId), fetch)
        return fetch
      },
      saveHistory,
    }
  }
}
