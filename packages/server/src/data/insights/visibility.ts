import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { visibleTo } from '../../admission/access'
import type { Actor } from '../../admission/actor'
import { sqliteQuery } from '../../db/sql'
import { getReadOnlyMetricsDb } from './metrics-db'

export interface InsightFilter {
  sql: string
  params: Array<string | number>
}

const insightParamsSchema = z.array(z.union([z.string(), z.number()]))

export function visibleInsights(actor: Actor): InsightFilter {
  const predicate = visibleTo(actor, 'insight', { id: sql`span_id`, organization: sql`COALESCE(organization_id, 'local')`, owner: sql`user_id` })
  const { text, params } = sqliteQuery(predicate)
  return { sql: text, params: insightParamsSchema.parse(params) }
}

export function visibleTrace(traceId: string, visible: InsightFilter): InsightFilter {
  return {
    sql: `trace_id = ? AND EXISTS (SELECT 1 FROM spans WHERE trace_id = ? AND span_id = trace_id AND ${visible.sql})`,
    params: [traceId, traceId, ...visible.params],
  }
}

export function isTraceVisible(traceId: string, visible: InsightFilter): boolean {
  const trace = visibleTrace(traceId, visible)
  return Boolean(getReadOnlyMetricsDb().prepare(`SELECT 1 FROM spans WHERE ${trace.sql}`).get(...trace.params))
}
