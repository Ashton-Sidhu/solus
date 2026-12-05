

export type OfflineCacheKind = 'response' | 'draft'

export interface OfflineCacheEntry {
  key: string
  bytes: number
  updatedAt: number
}

export interface OfflineCacheDatabase {
  getSync?(kind: OfflineCacheKind, hostId: string, key: string): { payload: string; updatedAt: number } | null
  get(kind: OfflineCacheKind, hostId: string, key: string): Promise<{ payload: string; updatedAt: number } | null>
  put(kind: OfflineCacheKind, hostId: string, entry: OfflineCacheEntry & { payload: string }): Promise<void>
  delete(kind: OfflineCacheKind, hostId: string, keys: readonly string[]): Promise<void>
  entries(kind: OfflineCacheKind, hostId: string): Promise<OfflineCacheEntry[]>
  deleteHost(hostId: string): Promise<void>
}

export const OFFLINE_CACHE_LIMITS = {
  maxAgeMs: 30 * 24 * 60 * 60_000,
  maxRecords: 256,
  maxBytes: 32 * 1024 * 1024,
  maxRecordBytes: 4 * 1024 * 1024,
} as const

export function utf8Length(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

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

function entryMap(entries: readonly OfflineCacheEntry[]): Map<string, OfflineCacheEntry> {
  return new Map(entries.map(entry => [entry.key, entry]))
}

const FORMAT = 'v1'

export class OfflineCache {
  private readonly responseEntries = new Map<string, Map<string, OfflineCacheEntry>>()
  private readonly keyReads = new Map<string, Promise<void>>()

  hasResponseKey(hostId: string, key: string): boolean | undefined {
    return this.responseEntries.get(hostId)?.has(`${FORMAT}:${key}`)
  }

  responseWrittenAt(hostId: string, key: string): number | undefined {
    return this.responseEntries.get(hostId)?.get(`${FORMAT}:${key}`)?.updatedAt
  }

  readResponseKeys(hostId: string): Promise<void> {
    const held = this.keyReads.get(hostId)
    if (held) return held
    const read = this.database.entries('response', hostId).then(entries => {
      if (this.keyReads.get(hostId) === read && !this.responseEntries.has(hostId)) this.responseEntries.set(hostId, entryMap(entries))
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

  get supportsSyncRead(): boolean {
    return Boolean(this.database.getSync)
  }

  readWithSizeSync<T>(hostId: string, key: string): { value: T; bytes: number } | null {
    if (!this.database.getSync) return null
    try {
      const stored = `${FORMAT}:${key}`
      const record = this.database.getSync('response', hostId, stored)
      if (!record) return null
      if (record.updatedAt < this.now() - OFFLINE_CACHE_LIMITS.maxAgeMs) return null
      const bytes = this.responseEntries.get(hostId)?.get(stored)?.bytes ?? utf8Length(record.payload)
      return { value: JSON.parse(record.payload), bytes }
    } catch {
      return null
    }
  }

  async read<T>(hostId: string, key: string): Promise<T | null> {
    return this.get<T>('response', hostId, key, true)
  }

  async readWithSize<T>(hostId: string, key: string): Promise<{ value: T; bytes: number } | null> {
    try {
      const stored = `${FORMAT}:${key}`
      const record = await this.database.get('response', hostId, stored)
      if (!record) return null
      if (record.updatedAt < this.now() - OFFLINE_CACHE_LIMITS.maxAgeMs) return null
      const bytes = this.responseEntries.get(hostId)?.get(stored)?.bytes ?? utf8Length(record.payload)
      return { value: JSON.parse(record.payload) as T, bytes }
    } catch {
      return null
    }
  }

  async write<T>(hostId: string, key: string, value: T): Promise<void> {
    try {
      const payload = JSON.stringify(value)
      await this.writePayload(hostId, key, payload, utf8Length(payload))
    } catch {
    }
  }

  async writePayload(hostId: string, key: string, payload: string, bytes = utf8Length(payload)): Promise<void> {
    try {
      if (bytes > OFFLINE_CACHE_LIMITS.maxRecordBytes) return
      const stored = `${FORMAT}:${key}`
      const now = this.now()
      const entry: OfflineCacheEntry = { key: stored, bytes, updatedAt: now }
      await this.database.put('response', hostId, { ...entry, payload })
      let entries = this.responseEntries.get(hostId)
      if (!entries) {
        entries = entryMap(await this.database.entries('response', hostId))
        this.responseEntries.set(hostId, entries)
      } else {
        entries.set(stored, entry)
      }
      const cutoff = now - OFFLINE_CACHE_LIMITS.maxAgeMs
      let totalBytes = 0
      let needsPrune = entries.size > OFFLINE_CACHE_LIMITS.maxRecords
      for (const item of entries.values()) {
        totalBytes += item.bytes
        if (totalBytes > OFFLINE_CACHE_LIMITS.maxBytes || item.updatedAt < cutoff) {
          needsPrune = true
          break
        }
      }
      if (needsPrune) {
        const removed = prunedCacheKeys([...entries.values()], now)
        for (const removedKey of removed) entries.delete(removedKey)
        if (removed.length > 0) await this.database.delete('response', hostId, removed)
      }
    } catch {
    }
  }

  async readDraft<T>(hostId: string, key: string): Promise<T | null> {
    return this.get<T>('draft', hostId, key, false)
  }

  async writeDraft<T>(hostId: string, key: string, value: T | null): Promise<void> {
    const stored = `${FORMAT}:${key}`
    if (value === null) {
      await this.database.delete('draft', hostId, [stored])
      return
    }
    const payload = JSON.stringify(value)
    await this.database.put('draft', hostId, { key: stored, payload, bytes: utf8Length(payload), updatedAt: this.now() })
  }

  async forgetHost(hostId: string): Promise<void> {
    this.responseEntries.delete(hostId)
    this.keyReads.delete(hostId)
    await this.database.deleteHost(hostId).catch(() => undefined)
  }

  private async get<T>(kind: OfflineCacheKind, hostId: string, key: string, bounded: boolean): Promise<T | null> {
    try {
      const record = await this.database.get(kind, hostId, `${FORMAT}:${key}`)
      if (!record) return null
      if (bounded && record.updatedAt < this.now() - OFFLINE_CACHE_LIMITS.maxAgeMs) return null
      return JSON.parse(record.payload) as T
    } catch {
      return null
    }
  }
}

export function memoryOfflineCacheDatabase(): OfflineCacheDatabase {
  const records = new Map<string, OfflineCacheEntry & { payload: string; kind: OfflineCacheKind; hostId: string }>()
  const id = (kind: OfflineCacheKind, hostId: string, key: string) => `${kind}\u0000${hostId}\u0000${key}`
  return {
    getSync: (kind, hostId, key) => {
      const record = records.get(id(kind, hostId, key))
      return record ? { payload: record.payload, updatedAt: record.updatedAt } : null
    },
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
