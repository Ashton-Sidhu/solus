import { openDatabaseAsync, openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite'
import type { OfflineCacheDatabase } from '@solus/client-core/offline-cache'

export function sqliteOfflineCacheDatabase(name = 'solus-pull-requests.db'): OfflineCacheDatabase {
  let opened: Promise<SQLiteDatabase> | null = null
  let syncDb: SQLiteDatabase | null | undefined
  const openSync = () => {
    if (syncDb !== undefined) return syncDb
    try {
      syncDb = openDatabaseSync ? openDatabaseSync(name) : null
    } catch {
      syncDb = null
    }
    return syncDb
  }
  const open = async () => {
    const db = await openDatabaseAsync(name)
    const schema = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version')
    const hasTable = (schema?.user_version ?? 0) >= 1
      ? await db.getFirstAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pull_request_cache'")
      : null
    if (!hasTable) {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS pull_request_cache (
          host_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          cache_key TEXT NOT NULL,
          payload TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (host_id, kind, cache_key)
        ) WITHOUT ROWID;
        PRAGMA user_version = 1;
      `)
    }
    return db
  }
  const database = () => {
    if (opened) return opened
    const attempt = open()
    opened = attempt
    attempt.then(undefined, () => { if (opened === attempt) opened = null })
    return attempt
  }
  return {
    getSync: (kind, hostId, key) => {
      const db = openSync()
      if (!db) return null
      try {
        const row = db.getFirstSync<{ payload: string; updated_at: number }>(
          'SELECT payload, updated_at FROM pull_request_cache WHERE host_id = ? AND kind = ? AND cache_key = ?',
          hostId, kind, key,
        )
        return row ? { payload: row.payload, updatedAt: row.updated_at } : null
      } catch {
        return null
      }
    },
    get: async (kind, hostId, key) => {
      const row = await (await database()).getFirstAsync<{ payload: string; updated_at: number }>(
        'SELECT payload, updated_at FROM pull_request_cache WHERE host_id = ? AND kind = ? AND cache_key = ?',
        hostId, kind, key,
      )
      return row ? { payload: row.payload, updatedAt: row.updated_at } : null
    },
    put: async (kind, hostId, entry) => {
      await (await database()).runAsync(
        `INSERT INTO pull_request_cache (host_id, kind, cache_key, payload, bytes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (host_id, kind, cache_key) DO UPDATE SET
           payload = excluded.payload, bytes = excluded.bytes, updated_at = excluded.updated_at`,
        hostId, kind, entry.key, entry.payload, entry.bytes, entry.updatedAt,
      )
    },
    delete: async (kind, hostId, keys) => {
      const db = await database()
      for (const key of keys) {
        await db.runAsync('DELETE FROM pull_request_cache WHERE host_id = ? AND kind = ? AND cache_key = ?', hostId, kind, key)
      }
    },
    entries: async (kind, hostId) => {
      const rows = await (await database()).getAllAsync<{ cache_key: string; bytes: number; updated_at: number }>(
        'SELECT cache_key, bytes, updated_at FROM pull_request_cache WHERE host_id = ? AND kind = ?',
        hostId, kind,
      )
      return rows.map((row) => ({ key: row.cache_key, bytes: row.bytes, updatedAt: row.updated_at }))
    },
    deleteHost: async (hostId) => {
      await (await database()).runAsync('DELETE FROM pull_request_cache WHERE host_id = ?', hostId)
    },
  }
}
