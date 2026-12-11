import { Buffer } from 'node:buffer'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import {
  workspaceInsightAttributesSchema, type workspaceInsightQuerySchema,
  type WorkspaceInsight, type WorkspaceInsightDetail,
} from '@solus/contracts/solus-api'
import { apiTime } from '@solus/contracts/solus-api/records'
import { insightIdentity } from '@solus/contracts/insight-identity'
import { visibleTo } from '../../admission/access'
import type { Actor } from '../../admission/actor'
import { getDatabase } from '../../db/database'
import { insightLogEvents, insightSpans, insightSpanTexts } from './insight-schema'

const rowSchema = z.object({
  trace_id: z.string(), host_id: z.string(), session_id: z.string().nullable(),
  user_id: z.string().nullable(), user_email: z.string().nullable(), provider: z.string().nullable(), model: z.string().nullable(),
  started_at: z.number(), ended_at: z.number(), duration_ms: z.number(), status: z.string(), attrs: z.string(),
  name: z.string(), service: z.string(), origin: z.string().nullable(), project_root: z.string().nullable(),
  prompt: z.string().nullable(),
})
const measuresSchema = z.object({ costUsd: z.number().finite().nonnegative().nullish(), inputTokens: z.number().int().nonnegative().nullish(), outputTokens: z.number().int().nonnegative().nullish() })
const PROMPT_PREVIEW_CHARS = 200
const identitySchema = z.tuple([z.string().min(1).max(256), z.string().min(1).max(256)])
export interface InsightPosition { time: number; id: string; hostId?: string }

export function parseInsightIdentity(id: string): [string, string] | null {
  if (!id || id.length > 1024) return null
  try {
    const parsed = identitySchema.safeParse(JSON.parse(Buffer.from(id, 'base64url').toString('utf8')))
    return parsed.success && insightIdentity(...parsed.data) === id ? parsed.data : null
  } catch { return null }
}

type InsightAttributes = z.infer<typeof workspaceInsightAttributesSchema>

function parsedAttributes(json: string): InsightAttributes {
  try { return workspaceInsightAttributesSchema.parse(JSON.parse(json)) } catch { return {} }
}

function rowAttributes(row: z.infer<typeof rowSchema>): InsightAttributes {
  const attrs = parsedAttributes(row.attrs)
  if (row.prompt !== null) {
    attrs.prompt = row.prompt.slice(0, PROMPT_PREVIEW_CHARS)
    if (row.prompt.length > PROMPT_PREVIEW_CHARS) attrs.promptTruncated = true
  }
  return attrs
}

const endTime = (milliseconds: number) => milliseconds > 0 ? apiTime(milliseconds) : null

function turn(row: z.infer<typeof rowSchema>): WorkspaceInsight {
  const attributes = rowAttributes(row)
  const parsed = measuresSchema.safeParse(attributes)
  const measures = parsed.success ? parsed.data : {}
  return {
    id: insightIdentity(row.host_id, row.trace_id), traceId: row.trace_id, hostId: row.host_id, sessionId: row.session_id,
    userId: row.user_id, userEmail: row.user_email, provider: row.provider, model: row.model,
    startedAt: apiTime(row.started_at), endedAt: endTime(row.ended_at),
    durationMs: row.duration_ms, status: row.status,
    costUsd: measures.costUsd ?? null, inputTokens: measures.inputTokens ?? null, outputTokens: measures.outputTokens ?? null,
    name: row.name, service: row.service, origin: row.origin, projectRoot: row.project_root, attributes,
  }
}

const rootColumns = sql`${insightSpans}.trace_id, ${insightSpans}.host_id, ${insightSpans}.session_id, ${insightSpans}.user_id, ${insightSpans}.user_email,
  ${insightSpans}.provider, ${insightSpans}.model, ${insightSpans}.started_at, ${insightSpans}.ended_at, ${insightSpans}.duration_ms, ${insightSpans}.status,
  CAST(${insightSpans}.attrs AS TEXT) AS attrs, ${insightSpans}.name, ${insightSpans}.service, ${insightSpans}.origin, ${insightSpans}.project_root,
  prompt_text.text AS prompt`
const promptJoin = sql`LEFT JOIN ${insightSpanTexts} AS prompt_text
  ON prompt_text.organization_id = ${insightSpans}.organization_id AND prompt_text.host_id = ${insightSpans}.host_id
  AND prompt_text.span_id = ${insightSpans}.span_id AND prompt_text.name = 'prompt'`
const rootTurn = sql`${insightSpans}.kind = 'turn' AND ${insightSpans}.span_id = ${insightSpans}.trace_id`

const visibleTurn = (actor: Actor) => sql`${rootTurn} AND ${visibleTo(actor, 'insight', {
  id: sql`${insightSpans}.span_id`, organization: sql`${insightSpans}.organization_id`, owner: sql`${insightSpans}.user_id`,
})}`

