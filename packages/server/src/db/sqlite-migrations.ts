import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { migrationsFolder, type MigrationSchema } from './migration-files'

/** Drizzle's breakpoint marker: `readMigrationFiles` splits a file on it, so joining on it gives the file back. */
const STATEMENT_BREAKPOINT = '--> statement-breakpoint'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/**
 * The hashes one migration file may have been recorded under. Drizzle hashes the
 * file's bytes, so a build whose checkout had CRLF line endings recorded another
 * hash for the same SQL (a Windows 0.40.0 `metrics.db` holds one). The first is
 * the LF hash, the one this host records.
 */
function migrationHashes(sql: string[]): [string, ...string[]] {
  const lf = sql.join(STATEMENT_BREAKPOINT).replaceAll('\r\n', '\n')
  return [sha256(lf), sha256(lf.replaceAll('\n', '\r\n'))]
}

/**
 * Apply a database's SQLite migrations to an open connection, synchronously.
 *
 * One bookkeeping row per applied file, as `drizzle-orm/sqlite-proxy/migrator`
 * keeps, run inline so the file is fully migrated the moment `getDb()` returns,
 * and a synchronous caller never sees half a schema. A file is due when its SQL
 * is not recorded yet, whatever its line endings were. The journal time only
 * orders the files: a release that changed a file's time but not its SQL
 * (0.42.0 did, for the metrics baseline) must not apply it twice.
 *
 * A file whose applied rows this folder does not know was made by a schema
 * that is not in this history (docs/database-schema.md) and cannot be opened;
 * the error names the file to delete.
 */
export function runSqliteSchemaMigrations(db: DatabaseSync, schema: MigrationSchema, fileName: string): void {
  const migrations = readMigrationFiles({ migrationsFolder: migrationsFolder(schema) })
    .map((migration) => ({ ...migration, hashes: migrationHashes(migration.sql) }))
  db.exec('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)')
  // SAFETY: the statement selects the one column of the table created above.
  const applied = new Set((db.prepare('SELECT hash FROM "__drizzle_migrations"').all() as Array<{ hash: string }>).map((row) => row.hash))
  const known = new Set(migrations.flatMap((migration) => migration.hashes))
  // SAFETY: the pragma always returns one row with this integer column.
  const userVersion = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  // Files from before the baselines numbered their hand-written slots in `user_version`.
  if (userVersion !== 0 || [...applied].some((hash) => !known.has(hash))) {
    throw new Error(`${fileName} was made by another version of the schema. Delete ${fileName} (and its -wal and -shm files) in the Solus data directory; it is recreated empty.`)
  }
  // A generated migration that drops a column rebuilds the table: it copies the
  // rows to a new table and drops the old one. SQLite ignores its own
  // `PRAGMA foreign_keys=OFF` inside the transaction below, so with enforcement
  // on, that DROP would cascade and delete every row that references the table.
  // SAFETY: the pragma returns one integer column.
  const foreignKeys = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    for (const migration of migrations) {
      if (migration.hashes.some((hash) => applied.has(hash))) continue
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const statement of migration.sql) db.exec(statement)
        db.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run(migration.hashes[0], migration.folderMillis)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  } finally {
    db.exec(`PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`)
  }
}
