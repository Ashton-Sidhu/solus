import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { migrationsFolder, type MigrationSchema } from './migration-files'

const STATEMENT_BREAKPOINT = '--> statement-breakpoint'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

function migrationHashes(sql: string[]): [string, ...string[]] {
  const lf = sql.join(STATEMENT_BREAKPOINT).replaceAll('\r\n', '\n')
  return [sha256(lf), sha256(lf.replaceAll('\n', '\r\n'))]
}

export function runSqliteSchemaMigrations(db: DatabaseSync, schema: MigrationSchema, fileName: string): void {
  const migrations = readMigrationFiles({ migrationsFolder: migrationsFolder(schema) })
    .map((migration) => ({ ...migration, hashes: migrationHashes(migration.sql) }))
  db.exec('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)')
  const applied = new Set((db.prepare('SELECT hash FROM "__drizzle_migrations"').all() as Array<{ hash: string }>).map((row) => row.hash))
  const known = new Set(migrations.flatMap((migration) => migration.hashes))
  const userVersion = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (userVersion !== 0 || [...applied].some((hash) => !known.has(hash))) {
    throw new Error(`${fileName} was made by another version of the schema. Delete ${fileName} (and its -wal and -shm files) in the Solus data directory; it is recreated empty.`)
  }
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
