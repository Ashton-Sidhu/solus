// Adapted from T3 Code apps/mobile/src/persistence/mobile-database.ts (MIT, see apps/mobile/UPSTREAM.md).

/**
 * The offline cache: this device's copy of host answers that were
 * read once (pull request data, the session directory, and session history
 * pages), so that they are still readable when the host cannot be reached and
 * paint before the host answers. The stores write each answer here and show
 * it again when a read fails.
 *
 * Two kinds of record are kept for each host:
 * - `response`: a copy of a host answer. It is bounded (30 days, 256 records,
 *   32 MiB), and an answer larger than 4 MiB is not kept, so that one large
 *   diff cannot push out every other record.
 * - `draft`: a review draft the person wrote. It is not bounded: only a
 *   submit or a discard removes it.
 *
 * The database is behind `OfflineCacheDatabase`, so the native app gives
 * the `expo-sqlite` adapter (`apps/mobile/solus-core/platform/offline-cache-sqlite.ts`),
 * desktop and web give the IndexedDB one
 * (`packages/workspace-ui/src/lib/offline-cache-indexeddb.ts`), and the tests
 * give the memory one below. Every client keeps the same bounds.
 */

export type OfflineCacheKind = 'response' | 'draft'

/** One stored record, without its payload: what the bounds read. */
export interface OfflineCacheEntry {
  key: string
  bytes: number
  updatedAt: number
}

export interface OfflineCacheDatabase {
  get(kind: OfflineCacheKind, hostId: string, key: string): Promise<{ payload: string; updatedAt: number } | null>
  put(kind: OfflineCacheKind, hostId: string, entry: OfflineCacheEntry & { payload: string }): Promise<void>
  delete(kind: OfflineCacheKind, hostId: string, keys: readonly string[]): Promise<void>
  /** Every record of one kind for one host, in no fixed order. */
  entries(kind: OfflineCacheKind, hostId: string): Promise<OfflineCacheEntry[]>
  /** Every record of every kind for one host. */
  deleteHost(hostId: string): Promise<void>
}

export const OFFLINE_CACHE_LIMITS = {
  maxAgeMs: 30 * 24 * 60 * 60_000,
  maxRecords: 256,
  maxBytes: 32 * 1024 * 1024,
  maxRecordBytes: 4 * 1024 * 1024,
} as const

/** The UTF-8 size of a string, as SQLite stores the payload. */
export function utf8Length(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      // A surrogate pair is one code point of four bytes.
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

/**
 * The response records to remove: newest first, a record stays while it is
 * younger than the age limit, within the record limit, and within the byte
 * limit counted from the newest record.
 */
export function prunedCacheKeys(entries: readonly OfflineCacheEntry[], now: number, limits = OFFLINE_CACHE_LIMITS): string[] {
  const newestFirst = [...entries].sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key))
  const removed: string[] = []
  let total = 0
  newestFirst.forEach((entry, index) => {
    total += entry.bytes
    if (index >= limits.maxRecords || total > limits.maxBytes || entry.updatedAt < now - limits.maxAgeMs) removed.push(entry.key)
  })
  return removed
}

function keyTimes(entries: readonly OfflineCacheEntry[]): Map<string, number> {
  return new Map(entries.map(entry => [entry.key, entry.updatedAt]))
}

/** Changing the stored shape changes this, so an old record is not read as a new one. */
const FORMAT = 'v1'

export class OfflineCache {
  // Pruning already reads these keys. A caller can start its host request at
  // once on a likely miss, while an independent disk read still verifies it.
  // Each key has the time its record was written.
  private readonly responseKeys = new Map<string, Map<string, number>>()
  private readonly keyReads = new Map<string, Promise<void>>()

  /** Undefined until `readResponseKeys` or a write read the keys of the host. */
  hasResponseKey(hostId: string, key: string): boolean | undefined {
    return this.responseKeys.get(hostId)?.has(`${FORMAT}:${key}`)
  }

  /** When the kept answer was written; undefined when there is none or the keys are not read yet. */
  responseWrittenAt(hostId: string, key: string): number | undefined {
    return this.responseKeys.get(hostId)?.get(`${FORMAT}:${key}`)
  }

