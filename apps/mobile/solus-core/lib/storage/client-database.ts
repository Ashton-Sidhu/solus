import type { SQLiteDatabase } from 'expo-sqlite'
import type { OfflineCacheDatabase } from '@solus/client-core/offline-cache'

export type ClientCacheKind = 'session-shell' | 'project-favicon'

export type ClientDatabaseConnection = Pick<SQLiteDatabase, 'execSync' | 'getFirstSync' | 'getAllAsync' | 'runAsync' | 'withTransactionAsync'>

interface Change {
  readonly kind: ClientCacheKind
  readonly hostId: string
  readonly key: string | null
  readonly payload: string | null
  readonly updatedAt: number
}

export interface ClientDatabaseOptions {
  readonly open: () => ClientDatabaseConnection | null
  readonly flushDelayMs?: number
  readonly now?: () => number
  readonly setTimeoutFn?: typeof setTimeout
  readonly clearTimeoutFn?: typeof clearTimeout
}

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS client_cache (
    kind TEXT NOT NULL,
    host_id TEXT NOT NULL,
    cache_key TEXT NOT NULL,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (kind, host_id, cache_key)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS offline_cache (
    kind TEXT NOT NULL,
    host_id TEXT NOT NULL,
    cache_key TEXT NOT NULL,
    payload TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (kind, host_id, cache_key)
  ) WITHOUT ROWID;
`

const OFFLINE_SELECT = 'SELECT payload, updated_at FROM offline_cache WHERE kind = ? AND host_id = ? AND cache_key = ?'

const FLUSH_DELAY_MS = 250

export class ClientDatabase {
  private connection: ClientDatabaseConnection | null | undefined
  private queued: Change[] = []
  private readonly writing: Change[][] = []
  private flushing: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly now: () => number
  private readonly setTimeoutFn: typeof setTimeout
  private readonly clearTimeoutFn: typeof clearTimeout

  readonly offlineCache: OfflineCacheDatabase = {
    getSync: (kind, hostId, key) => {
      const connection = this.opened()
      if (!connection) return null
      try {
        const row = connection.getFirstSync<{ payload: string; updated_at: number }>(OFFLINE_SELECT, kind, hostId, key)
        return row ? { payload: row.payload, updatedAt: row.updated_at } : null
      } catch {
        return null
      }
    },
    get: async (kind, hostId, key) => {
      const row = (await this.opened()?.getAllAsync<{ payload: string; updated_at: number }>(OFFLINE_SELECT, kind, hostId, key))?.[0]
      return row ? { payload: row.payload, updatedAt: row.updated_at } : null
    },
    put: (kind, hostId, entry) => this.serial((connection) => connection.runAsync(
      `INSERT INTO offline_cache (kind, host_id, cache_key, payload, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (kind, host_id, cache_key) DO UPDATE SET payload = excluded.payload, bytes = excluded.bytes, updated_at = excluded.updated_at`,
      kind, hostId, entry.key, entry.payload, entry.bytes, entry.updatedAt,
    )),
    delete: (kind, hostId, keys) => this.serial(async (connection) => {
      for (const key of keys) await connection.runAsync('DELETE FROM offline_cache WHERE kind = ? AND host_id = ? AND cache_key = ?', kind, hostId, key)
    }),
    entries: async (kind, hostId) => {
      const rows = await this.opened()?.getAllAsync<{ cache_key: string; bytes: number; updated_at: number }>(
        'SELECT cache_key, bytes, updated_at FROM offline_cache WHERE kind = ? AND host_id = ?',
        kind, hostId,
      ) ?? []
      return rows.map(row => ({ key: row.cache_key, bytes: row.bytes, updatedAt: row.updated_at }))
    },
    deleteHost: (hostId) => this.serial((connection) => connection.runAsync('DELETE FROM offline_cache WHERE host_id = ?', hostId)),
  }

  constructor(private readonly options: ClientDatabaseOptions) {
    this.now = options.now ?? Date.now
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout
  }

  readSync(kind: ClientCacheKind, hostId: string, key: string): string | null {
    const held = this.unwritten(kind, hostId, key)
    if (held !== undefined) return held
    const connection = this.opened()
    if (!connection) return null
    try {
      return connection.getFirstSync<{ payload: string }>(
        'SELECT payload FROM client_cache WHERE kind = ? AND host_id = ? AND cache_key = ?',
        kind, hostId, key,
      )?.payload ?? null
    } catch {
      return null
    }
  }

  async read(kind: ClientCacheKind, hostId: string, key: string): Promise<string | null> {
    const held = this.unwritten(kind, hostId, key)
    if (held !== undefined) return held
    const connection = this.opened()
    if (!connection) return null
    try {
      const row = await connection.getAllAsync<{ payload: string }>(
        'SELECT payload FROM client_cache WHERE kind = ? AND host_id = ? AND cache_key = ?',
        kind, hostId, key,
      )
      return row[0]?.payload ?? null
    } catch {
      return null
    }
  }

  async list(kind: ClientCacheKind): Promise<string[]> {
    await this.flush()
    const connection = this.opened()
    if (!connection) return []
    try {
      const rows = await connection.getAllAsync<{ payload: string }>(
        'SELECT payload FROM client_cache WHERE kind = ? ORDER BY updated_at',
        kind,
      )
      return rows.map(row => row.payload)
    } catch {
      return []
    }
  }

  write(kind: ClientCacheKind, hostId: string, key: string, payload: string): void {
    this.queue({ kind, hostId, key, payload, updatedAt: this.now() })
  }

  remove(kind: ClientCacheKind, hostId: string, key: string): void {
    this.queue({ kind, hostId, key, payload: null, updatedAt: this.now() })
  }

  removeHost(kind: ClientCacheKind, hostId: string): void {
    this.queued = this.queued.filter(change => change.kind !== kind || change.hostId !== hostId)
    this.queue({ kind, hostId, key: null, payload: null, updatedAt: this.now() })
  }

  flush(): Promise<void> {
    this.clearTimeoutFn(this.timer)
    this.timer = undefined
    if (!this.queued.length) return this.flushing
    const batch = this.queued
    this.queued = []
    this.writing.push(batch)
    this.flushing = this.flushing.then(() => this.apply(batch)).finally(() => {
      const index = this.writing.indexOf(batch)
      if (index !== -1) this.writing.splice(index, 1)
    })
    return this.flushing
  }

  private queue(change: Change): void {
    if (change.key !== null) {
      this.queued = this.queued.filter(held => held.key !== change.key || held.kind !== change.kind || held.hostId !== change.hostId)
    }
    this.queued.push(change)
    if (this.timer === undefined) this.timer = this.setTimeoutFn(() => { void this.flush() }, this.options.flushDelayMs ?? FLUSH_DELAY_MS)
  }

  private serial(write: (connection: ClientDatabaseConnection) => Promise<unknown>): Promise<void> {
    const run = this.flushing.then(async () => {
      const connection = this.opened()
      if (connection) await write(connection)
    })
    this.flushing = run.catch(() => {})
    return run
  }

  private unwritten(kind: ClientCacheKind, hostId: string, key: string): string | null | undefined {
    for (const batch of [this.queued, ...[...this.writing].reverse()]) {
      for (let index = batch.length - 1; index >= 0; index--) {
        const change = batch[index]!
        if (change.kind !== kind || change.hostId !== hostId) continue
        if (change.key === null || change.key === key) return change.payload
      }
    }
    return undefined
  }

  private async apply(batch: readonly Change[]): Promise<void> {
    const connection = this.opened()
    if (!connection) return
    try {
      await connection.withTransactionAsync(async () => {
        for (const change of batch) {
          if (change.key === null) {
            await connection.runAsync('DELETE FROM client_cache WHERE kind = ? AND host_id = ?', change.kind, change.hostId)
          } else if (change.payload === null) {
            await connection.runAsync('DELETE FROM client_cache WHERE kind = ? AND host_id = ? AND cache_key = ?', change.kind, change.hostId, change.key)
          } else {
            await connection.runAsync(
              `INSERT INTO client_cache (kind, host_id, cache_key, payload, updated_at) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT (kind, host_id, cache_key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
              change.kind, change.hostId, change.key, change.payload, change.updatedAt,
            )
          }
        }
      })
    } catch {
    }
  }

  private opened(): ClientDatabaseConnection | null {
    if (this.connection !== undefined) return this.connection
    try {
      const connection = this.options.open()
      connection?.execSync(SCHEMA)
      this.connection = connection
    } catch {
      this.connection = null
    }
    return this.connection
  }
}
