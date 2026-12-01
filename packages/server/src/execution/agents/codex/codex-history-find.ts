import { z } from 'zod'
import type { HistoryFindRequest, SessionLoadMessage } from '@solus/contracts/session-history'
import { searchTargetMatches } from '@solus/contracts/session-search'
import {
  historyFindCursor, historyFindHits, historyFindWindow, historyRowIdentity, type HistoryFindResult,
} from '../../../data/sessions/history-find'
import { loadCodexHistory, type CodexItemsListParams, type CodexItemsListResponse } from './codex-history'
import { codexTurnToMessages, toEpochMs, type CodexTurnHistory } from './codex-utils'

const TURN_RADIUS = 3
const cursorSchema = z.object({
  kind: z.literal('codex-find'),
  threadId: z.string(),
  endTurnId: z.string(),
  turnId: z.string(),
  direction: z.enum(['older', 'newer']),
  row: z.number().int().min(-1),
  anchor: z.string().optional(),
})

type ReadItems = (params: CodexItemsListParams) => Promise<CodexItemsListResponse>

function parseCursor(request: HistoryFindRequest) {
  if (request.kind !== 'gap') return undefined
  const parsed = cursorSchema.safeParse(JSON.parse(request.cursor))
  return parsed.success ? parsed.data : undefined
}

/** Codex summaries carry conversation text. Load full item pages only for the
 * turns beside the match, or beside the gap the reader opens. */
export async function readCodexHistoryFind(
  threadId: string, request: HistoryFindRequest, endTurnId: string,
  turns: CodexTurnHistory[], readItems: ReadItems,
): Promise<HistoryFindResult<SessionLoadMessage> | undefined> {
  const cursor = parseCursor(request)
  if (request.kind === 'gap' && !cursor) return undefined
  if (cursor && (cursor.threadId !== threadId || cursor.endTurnId !== endTurnId)) {
    throw new Error('Session history changed. Find the message again.')
  }
  const end = turns.findIndex(turn => turn.id === endTurnId)
  if (end < 0) return undefined
  if (request.kind === 'search') {
    const prose = turns.slice(0, end).flatMap(turn => codexTurnToMessages(turn))
    return { kind: 'hits', hits: historyFindHits(threadId, prose, request.text) }
  }
  const target = request.kind === 'jump' ? request.target : undefined
  const matches = (row: SessionLoadMessage) => (row.role === 'user' || row.role === 'assistant') && !row.parentToolUseId &&
    (target && ('entryId' in target ? row.messageId === target.entryId : searchTargetMatches(target, row)))
  const hitTurn = cursor ? turns.findIndex(turn => turn.id === cursor.turnId)
    : turns.findIndex((turn, index) => index < end && codexTurnToMessages(turn).some(matches))
  if (hitTurn < 0 || hitTurn >= end) {
    if (cursor) throw new Error('Session history changed. Find the message again.')
    return undefined
  }

  const detail = await readDetail(threadId, turns, readItems, hitTurn, end, cursor?.direction)
  if (cursor && !cursor.anchor && detail.rows.length === 0) {
    return { kind: 'window', page: { messages: [], before: null }, window: { older: null, newer: null }, until: Infinity }
  }
  const hit = cursor ? cursorRow(cursor, detail.rows)
    : detail.rows.findIndex(entry => entry.turnId === turns[hitTurn].id && matches(entry.row))
  if (hit < 0) {
    if (cursor) throw new Error('Session history changed. Find the message again.')
    return undefined
  }
  return detachedPage(threadId, turns, end, detail, hit, cursor)
}

type CodexFindCursor = z.infer<typeof cursorSchema>
type DetailedRow = { turnId: string; row: SessionLoadMessage; index: number }
type DetailedTurns = { rows: DetailedRow[]; from: number; until: number }

async function readDetail(
  threadId: string, turns: CodexTurnHistory[], readItems: ReadItems,
  hitTurn: number, end: number, direction?: CodexFindCursor['direction'],
): Promise<DetailedTurns> {
  let from = direction === 'newer' ? hitTurn : Math.max(0, hitTurn - TURN_RADIUS)
  let until = direction === 'older' ? hitTurn + 1 : Math.min(end, hitTurn + TURN_RADIUS + 1)
  for (;;) {
    const pages = await Promise.all(turns.slice(from, until).map(async (turn) => ({
      turnId: turn.id!,
      rows: await loadCodexHistory(threadId, [turn], readItems),
    })))
    const rows = pages.flatMap(({ turnId, rows }) => rows.map((row, index) => ({ turnId, row, index })))
    if (rows.length || !direction) return { rows, from, until }
    // An interrupted turn can be empty. Read the next group only if no row
    // from this group can be placed beside the open gap.
    if (direction === 'older' && from > 0) {
      until = from
      from = Math.max(0, from - TURN_RADIUS - 1)
    } else if (direction === 'newer' && until < end) {
      from = until
      until = Math.min(end, until + TURN_RADIUS + 1)
    } else return { rows, from, until }
  }
}

function cursorRow(cursor: CodexFindCursor, rows: DetailedRow[]): number {
  if (!cursor.anchor) return cursor.direction === 'older' ? rows.length - 1 : rows.length ? 0 : -1
  return rows.findIndex(entry => entry.turnId === cursor.turnId && entry.index === cursor.row
    && historyRowIdentity(entry.row) === cursor.anchor)
}

function detachedPage(
  threadId: string, turns: CodexTurnHistory[], end: number, detail: DetailedTurns,
  hit: number, cursor: CodexFindCursor | undefined,
): HistoryFindResult<SessionLoadMessage> {
  const rows = detail.rows.map(({ row, turnId, index }) => row.messageId
    ? row : { ...row, messageId: `codex-history:${turnId}:${index}` })
  const result = historyFindWindow(threadId, hit, rows.length, cursor ? {
    sessionId: threadId, direction: cursor.direction, index: hit,
    anchor: historyRowIdentity(rows[hit]), end: rows.length, endAnchor: historyRowIdentity(rows.at(-1)!),
  } : null, index => rows[index], rows.at(-1))
  if (result.kind !== 'window') return result

  const continuation = (direction: 'older' | 'newer', inner: string | null, adjacent: number): string | null => {
    const local = inner ? historyFindCursor(threadId, { kind: 'gap', cursor: inner }) : null
    const entry = local ? detail.rows[local.index] : undefined
    const turnId = entry?.turnId ?? turns[adjacent]?.id
    if (!turnId || adjacent >= end && !entry) return null
    return JSON.stringify({
      kind: 'codex-find', threadId, endTurnId: turns[end].id, turnId, direction,
      row: entry?.index ?? (direction === 'older' ? -1 : 0),
      anchor: entry && historyRowIdentity(entry.row),
    })
  }
  const older = continuation('older', result.window.older, detail.from - 1)
  const newer = continuation('newer', result.window.newer, detail.until)
  // At a chunk boundary the next row may be outside the detailed slice.
  // Its turn summary still supplies the activity window's upper time.
  const nextSummary = turns[detail.until]
  const nextTime = nextSummary?.startedAt == null ? Infinity : toEpochMs(nextSummary.startedAt)
  return {
    ...result, page: { ...result.page, before: older }, window: { older, newer },
    until: Math.min(result.until, nextTime),
  }
}
