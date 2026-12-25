import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { historyPageIsFull, historyPageMustCut, startsHistoryTurn, type HistoryFindHit, type HistoryFindRequest, type SessionHistoryPage, type WireSessionLoadMessage, type SessionMessageWindow, type SessionMessageWindowRequest, type SessionPreviewResult } from '@solus/contracts/session-history'
import { activitySchema } from '@solus/contracts/activity'
import { userSchema } from '@solus/contracts/user'
import { getDatabase } from '../../db/database'
import type { RecordScope } from '../../admission/principal'
import { scopeClause } from '../scope'
import { sessionTranscripts } from './transcript-schema'
import { agentIdSchema } from '@solus/contracts/types'
import { HISTORY_FIND_WINDOW_ROWS, MAX_HISTORY_FIND_HITS, historyFindCursor, historyFindHits, historyFindWindow, type HistoryFindResult } from './history-find'



const conversationResultSchema = z.object({ sessionId: z.string().optional(), messageId: z.string().optional(), provider: agentIdSchema.optional(), serverId: z.string().optional(), item: z.number().int().optional() })

export const messageSchema: z.ZodType<WireSessionLoadMessage> = z.object({
  messageId: z.string().optional(),
  forkPointId: z.string().optional(),
  sourceSessionId: z.string().optional(),
  sourceProvider: agentIdSchema.optional(),
  role: z.string(),
  content: z.string(),
  author: userSchema.optional(),
  suggestedBy: userSchema.optional(),
  imageAttachments: z.array(z.object({ mimeType: z.string(), dataUrl: z.string() })).optional(),
  toolName: z.string().optional(),
  toolId: z.string().optional(),
  toolInput: z.string().optional(),
  toolStatus: z.enum(['running', 'completed', 'error']).optional(),
  isSubagent: z.boolean().optional(),
  subagentType: z.string().optional(),
  toolResultForId: z.string().optional(),
  planContent: z.string().optional(),
  planFilePath: z.string().optional(),
  planToolUseId: z.string().optional(),
  parentToolUseId: z.string().optional(),
  activity: activitySchema.optional(),
  compaction: z.object({
    trigger: z.enum(['manual', 'auto']).optional(),
    preTokens: z.number().optional(),
    postTokens: z.number().optional(),
  }).optional(),
  timestamp: z.number(),
  questionAnswer: z.object({
    questionId: z.string(),
    questions: z.array(z.object({
      id: z.string().optional(), header: z.string().optional(), question: z.string(),
      options: z.array(z.object({ label: z.string(), description: z.string().optional(), preview: z.string().optional() })),
      multiSelect: z.boolean(),
    })),
    answers: z.record(z.string(), z.string()),
  }).optional(),
  questionResult: z.string().optional(),
  secretOutcomes: z.array(z.object({ name: z.string(), status: z.enum(['saved', 'declined']), delivery: z.literal('file').optional() })).optional(),
  toolInputKey: z.string().optional(),
  report: z.string().optional(),
  status: z.enum(['ok', 'error']).optional(),
  errorHead: z.string().optional(),
  contentBytes: z.number().optional(),
  agentConversationResults: z.array(conversationResultSchema).optional(),
  artifactWorkRef: z.object({ workId: z.string(), title: z.string(), contentVersion: z.number().int().optional() }).optional(),
  workUpdateSucceeded: z.boolean().optional(),
})

const PAGE_SCAN_ROWS = 500
const searchRows = z.array(z.object({
  position: z.number(), organizationId: z.string(),
  messageId: z.string().nullish(), sourceSessionId: z.string().nullish(),
  role: z.string(), content: z.string(), timestamp: z.coerce.number(),
}))

const rowSchema = z.object({ position: z.number(), message: z.string() })

export async function hasTranscript(scope: RecordScope, sessionId: string): Promise<boolean> {
  const rows = await getDatabase().all(sql`SELECT position FROM ${sessionTranscripts} WHERE ${scopeClause(scope)} AND session_id = ${sessionId} LIMIT 1`)
  return rows.length > 0
}

