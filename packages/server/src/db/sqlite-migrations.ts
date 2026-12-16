import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { z } from 'zod'
import { migrationsFolder, type MigrationSchema } from './migration-files'

const STATEMENT_BREAKPOINT = '--> statement-breakpoint'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

function migrationHashes(sql: string[]): [string, ...string[]] {
  const lf = sql.join(STATEMENT_BREAKPOINT).replaceAll('\r\n', '\n')
  return [sha256(lf), sha256(lf.replaceAll('\n', '\r\n'))]
}

export function pendingSqliteMigrations(db: DatabaseSync, schema: MigrationSchema, fileName: string) {
  const migrations = readMigrationFiles({ migrationsFolder: migrationsFolder(schema) })
    .map((migration) => ({ ...migration, hashes: migrationHashes(migration.sql) }))
  db.exec('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)')
  const rows = z.array(z.object({ hash: z.string() })).parse(db.prepare('SELECT hash FROM "__drizzle_migrations"').all())
  const applied = new Set(rows.map(row => row.hash))
  const known = new Set(migrations.flatMap((migration) => migration.hashes))
  const userVersion = db.prepare('PRAGMA user_version').get()?.user_version
  if (userVersion !== 0 || [...applied].some(hash => !known.has(hash))) {
    throw new Error(`${fileName} was made by another version of the schema. Delete ${fileName} (and its -wal and -shm files) in the Solus data directory; it is recreated empty.`)
  }
  return migrations.filter(migration => !migration.hashes.some(hash => applied.has(hash)))
}

type PendingMigrations = ReturnType<typeof pendingSqliteMigrations>

function applyMigrations(db: DatabaseSync, migrations: PendingMigrations, report?: (completed: number) => void): void {
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get()?.foreign_keys
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    for (const [index, migration] of migrations.entries()) {
      report?.(index)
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
    report?.(migrations.length)
  } finally {
    db.exec(`PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`)
  }
}

export function runSqliteSchemaMigrations(db: DatabaseSync, schema: MigrationSchema, fileName: string): void {
  applyMigrations(db, pendingSqliteMigrations(db, schema, fileName))
}

export interface UpgradeStep {
  completed: number
  total: number
  long: boolean
  startedAt: number
  stepStartedAt: number
}

export async function upgradeSqlite(path: string, pending: PendingMigrations, report: (step: UpgradeStep) => void): Promise<void> {
  if (!pending.length) return
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads')
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(workerData.path)
    try {
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000')
      ;(${applyMigrations})(db, workerData.pending, completed => parentPort.postMessage(completed))
    } finally {
      db.close()
    }
  `, { eval: true, workerData: { path, pending } })
  const startedAt = Date.now()
  await new Promise<void>((resolve, reject) => {
    worker.on('message', (completed: number) => {
      const long = pending[completed]?.sql.some(statement => /\bDROP COLUMN\b|\bINSERT INTO\b[^;]*\bSELECT\b|\bUPDATE `session_records`/i.test(statement)) ?? false
      report({ completed, total: pending.length, long, startedAt, stepStartedAt: Date.now() })
    })
    worker.once('error', reject)
    worker.once('exit', code => code === 0 ? resolve() : reject(new Error(`Database upgrade stopped with exit code ${code}.`)))
  })
}