export async function listApiInsights(
  actor: Actor, organizationId: string, query: z.output<typeof workspaceInsightQuerySchema>, since: number, until: number, after?: InsightPosition,
): Promise<WorkspaceInsight[]> {
  const filters: SQL[] = [
    sql`${insightSpans}.organization_id = ${organizationId}`, visibleTurn(actor),
    sql`${insightSpans}.started_at >= ${since}`, sql`${insightSpans}.started_at < ${until}`,
  ]
  if (query.userId) filters.push(sql`${insightSpans}.user_id = ${query.userId}`)
  if (query.hostId) filters.push(sql`${insightSpans}.host_id = ${query.hostId}`)
  if (query.sessionId) filters.push(sql`${insightSpans}.session_id = ${query.sessionId}`)
  if (query.provider) filters.push(sql`${insightSpans}.provider = ${query.provider}`)
  if (after) filters.push(sql`(${insightSpans}.started_at, ${insightSpans}.host_id, ${insightSpans}.trace_id) < (${after.time}, ${after.hostId ?? ''}, ${after.id})`)
  const rows = rowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${rootColumns} FROM ${insightSpans} ${promptJoin} WHERE ${sql.join(filters, sql` AND `)}
    ORDER BY ${insightSpans}.started_at DESC, ${insightSpans}.host_id DESC, ${insightSpans}.trace_id DESC LIMIT ${query.limit + 1}
  `))
  return rows.map(turn)
}

export async function getApiInsight(actor: Actor, organizationId: string, id: string): Promise<WorkspaceInsight | null> {
  const identity = parseInsightIdentity(id)
  if (!identity) return null
  const [hostId, traceId] = identity
  const row = rowSchema.nullish().parse(await getDatabase().get(sql`
    SELECT ${rootColumns} FROM ${insightSpans} ${promptJoin}
    WHERE ${insightSpans}.organization_id = ${organizationId} AND ${insightSpans}.host_id = ${hostId} AND ${insightSpans}.span_id = ${traceId} AND ${visibleTurn(actor)}
  `))
  return row ? turn(row) : null
}

const spanRowSchema = z.object({
  span_id: z.string(), parent_span_id: z.string().nullable(), trace_id: z.string(), kind: z.string(), name: z.string(), service: z.string(),
  session_id: z.string().nullable(), provider: z.string().nullable(), model: z.string().nullable(), project_root: z.string().nullable(),
  origin: z.string().nullable(), user_id: z.string().nullable(), user_email: z.string().nullable(),
  started_at: z.number(), ended_at: z.number(), status: z.string(), attrs: z.string(),
})
const textRowSchema = z.object({ span_id: z.string(), name: z.string(), text: z.string() })
const eventRowSchema = z.object({
  span_id: z.string(), occurred_at: z.number(), level: z.enum(['debug', 'info', 'warn', 'error']), name: z.string(), tag: z.string(), file: z.string(), attrs: z.string(),
})

export async function getApiInsightSteps(actor: Actor, organizationId: string, { hostId, traceId }: Pick<WorkspaceInsight, 'hostId' | 'traceId'>): Promise<Pick<WorkspaceInsightDetail, 'spans' | 'events'>> {
  const db = getDatabase()
  const ofVisibleTurn = sql`organization_id = ${organizationId} AND host_id = ${hostId} AND trace_id = ${traceId}
    AND EXISTS (SELECT 1 FROM ${insightSpans} WHERE ${insightSpans}.organization_id = ${organizationId}
      AND ${insightSpans}.host_id = ${hostId} AND ${insightSpans}.span_id = ${traceId} AND ${visibleTurn(actor)})`
  const spans = spanRowSchema.array().parse(await db.all(sql`
    SELECT span_id, parent_span_id, trace_id, kind, name, service, session_id, provider, model, project_root, origin,
      user_id, user_email, started_at, ended_at, status, CAST(attrs AS TEXT) AS attrs
    FROM ${insightSpans} WHERE ${ofVisibleTurn}
    ORDER BY started_at, span_id
  `))
  const texts = textRowSchema.array().parse(await db.all(sql`
    SELECT span_id, name, text FROM ${insightSpanTexts}
    WHERE organization_id = ${organizationId} AND host_id = ${hostId}
      AND span_id IN (SELECT span_id FROM ${insightSpans} WHERE ${ofVisibleTurn})
  `))
  const textsBySpan = new Map<string, InsightAttributes>()
  for (const row of texts) {
    const attrs = textsBySpan.get(row.span_id) ?? {}
    attrs[row.name] = row.text
    textsBySpan.set(row.span_id, attrs)
  }
  const events = eventRowSchema.array().parse(await db.all(sql`
    SELECT span_id, occurred_at, level, name, tag, file, CAST(attrs AS TEXT) AS attrs
    FROM ${insightLogEvents} WHERE ${ofVisibleTurn}
    ORDER BY occurred_at, event_id
  `))
  return {
    spans: spans.map(span => ({
      spanId: span.span_id, parentSpanId: span.parent_span_id, traceId: span.trace_id, kind: span.kind, name: span.name, service: span.service,
      sessionId: span.session_id, provider: span.provider, model: span.model, projectRoot: span.project_root, origin: span.origin,
      userId: span.user_id, userEmail: span.user_email, startedAt: apiTime(span.started_at), endedAt: endTime(span.ended_at), status: span.status,
      attributes: { ...parsedAttributes(span.attrs), ...textsBySpan.get(span.span_id) },
    })),
    events: events.map(event => ({
      spanId: event.span_id, occurredAt: apiTime(event.occurred_at), level: event.level, name: event.name, tag: event.tag, file: event.file,
      attributes: parsedAttributes(event.attrs),
    })),
  }
}

export async function pruneMirroredInsights(cutoff: number): Promise<void> {
  const db = getDatabase()
  await db.run(sql`DELETE FROM ${insightLogEvents} WHERE occurred_at < ${cutoff}`)
  await db.run(sql`DELETE FROM ${insightSpanTexts} WHERE (organization_id, host_id, span_id) IN (
    SELECT organization_id, host_id, span_id FROM ${insightSpans} WHERE started_at < ${cutoff})`)
  await db.run(sql`DELETE FROM ${insightSpans} WHERE started_at < ${cutoff}`)
}