function messageOf(sessionId: string, rawJson: string): WireSessionLoadMessage {
  return messageSchema.parse(JSON.parse(rawJson))
}

function messagesOf(sessionId: string, rows: Array<z.infer<typeof rowSchema>>): WireSessionLoadMessage[] {
  return rows.map((row) => messageOf(sessionId, row.message))
}

export async function readTranscript(scope: RecordScope, sessionId: string, limit?: number): Promise<WireSessionLoadMessage[]> {
  const db = getDatabase()
  if (limit && limit > 0) {
    const rows = rowSchema.array().parse(await db.all(sql`
      SELECT position, message FROM ${sessionTranscripts}
      WHERE ${scopeClause(scope)} AND session_id = ${sessionId}
      ORDER BY position DESC LIMIT ${limit}
    `))
    return messagesOf(sessionId, rows.reverse())
  }
  return messagesOf(sessionId, rowSchema.array().parse(await db.all(sql`
    SELECT position, message FROM ${sessionTranscripts}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId}
    ORDER BY position
  `)))
}

const PREVIEW_END_ROWS = 5
const previewRows = z.array(z.object({ message: z.string(), total: z.coerce.number() }))

export async function readTranscriptPreview(scope: RecordScope, sessionId: string): Promise<SessionPreviewResult> {
  const db = getDatabase()
  const transcript = sql`${sessionTranscripts} WHERE ${scopeClause(scope)} AND session_id = ${sessionId}`
  // jsonb rejects \u0000 and lone surrogates, which stored tool output can hold; those rows keep their images.
  const withoutImages = db.engine === 'postgres'
    ? sql`CASE WHEN pg_input_is_valid(message, 'jsonb') THEN (message::jsonb - 'imageAttachments')::text ELSE message END`
    : sql`json_remove(message, '$.imageAttachments')`
  const rows = previewRows.parse(await db.all(sql`
    WITH head AS (SELECT position, message FROM ${transcript} ORDER BY position LIMIT ${PREVIEW_END_ROWS}),
      tail AS (SELECT position, message FROM ${transcript} AND position > (SELECT MAX(position) FROM head)
        ORDER BY position DESC LIMIT ${PREVIEW_END_ROWS})
    SELECT ${withoutImages} AS message, (SELECT COUNT(*) FROM ${transcript}) AS total
    FROM (SELECT * FROM head UNION ALL SELECT * FROM tail) AS ends ORDER BY position
  `))
  const messages = rows.map(row => messageOf(sessionId, row.message))
  return { head: messages.slice(0, PREVIEW_END_ROWS), tail: messages.slice(PREVIEW_END_ROWS), totalMessages: rows[0]?.total ?? 0 }
}

