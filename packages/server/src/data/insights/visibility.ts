import { sql } from 'drizzle-orm'
import { visibleTo } from '../../admission/access'
import type { Actor } from '../../admission/actor'
import { sqliteQuery } from '../../db/sql'
import { getReadOnlyMetricsDb } from './metrics-db'

export interface InsightFilter {
  sql: string
  params: Array<string | number>
}

export function visibleInsights(actor: Actor): InsightFilter {
  const predicate = visibleTo(actor, 'insight', { id: sql`span_id`, organization: sql`COALESCE(organization_id, 'local')`, owner: sql`user_id` })
  const { text, params } = sqliteQuery(predicate)
  return { sql: text, params: params as string[] }
}

export function traceVisible(traceId: string, visible: InsightFilter): boolean {
  return Boolean(getReadOnlyMetricsDb()
    .prepare(`SELECT 1 FROM spans WHERE trace_id = ? AND span_id = trace_id AND ${visible.sql}`)
    .get(traceId, ...visible.params))
}
