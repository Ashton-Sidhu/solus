import type { WorkspaceInsight, WorkspaceInsightDetail } from '@solus/contracts/solus-api'
import { z } from 'zod'
import { getMetricsDb, getReadOnlyMetricsDb } from './metrics-db'
import type { SpanStatus } from './registries'
import { announceTurnRow, metricsTransaction, splitSpanTexts, upsertSpanTexts } from './span-table'
import { storeTurnMeasures } from './turn-measures'







function spanStatus(status: string): SpanStatus {
  return status === 'ok' || status === 'error' || status === 'interrupted' ? status : 'unknown'
}

export function writePulledTurns(organizationId: string, turns: WorkspaceInsight[]): number {
  const db = getMetricsDb()
  const insert = db.prepare(`
    INSERT OR IGNORE INTO spans (
      span_id, parent_span_id, trace_id, kind, name, service,
      session_id, provider, model, project_root, origin,
      user_id, user_email, organization_id, host_id,
      started_at, ended_at, duration_ms, status, attrs
    ) VALUES (?, NULL, ?, 'turn', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const written: WorkspaceInsight[] = []
  metricsTransaction(db, () => {
    for (const turn of turns) {
      const startedAt = Date.parse(turn.startedAt)
      const endedAt = turn.endedAt ? Date.parse(turn.endedAt) : startedAt + turn.durationMs
      const stored = splitSpanTexts(turn.attributes)
      const result = insert.run(
        turn.traceId, turn.traceId, turn.name, turn.service,
        turn.sessionId, turn.provider, turn.model, turn.projectRoot, turn.origin,
        turn.userId, turn.userEmail, organizationId, turn.hostId,
        startedAt, endedAt, turn.durationMs, spanStatus(turn.status), JSON.stringify(stored.attrs),
      )
      if (Number(result.changes) === 0) continue
      upsertSpanTexts(db, turn.traceId, stored.texts)
      written.push(turn)
    }
  })
  for (const turn of written) announceTurnRow({ traceId: turn.traceId, sessionId: turn.sessionId ?? undefined }, spanStatus(turn.status))
  return written.length
}

const newestRowSchema = z.object({ newest: z.number().nullable() })
const awaitingRowSchema = z.object({ hostId: z.string(), organizationId: z.string().nullable() }).optional()

export function newestPulledTurnStart(organizationId: string): number | null {
  return newestRowSchema.parse(getReadOnlyMetricsDb().prepare(`
    SELECT MAX(started_at) AS newest FROM spans
    WHERE kind = 'turn' AND span_id = trace_id AND host_id IS NOT NULL AND organization_id = ?
  `).get(organizationId)).newest
}

export function pulledTurnAwaitingTree(traceId: string): { hostId: string; organizationId: string } | null {
  const row = awaitingRowSchema.parse(getReadOnlyMetricsDb().prepare(`
    SELECT root.host_id AS hostId, root.organization_id AS organizationId FROM spans AS root
    WHERE root.span_id = ? AND root.span_id = root.trace_id AND root.host_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM spans AS child WHERE child.trace_id = root.trace_id AND child.span_id != root.span_id)
  `).get(traceId))
  return row?.organizationId ? { hostId: row.hostId, organizationId: row.organizationId } : null
}

const PULLED_SPAN_COLUMNS = [
  'parent_span_id', 'trace_id', 'kind', 'name', 'service',
  'session_id', 'provider', 'model', 'project_root', 'origin',
  'user_id', 'user_email', 'organization_id', 'host_id',
  'started_at', 'ended_at', 'duration_ms', 'status', 'attrs',
] as const

const PULLED_SPAN_VALUES = `(?, ${PULLED_SPAN_COLUMNS.map(() => '?').join(', ')})`

export function writePulledTree(organizationId: string, insight: WorkspaceInsightDetail): void {
  const db = getMetricsDb()
  const updateRoot = db.prepare(`
    INSERT INTO spans (span_id, ${PULLED_SPAN_COLUMNS.join(', ')}) VALUES ${PULLED_SPAN_VALUES}
    ON CONFLICT (span_id) DO UPDATE SET
      ${PULLED_SPAN_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}
  `)
  const insertChild = db.prepare(`
    INSERT OR IGNORE INTO spans (span_id, ${PULLED_SPAN_COLUMNS.join(', ')}) VALUES ${PULLED_SPAN_VALUES}
  `)
  const insertEvent = db.prepare(`
    INSERT INTO log_events (trace_id, span_id, occurred_at, level, name, tag, file, attrs)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const traceIds = new Set(insight.spans.map((row) => row.traceId))
  metricsTransaction(db, () => {
    for (const row of insight.spans) {
      const isRoot = row.spanId === row.traceId
      const stored = splitSpanTexts(row.attributes)
      const startedAt = Date.parse(row.startedAt)
      const endedAt = row.endedAt ? Date.parse(row.endedAt) : 0
      const result = (isRoot ? updateRoot : insertChild).run(
        row.spanId, row.parentSpanId, row.traceId, row.kind, row.name, row.service,
        row.sessionId, row.provider, row.model, row.projectRoot, row.origin,
        row.userId, row.userEmail, organizationId, insight.hostId,
        startedAt, endedAt, endedAt - startedAt, spanStatus(row.status), JSON.stringify(stored.attrs),
      )
      if (Number(result.changes) > 0) upsertSpanTexts(db, row.spanId, stored.texts)
    }
    const traceOf = new Map(insight.spans.map((row) => [row.spanId, row.traceId]))
    for (const traceId of traceIds) db.prepare('DELETE FROM log_events WHERE trace_id = ?').run(traceId)
    for (const event of insight.events) {
      const traceId = traceOf.get(event.spanId)
      if (!traceId) continue
      insertEvent.run(traceId, event.spanId, Date.parse(event.occurredAt), event.level, event.name, event.tag, event.file, JSON.stringify(event.attributes))
    }
    for (const traceId of traceIds) storeTurnMeasures(db, traceId)
  })
}