export async function readTranscriptMessageWindow(scope: RecordScope, request: SessionMessageWindowRequest): Promise<SessionMessageWindow> {
  const db = getDatabase()
  const field = (name: 'role' | 'toolName' | 'parentToolUseId' | 'messageId' | 'sourceSessionId' | 'content' | 'timestamp') => db.engine === 'postgres'
    ? sql`message::jsonb->>${name}` : sql`json_extract(message, ${'$.' + name})`
  const visible = sql`${scopeClause(scope)} AND session_id = ${request.sessionId}
    AND ${field('role')} IN ('user', 'assistant') AND ${field('toolName')} IS NULL AND ${field('parentToolUseId')} IS NULL`
  const target = request.target
  const identity = !target ? sql`position = ${request.messageId}` : sql`
    COALESCE(${field('sourceSessionId')}, session_id) = ${target.sourceSessionId} AND ${target.messageId
      ? sql`${field('messageId')} = ${target.messageId}`
      : sql`${field('role')} = ${target.role} AND CAST(${field('timestamp')} AS BIGINT) = ${target.timestamp}
        AND substr(${field('content')}, 1, length(${target.text})) = ${target.text}`}`
  const hit = rowSchema.array().parse(await db.all(sql`SELECT position, message FROM ${sessionTranscripts} WHERE ${visible} AND ${identity} LIMIT 1`))[0]
  if (!hit) return { messages: [], hiddenBefore: 0, hiddenAfter: 0 }
  const radius = Math.min(5, Math.max(0, Math.trunc(request.radius ?? 1)))
  const [before, after, counts] = await Promise.all([
    db.all(sql`SELECT position, message FROM ${sessionTranscripts} WHERE ${visible} AND position < ${hit.position} ORDER BY position DESC LIMIT ${radius}`),
    db.all(sql`SELECT position, message FROM ${sessionTranscripts} WHERE ${visible} AND position > ${hit.position} ORDER BY position LIMIT ${radius}`),
    db.all(sql`SELECT COUNT(CASE WHEN position < ${hit.position} THEN 1 END) AS before_count,
      COUNT(CASE WHEN position > ${hit.position} THEN 1 END) AS after_count FROM ${sessionTranscripts} WHERE ${visible}`),
  ])
  const count = z.object({ before_count: z.coerce.number(), after_count: z.coerce.number() }).parse(counts[0])
  const rows = [...rowSchema.array().parse(before).reverse(), hit, ...rowSchema.array().parse(after)]
  return {
    hitMessageId: hit.position,
    hiddenBefore: count.before_count - before.length, hiddenAfter: count.after_count - after.length,
    messages: rows.map(row => {
      const message = messageSchema.parse(JSON.parse(row.message))
      return { messageId: row.position, role: z.enum(['user', 'assistant']).parse(message.role), ts: message.timestamp, text: message.content }
    }),
  }
}

function positionOf(cursor: string): number {
  const position = Number(cursor)
  if (!Number.isSafeInteger(position) || position < 0) throw new Error('Invalid history cursor')
  return position
}

export async function findTranscriptHistory(
  scope: RecordScope, sessionId: string, request: HistoryFindRequest, before?: string,
): Promise<HistoryFindResult<WireSessionLoadMessage>> {
  const db = getDatabase()
  const scoped = sql`${scopeClause(scope)} AND session_id = ${sessionId}`
  const cursor = historyFindCursor(sessionId, request)
  const end = cursor?.end ?? (before === undefined ? 0 : positionOf(before))
  const field = (name: string) => db.engine === 'postgres'
    ? sql`message::jsonb->>${name}` : sql`json_extract(message, ${'$.' + name})`
  const prose = sql`${scoped} AND position < ${end} AND ${field('role')} IN ('user', 'assistant')
    AND ${field('toolName')} IS NULL AND ${field('parentToolUseId')} IS NULL`
  if (request.kind === 'search') {
    const hits: HistoryFindHit[] = []
    let after = sql``
    while (hits.length < MAX_HISTORY_FIND_HITS) {
      const rows = searchRows.parse(await db.all(sql`
        SELECT position, organization_id AS "organizationId", ${field('messageId')} AS "messageId",
          ${field('sourceSessionId')} AS "sourceSessionId", ${field('role')} AS role,
          ${field('content')} AS content, ${field('timestamp')} AS timestamp
        FROM ${sessionTranscripts} WHERE ${prose} ${after}
        ORDER BY position, organization_id LIMIT ${PAGE_SCAN_ROWS}
      `))
      const messages = rows.map(row => ({ ...row, messageId: row.messageId ?? undefined, sourceSessionId: row.sourceSessionId ?? undefined }))
      hits.push(...await historyFindHits(sessionId, messages, request.text, MAX_HISTORY_FIND_HITS - hits.length))
      if (rows.length < PAGE_SCAN_ROWS) break
      const last = rows[rows.length - 1]!
      after = sql`AND (position, organization_id) > (${last.position}, ${last.organizationId})`
    }
    return { kind: 'hits', hits }
  }
  let hit = cursor?.index
  if (request.kind === 'jump') {
    const target = request.target
    const match = 'entryId' in target || target.messageId
      ? sql`${field('messageId')} = ${'entryId' in target ? target.entryId : target.messageId}`
      : sql`${field('role')} = ${target.role}
        AND ABS(CAST(${field('timestamp')} AS BIGINT) - ${target.timestamp}) < 1000
        AND substr(${field('content')}, 1, length(${target.text})) = ${target.text}`
    const source = 'entryId' in target ? sql`` : sql`
      AND COALESCE(${field('sourceSessionId')}, session_id) = ${target.sourceSessionId}`
    const [row] = z.array(z.object({ position: z.number() })).parse(await db.all(sql`
      SELECT position FROM ${sessionTranscripts} WHERE ${prose} AND (${match}) ${source} ORDER BY position LIMIT 1
    `))
    hit = row?.position
  }
  if (hit === undefined || hit >= end) return { kind: 'missing' }
  const low = Math.max(0, hit - HISTORY_FIND_WINDOW_ROWS)
  const high = Math.min(end, hit + HISTORY_FIND_WINDOW_ROWS)
  const rows = rowSchema.array().parse(await db.all(sql`SELECT position, message FROM ${sessionTranscripts}
    WHERE ${scoped} AND (position BETWEEN ${low} AND ${high} OR position = ${end - 1})`))
  const byPosition = new Map(rows.map(row => [row.position, messageOf(sessionId, row.message)]))
  return historyFindWindow(sessionId, hit, end, cursor, index => byPosition.get(index), byPosition.get(end - 1))
}

