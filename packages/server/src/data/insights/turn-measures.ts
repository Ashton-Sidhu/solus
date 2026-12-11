import type { DatabaseSync } from 'node:sqlite'
import { SPAN_KINDS } from './registries'
import { turnMeasures, type TimedRoot, type TimedSpan } from './trace-timing'






interface TimedRow {
  span_id: string
  kind: string
  started_at: number
  ended_at: number | null
  duration_ms: number | null
}

function toTimedSpan(row: TimedRow): TimedSpan {
  return {
    spanId: row.span_id,
    kind: row.kind,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: row.duration_ms,
  }
}

const tracesToMeasure = new Set<string>()

export function measureTraceAtNextRead(traceId: string): void {
  tracesToMeasure.add(traceId)
}

export function storeDeferredMeasures(db: DatabaseSync): void {
  for (const traceId of tracesToMeasure) storeTurnMeasures(db, traceId)
  tracesToMeasure.clear()
}

export function storeTurnMeasures(db: DatabaseSync, traceId: string): void {
  const rawRows: unknown = db.prepare(`
    SELECT span_id, kind, started_at, ended_at, duration_ms FROM spans WHERE trace_id = ?
  `).all(traceId)
  const rows = rawRows as TimedRow[]
  const root = rows.find((row) => row.span_id === traceId && row.kind === SPAN_KINDS.turn)
  if (!root || root.ended_at === null) return
  const children = rows.filter((row) => row.span_id !== traceId).map(toTimedSpan)
  writeTurnMeasures(db, traceId, toTimedSpan(root), children)
}

export function writeTurnMeasures(db: DatabaseSync, traceId: string, root: TimedRoot, children: TimedSpan[]): void {
  const measures = turnMeasures(root, children)
  db.prepare(`
    UPDATE spans SET
      provider_wait_ms = ?, thinking_time_ms = ?, tool_time_ms = ?, streaming_time_ms = ?,
      setup_time_ms = ?, permission_wait_ms = ?, question_wait_ms = ?, compaction_time_ms = ?,
      queue_wait_ms = ?, rate_limit_wait_ms = ?, settlement_time_ms = ?
    WHERE span_id = ?
  `).run(
    measures.providerWaitMs,
    measures.thinkingTimeMs,
    measures.toolTimeMs,
    measures.streamingTimeMs,
    measures.setupTimeMs,
    measures.permissionWaitMs,
    measures.questionWaitMs,
    measures.compactionTimeMs,
    measures.queueWaitMs,
    measures.rateLimitWaitMs,
    measures.settlementTimeMs,
    traceId,
  )
}
