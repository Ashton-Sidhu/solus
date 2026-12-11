import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { solusDir } from '../../platform/paths'
import { cacheStatements } from '../../db'
import { runSqliteSchemaMigrations } from '../../db/sqlite-migrations'
import { createMetricsViews } from './field-registry'
import { storeDeferredMeasures, storeTurnMeasures } from './turn-measures'

let metricsDb: DatabaseSync | null = null
let readOnlyMetricsDb: DatabaseSync | null = null
const processStartedAt = Date.now() - process.uptime() * 1_000

export function closeAbandonedTurns(db: DatabaseSync, startedBefore: number): number {
  const lastChildEnd = `MAX(started_at, COALESCE((
    SELECT MAX(child.ended_at) FROM spans AS child
    WHERE child.trace_id = spans.trace_id AND child.span_id != spans.span_id
  ), started_at))`
  const rawRows: unknown = db.prepare(`
    UPDATE spans INDEXED BY spans_turn_open SET
      status = 'interrupted',
      ended_at = ${lastChildEnd},
      duration_ms = ${lastChildEnd} - started_at
    WHERE kind = 'turn' AND ended_at IS NULL AND started_at < ?
    RETURNING trace_id
  `).all(startedBefore)
  const closed = rawRows as Array<{ trace_id: string }>
  for (const { trace_id } of closed) storeTurnMeasures(db, trace_id)
  return closed.length
}

export function metricsDbPath(): string {
  return join(solusDir(), 'metrics.db')
}

export function getMetricsDb(): DatabaseSync {
  if (metricsDb) return metricsDb

  mkdirSync(solusDir(), { recursive: true })

  const openedDb = new DatabaseSync(metricsDbPath())
  try {
    openedDb.exec('PRAGMA auto_vacuum = INCREMENTAL')
    openedDb.exec('PRAGMA journal_mode = WAL')
    openedDb.exec('PRAGMA foreign_keys = ON')
    openedDb.exec('PRAGMA busy_timeout = 5000')
    openedDb.exec('PRAGMA synchronous = NORMAL')
    runSqliteSchemaMigrations(openedDb, 'metrics', 'metrics.db')
    createMetricsViews(openedDb)
    cacheStatements(openedDb)
  } catch (error) {
    openedDb.close()
    throw error
  }

  metricsDb = openedDb
  return metricsDb
}

export function getReadOnlyMetricsDb(): DatabaseSync {
  storeDeferredMeasures(getMetricsDb())
  if (readOnlyMetricsDb) return readOnlyMetricsDb

  closeAbandonedTurns(getMetricsDb(), processStartedAt)

  const openedDb = new DatabaseSync(metricsDbPath(), { readOnly: true })
  try {
    openedDb.exec('PRAGMA query_only = 1')
    openedDb.exec('PRAGMA busy_timeout = 2000')
  } catch (error) {
    openedDb.close()
    throw error
  }

  readOnlyMetricsDb = openedDb
  return readOnlyMetricsDb
}

export function closeMetricsDb(): void {
  if (readOnlyMetricsDb) {
    const openedDb = readOnlyMetricsDb
    readOnlyMetricsDb = null
    openedDb.close()
  }
  if (!metricsDb) return
  const openedDb = metricsDb
  metricsDb = null
  openedDb.close()
}