export async function transcriptRowTimestamp(scope: RecordScope, sessionId: string, cursor: string): Promise<number | undefined> {
  const [row] = rowSchema.array().parse(await getDatabase().all(sql`
    SELECT position, message FROM ${sessionTranscripts}
    WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND position = ${positionOf(cursor)}
  `))
  return row ? messageSchema.parse(JSON.parse(row.message)).timestamp : undefined
}

const INITIAL_SCAN_MIN_ROWS = 80
const INITIAL_SCAN_ROWS_PER_TURN = 24

export async function readTranscriptPage(scope: RecordScope, sessionId: string, turnLimit: number, before?: string): Promise<SessionHistoryPage> {
  const db = getDatabase()
  const messages: WireSessionLoadMessage[] = []
  let bound = before === undefined ? undefined : positionOf(before)
  let turns = 0
  let bytes = 0
  let batchLimit = Math.min(PAGE_SCAN_ROWS, Math.max(INITIAL_SCAN_MIN_ROWS, turnLimit * INITIAL_SCAN_ROWS_PER_TURN))
  for (;;) {
    const olderThan = bound === undefined ? sql`` : sql`AND position < ${bound}`
    const rows = rowSchema.array().parse(await db.all(sql`
      SELECT position, message FROM ${sessionTranscripts}
      WHERE ${scopeClause(scope)} AND session_id = ${sessionId} ${olderThan}
      ORDER BY position DESC LIMIT ${batchLimit}
    `))
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index]!
      const message = messageOf(sessionId, row.message)
      messages.push(message)
      bytes += Buffer.byteLength(row.message)
      const pageEnds = startsHistoryTurn(message)
        && (++turns >= turnLimit || historyPageIsFull(messages.length, bytes))
      if (pageEnds || historyPageMustCut(messages.length, bytes)) {
        let hasOlder = index + 1 < rows.length
        if (!hasOlder && rows.length === batchLimit) {
          const older = await db.all(sql`
            SELECT position FROM ${sessionTranscripts}
            WHERE ${scopeClause(scope)} AND session_id = ${sessionId} AND position < ${row.position}
            LIMIT 1
          `)
          hasOlder = older.length > 0
        }
        return { messages: messages.reverse(), before: hasOlder ? String(row.position) : null }
      }
    }
    if (rows.length < batchLimit) return { messages: messages.reverse(), before: null }
    bound = rows[rows.length - 1]!.position
    batchLimit = PAGE_SCAN_ROWS
  }
}
