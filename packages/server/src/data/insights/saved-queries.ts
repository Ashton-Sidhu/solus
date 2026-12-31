import type { SavedMetricsQuery } from '@solus/contracts/observability-types'
import { getDb } from '../../db'

interface SavedQueryRow {
  id: string
  name: string
  sql: string
  created_at: number
  updated_at: number
}

function toSavedQuery(row: SavedQueryRow): SavedMetricsQuery {
  return { id: row.id, name: row.name, sql: row.sql, createdAt: row.created_at, updatedAt: row.updated_at }
}

export function listSavedMetricsQueries(createdBy: string): SavedMetricsQuery[] {
  const rawRows: unknown = getDb().prepare(`
    SELECT id, name, sql, created_at, updated_at
    FROM saved_metrics_queries
    WHERE created_by = ?
    ORDER BY updated_at DESC
  `).all(createdBy)
  const rows = rawRows as SavedQueryRow[]
  return rows.map(toSavedQuery)
}

export function saveMetricsQuery(createdBy: string, query: SavedMetricsQuery): SavedMetricsQuery[] {
  if (!query.id.trim()) throw new Error('A saved query needs an id.')
  if (!query.name.trim()) throw new Error('A saved query needs a name.')
  if (!query.sql.trim()) throw new Error('A saved query needs SQL text.')

  const rawExisting: unknown = getDb()
    .prepare('SELECT created_by FROM saved_metrics_queries WHERE id = ?')
    .get(query.id)
  const existing = rawExisting as { created_by: string } | undefined
  if (existing && existing.created_by !== createdBy) throw new Error('This saved query belongs to someone else.')
  const now = Date.now()
  getDb().prepare(`
    INSERT INTO saved_metrics_queries (id, created_by, name, form, sql, created_at, updated_at)
    VALUES (?, ?, ?, 'sql', ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      name = excluded.name, sql = excluded.sql,
      updated_at = excluded.updated_at
  `).run(
    query.id,
    createdBy,
    query.name,
    query.sql,
    query.createdAt ?? now,
    now,
  )
  return listSavedMetricsQueries(createdBy)
}

export function deleteSavedMetricsQuery(createdBy: string, id: string): SavedMetricsQuery[] {
  getDb().prepare('DELETE FROM saved_metrics_queries WHERE created_by = ? AND id = ?').run(createdBy, id)
  return listSavedMetricsQueries(createdBy)
}
