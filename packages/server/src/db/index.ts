import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { DatabaseUpgrade } from '@solus/contracts/database-upgrade'
import { solusDir } from '../platform/paths'
import { pendingSqliteMigrations, runSqliteSchemaMigrations, upgradeSqlite, type UpgradeStep } from './sqlite-migrations'
import { assertTestDatabase } from './test-safety'

let db: DatabaseSync | null = null
let transactionOpen = false
let isClosedForShutdown = false
let optimizeTimer: ReturnType<typeof setTimeout> | null = null

const STATEMENT_CACHE_SIZE = 500
const OPTIMIZE_DELAY_MS = 5_000

export function cacheStatements(openedDb: DatabaseSync): void {
  const prepare = openedDb.prepare.bind(openedDb)
  const statements = new Map<string, StatementSync>()
  openedDb.prepare = (sql: string): StatementSync => {
    const cached = statements.get(sql)
    if (cached) return cached
    const statement = prepare(sql)
    if (statements.size >= STATEMENT_CACHE_SIZE) statements.delete(statements.keys().next().value!)
    statements.set(sql, statement)
    return statement
  }
}

function openDatabase(path: string): DatabaseSync {
  if (isClosedForShutdown) throw new Error('The database is closed because the host shut down')

  const dataDir = solusDir()
  assertTestDatabase({ kind: 'sqlite', path })
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })

  const template = process.env.SOLUS_SQLITE_TEMPLATE
  if (template && !existsSync(path)) {
    const staging = join(dataDir, `.solus-${randomUUID()}.db`)
    try {
      copyFileSync(template, staging)
      chmodSync(staging, 0o600)
      linkSync(staging, path)
    } finally {
      rmSync(staging, { force: true })
    }
  }
  const openedDb = new DatabaseSync(path)
  try {
    chmodSync(path, 0o600)
    openedDb.exec('PRAGMA journal_mode = WAL')
    openedDb.exec('PRAGMA foreign_keys = ON')
    openedDb.exec('PRAGMA busy_timeout = 5000')
    openedDb.exec('PRAGMA synchronous = NORMAL')
    openedDb.exec('PRAGMA temp_store = MEMORY')
    openedDb.exec('PRAGMA cache_size = -32000')
    openedDb.exec('PRAGMA mmap_size = 134217728')
    return openedDb
  } catch (error) {
    openedDb.close()
    throw error
  }
}

let upgrade: UpgradeStep | null = null

export function databaseUpgradeProgress(): DatabaseUpgrade | null {
  if (!upgrade) return null
  const now = Date.now()
  return {
    completed: upgrade.completed,
    total: upgrade.total,
    elapsedMs: Math.max(0, now - upgrade.startedAt),
    long: upgrade.completed < upgrade.total && (upgrade.long || now - upgrade.stepStartedAt >= 15_000),
  }
}

export async function openStartupDatabase(beforeUpgrade: () => Promise<void>): Promise<void> {
  const path = join(solusDir(), 'solus.db')
  if (db || !existsSync(path)) return
  const openedDb = openDatabase(path)
  try {
    const pending = pendingSqliteMigrations(openedDb, 'sqlite', 'solus.db')
    if (pending.length) {
      await beforeUpgrade()
      await upgradeSqlite(path, pending, step => { upgrade = step })
    }
    useDatabase(openedDb)
  } catch (error) {
    openedDb.close()
    throw error
  } finally {
    upgrade = null
  }
}

export function getDb(): DatabaseSync {
  if (db) return db
  const openedDb = openDatabase(join(solusDir(), 'solus.db'))
  try {
    runSqliteSchemaMigrations(openedDb, 'sqlite', 'solus.db')
    return useDatabase(openedDb)
  } catch (error) {
    openedDb.close()
    throw error
  }
}

function useDatabase(openedDb: DatabaseSync): DatabaseSync {
  cacheStatements(openedDb)
  db = openedDb
  optimizeTimer = setTimeout(() => {
    optimizeTimer = null
    if (db !== openedDb || isClosedForShutdown || transactionOpen) return
    try {
      openedDb.exec('PRAGMA optimize = 0x10012')
    } catch {
    }
  }, OPTIMIZE_DELAY_MS)
  optimizeTimer.unref?.()
  return db
}

export function closeDb(): void {
  if (optimizeTimer) {
    clearTimeout(optimizeTimer)
    optimizeTimer = null
  }
  if (!db) return
  const openedDb = db
  db = null
  transactionOpen = false
  openedDb.close()
}

export function closeDbForShutdown(): void {
  isClosedForShutdown = true
  closeDb()
}

export function withTx<T>(fn: () => T): T {
  if (transactionOpen) return fn()
  const openedDb = getDb()
  openedDb.exec('BEGIN IMMEDIATE')
  transactionOpen = true
  try {
    const result = fn()
    openedDb.exec('COMMIT')
    return result
  } catch (error) {
    openedDb.exec('ROLLBACK')
    throw error
  } finally {
    transactionOpen = false
  }
}

let transactionQueue: Promise<unknown> = Promise.resolve()

export function withAsyncTx<T>(fn: () => Promise<T>): Promise<T> {
  const run = transactionQueue.then(async () => {
    if (transactionOpen) return fn()
    const openedDb = getDb()
    openedDb.exec('BEGIN IMMEDIATE')
    transactionOpen = true
    try {
      const result = await fn()
      openedDb.exec('COMMIT')
      return result
    } catch (error) {
      openedDb.exec('ROLLBACK')
      throw error
    } finally {
      transactionOpen = false
    }
  })
  transactionQueue = run.catch(() => undefined)
  return run
}
