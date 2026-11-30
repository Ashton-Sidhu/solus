import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync as NodeDatabaseSync } from 'node:sqlite'
import { runSqliteSchemaMigrations } from '@solus/server/db/sqlite-migrations'
import { migrationsFolder } from '@solus/server/db/migration-files'

// The test preload maps `node:sqlite` to its Bun adapter; a static import would resolve before that.
const { DatabaseSync } = await import('node:sqlite')
type DatabaseSync = NodeDatabaseSync

// WHY: Drizzle records a migration by the hash of its file's bytes. The Windows
// 0.40.0 build shipped the metrics baseline with CRLF line endings, and 0.42.0
// moved the baseline's journal time without changing its SQL. A 0.40.0
// `metrics.db` then failed the schema check under 0.42.0, the first metrics
// rollover threw, and the server crashed one minute after every start. The same
// SQL must open, and a file already applied must not run again.

const baselineSql = readFileSync(join(migrationsFolder('metrics'), '0000_baseline.sql'), 'utf8')
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
/** The journal time of the metrics baseline in 0.40.0, before 0.42.0 changed it. */
const OLD_BASELINE_TIME = 1794630620606

function withDatabase(run: (db: DatabaseSync) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'solus-migrations-'))
  const db = new DatabaseSync(join(dir, 'metrics.db'))
  try {
    run(db)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The bookkeeping a 0.40.0 Windows build left: the CRLF bytes' hash, at the old time. */
function recordAsWindows040(db: DatabaseSync): void {
  db.exec('DELETE FROM "__drizzle_migrations"')
  db.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)')
    .run(sha256(baselineSql.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')), OLD_BASELINE_TIME)
}

describe('opening a database that another build migrated', () => {
  test('a file a CRLF build migrated opens, keeps its rows, and is not migrated again', () => {
    withDatabase((db) => {
      runSqliteSchemaMigrations(db, 'metrics', 'metrics.db')
      db.exec(`INSERT INTO log_events (trace_id, span_id, occurred_at, level, name, tag, file, attrs)
        VALUES ('t', 's', 1, 'info', 'kept', 'test', 'test.ts', '{}')`)
      recordAsWindows040(db)

      expect(() => runSqliteSchemaMigrations(db, 'metrics', 'metrics.db')).not.toThrow()
      expect(db.prepare('SELECT name FROM log_events').all()).toEqual([{ name: 'kept' }])
      expect(db.prepare('SELECT COUNT(*) AS rows FROM "__drizzle_migrations"').get()).toEqual({ rows: 1 })
    })
  })

  test('a new file records the LF hash, so every build reads it the same', () => {
    withDatabase((db) => {
      runSqliteSchemaMigrations(db, 'metrics', 'metrics.db')
      expect(db.prepare('SELECT hash FROM "__drizzle_migrations"').all())
        .toEqual([{ hash: sha256(baselineSql.replaceAll('\r\n', '\n')) }])
    })
  })

  test('a file from a schema outside this history is still refused, with the file to delete', () => {
    withDatabase((db) => {
      runSqliteSchemaMigrations(db, 'metrics', 'metrics.db')
      db.exec('DELETE FROM "__drizzle_migrations"')
      db.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run(sha256('CREATE TABLE other (id INTEGER);'), OLD_BASELINE_TIME)
      expect(() => runSqliteSchemaMigrations(db, 'metrics', 'metrics.db')).toThrow('Delete metrics.db')
    })
  })
})