  /** Reads the keys of a host once, so that `hasResponseKey` answers true or false. */
  readResponseKeys(hostId: string): Promise<void> {
    const held = this.keyReads.get(hostId)
    if (held) return held
    const read = this.database.entries('response', hostId).then(entries => {
      // A write read the keys after this read started; its keys are newer.
      if (this.keyReads.get(hostId) === read && !this.responseKeys.has(hostId)) this.responseKeys.set(hostId, keyTimes(entries))
    }, () => {
      if (this.keyReads.get(hostId) === read) this.keyReads.delete(hostId)
    })
    this.keyReads.set(hostId, read)
    return read
  }

  constructor(
    private readonly database: OfflineCacheDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  /** A kept answer, or null when there is none, it is too old, or it cannot be read. */
  async read<T>(hostId: string, key: string): Promise<T | null> {
    return this.get<T>('response', hostId, key, true)
  }

  /** Keeps an answer, then removes what is over the bounds. A failure only
   *  loses the copy: the cache never fails a read or a command. */
  async write<T>(hostId: string, key: string, value: T): Promise<void> {
    try {
      const payload = JSON.stringify(value)
      const bytes = utf8Length(payload)
      if (bytes > OFFLINE_CACHE_LIMITS.maxRecordBytes) return
      await this.database.put('response', hostId, { key: `${FORMAT}:${key}`, payload, bytes, updatedAt: this.now() })
      const entries = await this.database.entries('response', hostId)
      const removed = prunedCacheKeys(entries, this.now())
      const keys = keyTimes(entries)
      for (const key of removed) keys.delete(key)
      this.responseKeys.set(hostId, keys)
      if (removed.length > 0) await this.database.delete('response', hostId, removed)
    } catch {
      // A copy that is not kept is only a copy that is not kept.
    }
  }

  async readDraft<T>(hostId: string, key: string): Promise<T | null> {
    return this.get<T>('draft', hostId, key, false)
  }

  /** A draft is kept whole or removed; `null` removes it. */
  async writeDraft<T>(hostId: string, key: string, value: T | null): Promise<void> {
    const stored = `${FORMAT}:${key}`
    if (value === null) {
      await this.database.delete('draft', hostId, [stored])
      return
    }
    const payload = JSON.stringify(value)
    await this.database.put('draft', hostId, { key: stored, payload, bytes: utf8Length(payload), updatedAt: this.now() })
  }

  /** Everything this device kept for a host leaves with it. */
  async forgetHost(hostId: string): Promise<void> {
    this.responseKeys.delete(hostId)
    this.keyReads.delete(hostId)
    await this.database.deleteHost(hostId).catch(() => undefined)
  }

  private async get<T>(kind: OfflineCacheKind, hostId: string, key: string, bounded: boolean): Promise<T | null> {
    try {
      const record = await this.database.get(kind, hostId, `${FORMAT}:${key}`)
      if (!record) return null
      if (bounded && record.updatedAt < this.now() - OFFLINE_CACHE_LIMITS.maxAgeMs) return null
      // SAFETY: this device wrote the payload from a `T` under the same format
      // version and key, so the parsed value has that shape.
      return JSON.parse(record.payload) as T
    } catch {
      return null
    }
  }
}

/** The database in memory: for tests, and for a build with no SQLite adapter. */
export function memoryOfflineCacheDatabase(): OfflineCacheDatabase {
  const records = new Map<string, OfflineCacheEntry & { payload: string; kind: OfflineCacheKind; hostId: string }>()
  const id = (kind: OfflineCacheKind, hostId: string, key: string) => `${kind}\u0000${hostId}\u0000${key}`
  return {
    get: async (kind, hostId, key) => {
      const record = records.get(id(kind, hostId, key))
      return record ? { payload: record.payload, updatedAt: record.updatedAt } : null
    },
    put: async (kind, hostId, entry) => { records.set(id(kind, hostId, entry.key), { ...entry, kind, hostId }) },
    delete: async (kind, hostId, keys) => { for (const key of keys) records.delete(id(kind, hostId, key)) },
    entries: async (kind, hostId) => Array.from(records.values())
      .filter((record) => record.kind === kind && record.hostId === hostId)
      .map(({ key, bytes, updatedAt }) => ({ key, bytes, updatedAt })),
    deleteHost: async (hostId) => {
      for (const [key, record] of records) if (record.hostId === hostId) records.delete(key)
    },
  }
}
