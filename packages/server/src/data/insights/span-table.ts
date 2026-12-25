import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { createLogger } from '../../logger'
import { getMetricsDb } from './metrics-db'
import {
  SPAN_KINDS,
  type SpanAttributes,
  type SpanDimensions,
  type SpanKind,
  type SpanService,
  type SpanStatus,
} from './registries'
import type { TimedSpan } from './trace-timing'
import { measureTraceAtNextRead, writeTurnMeasures } from './turn-measures'

const log = createLogger('SpanTable', 'span-table.ts')








export const SPAN_TEXT_NAMES = ['prompt', 'systemPrompt', 'response', 'thought'] as const
export type SpanTextName = (typeof SPAN_TEXT_NAMES)[number]

const spanTextNames: ReadonlySet<string> = new Set(SPAN_TEXT_NAMES)

export function isSpanTextName(name: string): name is SpanTextName {
  return spanTextNames.has(name)
}

export interface StoredSpanAttributes {
  attrs: SpanAttributes
  texts: Array<{ name: SpanTextName; text: string }>
}

const spanTextSchema = z.string().min(1)

export function splitSpanTexts(attributes: SpanAttributes | undefined): StoredSpanAttributes {
  const attrs: SpanAttributes = {}
  const texts: StoredSpanAttributes['texts'] = []
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (isSpanTextName(name)) {
      const text = spanTextSchema.safeParse(value)
      if (text.success) texts.push({ name, text: text.data })
      continue
    }
    attrs[name] = value
  }
  return { attrs, texts }
}

export function upsertSpanTexts(db: DatabaseSync, spanId: string, texts: StoredSpanAttributes['texts']): void {
  if (texts.length === 0) return
  const upsert = db.prepare(`
    INSERT INTO span_texts (span_id, name, text) VALUES (?, ?, ?)
    ON CONFLICT (span_id, name) DO UPDATE SET text = excluded.text
  `)
  for (const { name, text } of texts) upsert.run(spanId, name, text)
}

export function metricsTransaction<Result>(db: DatabaseSync, write: () => Result): Result {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = write()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export interface SpanRow extends SpanDimensions {
  spanId: string
  parentSpanId?: string
  traceId: string
  kind: SpanKind
  name: string
  service: SpanService
  startedAt: number
  endedAt: number
  status: SpanStatus
  attrs?: SpanAttributes
}

export interface LogEventRow {
  traceId: string
  spanId: string
  occurredAt: number
  level: 'debug' | 'info' | 'warn' | 'error'
  name: string
  tag: string
  file: string
  attrs?: SpanAttributes
}

export type OpenSpanRow = Omit<SpanRow, 'endedAt' | 'status'>

export interface TurnRowWritten {
  traceId: string
  sessionId: string | null
  status: SpanStatus
}

type TurnRowListener = (change: TurnRowWritten) => void
const turnRowListeners = new Set<TurnRowListener>()

export function onTurnRowWritten(listener: TurnRowListener): () => void {
  turnRowListeners.add(listener)
  return () => turnRowListeners.delete(listener)
}

export function announceTurnRow(row: Pick<OpenSpanRow, 'traceId' | 'sessionId'>, status: SpanStatus): void {
  const change: TurnRowWritten = { traceId: row.traceId, sessionId: row.sessionId ?? null, status }
  for (const listener of turnRowListeners) {
    try {
      listener(change)
    } catch (error) {
      log.warn('turn_row_listener_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

const openTurnChildren = new Map<string, TimedSpan[]>()

export function writeOpenSpan(row: OpenSpanRow): void {
  const db = getMetricsDb()
  const stored = splitSpanTexts(row.attrs)
  const changed = metricsTransaction(db, () => {
    const result = db.prepare(`
      INSERT OR IGNORE INTO spans (
        span_id, parent_span_id, trace_id, kind, name, service,
        session_id, provider, model, project_root, origin,
        user_id, user_email, organization_id,
        started_at, ended_at, duration_ms, status, attrs
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'unknown', ?)
    `).run(
      row.spanId,
      row.parentSpanId ?? null,
      row.traceId,
      row.kind,
      row.name,
      row.service,
      row.sessionId ?? null,
      row.provider ?? null,
      row.model ?? null,
      row.projectRoot ?? null,
      row.origin ?? null,
      row.userId ?? null,
      row.userEmail ?? null,
      row.organizationId ?? null,
      row.startedAt,
      JSON.stringify(stored.attrs),
    )
    const inserted = Number(result.changes) > 0
    if (inserted) upsertSpanTexts(db, row.spanId, stored.texts)
    return inserted
  })
  if (row.kind === SPAN_KINDS.turn && row.spanId === row.traceId && changed) openTurnChildren.set(row.traceId, [])
  if (row.kind === SPAN_KINDS.turn && changed) announceTurnRow(row, 'unknown')
}

export function updateOpenSpan(row: OpenSpanRow): void {
  const db = getMetricsDb()
  const stored = splitSpanTexts(row.attrs)
  const changed = metricsTransaction(db, () => {
    const result = db.prepare(`
      UPDATE spans SET
        session_id = ?, provider = ?, model = ?, project_root = ?, origin = ?,
        user_id = ?, user_email = ?, organization_id = ?, attrs = ?
      WHERE span_id = ? AND ended_at IS NULL
    `).run(
      row.sessionId ?? null,
      row.provider ?? null,
      row.model ?? null,
      row.projectRoot ?? null,
      row.origin ?? null,
      row.userId ?? null,
      row.userEmail ?? null,
      row.organizationId ?? null,
      JSON.stringify(stored.attrs),
      row.spanId,
    )
    const updated = Number(result.changes) > 0
    if (updated) upsertSpanTexts(db, row.spanId, stored.texts)
    return updated
  })
  if (row.kind === SPAN_KINDS.turn && changed) announceTurnRow(row, 'unknown')
}

const SPAN_WRITE_COLUMNS = [
  'parent_span_id', 'trace_id', 'kind', 'name', 'service',
  'session_id', 'provider', 'model', 'project_root', 'origin',
  'user_id', 'user_email', 'organization_id',
  'started_at', 'ended_at', 'duration_ms', 'status', 'attrs',
] as const

const INSERT_SPAN_SQL = `
  INSERT INTO spans (span_id, ${SPAN_WRITE_COLUMNS.join(', ')})
  VALUES (?, ${SPAN_WRITE_COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (span_id) DO UPDATE SET
    ${SPAN_WRITE_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}
`

function insertSpan(db: DatabaseSync, row: SpanRow): void {
  const stored = splitSpanTexts(row.attrs)
  db.prepare(INSERT_SPAN_SQL).run(
    row.spanId,
    row.parentSpanId ?? null,
    row.traceId,
    row.kind,
    row.name,
    row.service,
    row.sessionId ?? null,
    row.provider ?? null,
    row.model ?? null,
    row.projectRoot ?? null,
    row.origin ?? null,
    row.userId ?? null,
    row.userEmail ?? null,
    row.organizationId ?? null,
    row.startedAt,
    row.endedAt,
    row.endedAt - row.startedAt,
    row.status,
    JSON.stringify(stored.attrs),
  )
  upsertSpanTexts(db, row.spanId, stored.texts)
  measureTurn(db, row)
}

function measureTurn(db: DatabaseSync, row: SpanRow): void {
  const children = openTurnChildren.get(row.traceId)
  if (!children) {
    measureTraceAtNextRead(row.traceId)
    return
  }
  if (row.spanId !== row.traceId) {
    children.push({
      spanId: row.spanId,
      kind: row.kind,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      durationMs: row.endedAt - row.startedAt,
    })
    return
  }
  openTurnChildren.delete(row.traceId)
  writeTurnMeasures(db, row.traceId, row, children)
}

function insertLogEvent(db: DatabaseSync, row: LogEventRow): number {
  const result = db.prepare(`
    INSERT INTO log_events (
      trace_id, span_id, occurred_at, level, name, tag, file, attrs
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    row.traceId,
    row.spanId,
    row.occurredAt,
    row.level,
    row.name,
    row.tag,
    row.file,
    JSON.stringify(row.attrs ?? {}),
  )
  return Number(result.lastInsertRowid)
}

export function writeSpanRecord(row: SpanRow, events: LogEventRow[]): number[] {
  const db = getMetricsDb()
  const eventIds = metricsTransaction(db, () => {
    insertSpan(db, row)
    return events.map((event) => insertLogEvent(db, event))
  })
  if (row.kind === SPAN_KINDS.turn) announceTurnRow(row, row.status)
  return eventIds
}

// Each batch is one transaction on the main thread, so its size sets how long the host cannot answer.
const CLEANUP_BATCH_SPANS = 50
const CLEANUP_BATCH_PAGES = 50
const CLEANUP_PAUSE_MS = 10

function deleteExpiredBatch(db: DatabaseSync, cutoff: number): number {
  return Number(db.prepare(`
    DELETE FROM spans WHERE rowid IN (SELECT rowid FROM spans WHERE started_at < ? ORDER BY started_at LIMIT ?)
  `).run(cutoff, CLEANUP_BATCH_SPANS).changes)
}

const freePagesSchema = z.object({ freelist_count: z.number() })

function countFreePages(db: DatabaseSync): number {
  return freePagesSchema.parse(db.prepare('PRAGMA freelist_count').get()).freelist_count
}

function vacuumBatch(db: DatabaseSync): boolean {
  const before = countFreePages(db)
  if (before === 0) return false
  db.exec(`PRAGMA incremental_vacuum(${CLEANUP_BATCH_PAGES})`)
  return countFreePages(db) < before
}

const cleanupPause = () => sleep(CLEANUP_PAUSE_MS, undefined, { ref: false })

export async function rolloverSpans(cutoff: number, signal: AbortSignal): Promise<number> {
  const db = getMetricsDb()
  let removed = 0
  while (!signal.aborted) {
    const batch = deleteExpiredBatch(db, cutoff)
    if (batch === 0) break
    removed += batch
    await cleanupPause()
  }
  // Runs even when nothing expired: an earlier run may have stopped before it released its pages.
  while (!signal.aborted && vacuumBatch(db)) await cleanupPause()
  return removed
}
