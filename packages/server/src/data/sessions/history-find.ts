import { createHash } from 'node:crypto'
import { z } from 'zod'
import { foldHistoryFindText, startsHistoryTurn, type HistoryFindHit, type HistoryFindRequest, type HistoryFindWindow, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { searchTargetMatches } from '@solus/contracts/session-search'

export const HISTORY_FIND_WINDOW_ROWS = 150
const WINDOW_BYTES = 512 * 1024
const MAX_HITS = 2000
const MAX_OCCURRENCES_PER_HIT = 1000

const cursorSchema = z.object({
  sessionId: z.string(),
  direction: z.enum(['older', 'newer']),
  index: z.number().int().nonnegative(),
  anchor: z.string(),
  end: z.number().int().positive(),
  endAnchor: z.string(),
})

export function historyRowIdentity(row: SessionLoadMessage): string {
  return createHash('sha256').update(JSON.stringify([
    row.messageId ?? row.toolId ?? row.toolResultForId,
    row.role, row.messageId ? null : row.content, row.messageId ? null : row.timestamp,
  ])).digest('base64url')
}

function searchable(row: SessionLoadMessage): boolean {
  return (row.role === 'user' || row.role === 'assistant') && !row.toolName && !row.parentToolUseId
}

function count(text: string, needle: string): number {
  let occurrences = 0
  for (let at = text.indexOf(needle); at !== -1 && occurrences < MAX_OCCURRENCES_PER_HIT; at = text.indexOf(needle, at + needle.length)) occurrences++
  return occurrences
}

export type HistoryFindResult<T extends SessionLoadMessage> =
  | { kind: 'hits'; hits: HistoryFindHit[] }
  | { kind: 'missing' }
  | { kind: 'window'; page: ProviderHistoryPage & { messages: T[] }; window: HistoryFindWindow; until: number; anchorId?: string }

export function historyFindCursor(sessionId: string, request: HistoryFindRequest) {
  if (request.kind !== 'gap') return null
  const cursor = cursorSchema.parse(JSON.parse(request.cursor))
  if (cursor.sessionId !== sessionId || cursor.index >= cursor.end) throw changedHistory()
  return cursor
}

export type HistoryFindCursor = NonNullable<ReturnType<typeof historyFindCursor>>

function changedHistory(): Error {
  return new Error('Session history changed. Find the message again.')
}

export function validateHistoryFindCursor(cursor: HistoryFindCursor | null, anchor?: SessionLoadMessage, endAnchor?: SessionLoadMessage): void {
  if (cursor && (!anchor || !endAnchor || historyRowIdentity(anchor) !== cursor.anchor || historyRowIdentity(endAnchor) !== cursor.endAnchor)) {
    throw changedHistory()
  }
}

export function historyFindHits(sessionId: string, rows: Iterable<SessionLoadMessage>, text: string): HistoryFindHit[] {
  const needle = foldHistoryFindText(text)
  const hits: HistoryFindHit[] = []
  for (const row of rows) {
    if (!searchable(row)) continue
    const occurrences = count(foldHistoryFindText(row.content), needle)
    if (occurrences) hits.push({
      target: {
        sourceSessionId: row.sourceSessionId ?? sessionId,
        messageId: row.messageId ?? null,
        role: row.role,
        timestamp: row.timestamp,
        text: row.content.slice(0, 160),
      },
      occurrences,
    })
    if (hits.length >= MAX_HITS) break
  }
  return hits
}

/**
 * The normal paging cursor identifies the boundary of the mounted recent
 * history. Resolve it once using the last row of the page below that boundary.
 * Detached cursors retain the boundary and validate both ends on every read.
 */
export async function readHistoryFind<T extends SessionLoadMessage>(
  sessionId: string,
  request: HistoryFindRequest,
  readRows: () => Promise<T[]>,
  readBelow: () => Promise<{ messages: SessionLoadMessage[] }>,
): Promise<HistoryFindResult<T>> {
  const cursor = historyFindCursor(sessionId, request)
  const [rows, below] = await Promise.all([readRows(), cursor ? null : readBelow()])
  let end = cursor?.end ?? 0
  if (!cursor) {
    const last = below?.messages.at(-1)
    if (last) {
      const anchor = historyRowIdentity(last)
      end = rows.findLastIndex(row => historyRowIdentity(row) === anchor) + 1
      if (!end) throw new Error('The history boundary changed. Reopen the conversation to find earlier messages.')
    }
  }

  if (request.kind === 'search') return { kind: 'hits', hits: historyFindHits(sessionId, rows.slice(0, end), request.text) }

  const target = request.kind === 'jump' ? request.target : undefined
  const hit = cursor?.index ?? rows.findIndex((row, index) => index < end && searchable(row) &&
    (target && ('entryId' in target ? row.messageId === target.entryId : searchTargetMatches(target, row))))
  if (hit < 0 || hit >= end) return { kind: 'missing' }

  return historyFindWindow(sessionId, hit, end, cursor, index => rows[index], rows[end - 1])
}

/** The reader supplies a slice around the anchor, including its adjacent cursors. */
export function historyFindWindow<T extends SessionLoadMessage>(
  sessionId: string, hit: number, end: number, cursor: HistoryFindCursor | null,
  rowAt: (index: number) => T | undefined, endRow: T | undefined,
): HistoryFindResult<T> {
  const hitRow = rowAt(hit)
  validateHistoryFindCursor(cursor, hitRow, endRow)
  if (!hitRow || !endRow || hit >= end) return { kind: 'missing' }
  const endAnchor = historyRowIdentity(endRow)
  const makeCursor = (direction: 'older' | 'newer', index: number): string | null => {
    const row = rowAt(index)
    if (!row) throw changedHistory()
    return JSON.stringify({ sessionId, direction, index, end, anchor: historyRowIdentity(row), endAnchor })
  }
  let start = hit
  let stop = hit + 1
  let bytes = Buffer.byteLength(JSON.stringify(hitRow))
  const grow = (direction: 'older' | 'newer', rowLimit: number, byteLimit: number) => {
    while (stop - start < rowLimit && bytes < byteLimit) {
      const index = direction === 'older' ? start - 1 : stop
      if (index < 0 || index >= end) break
      const row = rowAt(index)
      if (!row) break
      const size = Buffer.byteLength(JSON.stringify(row))
      if (bytes + size > byteLimit) break
      if (direction === 'older') start--
      else stop++
      bytes += size
    }
  }
  if (!cursor) {
    grow('older', HISTORY_FIND_WINDOW_ROWS / 2, Math.max(bytes, WINDOW_BYTES / 2))
    grow('newer', HISTORY_FIND_WINDOW_ROWS, WINDOW_BYTES)
  } else {
    grow(cursor.direction, HISTORY_FIND_WINDOW_ROWS, WINDOW_BYTES)
  }

  // Prefer a turn boundary where there is one in the selected range. When a
  // single long turn fills a page, its row boundary is still resumable.
  if (cursor?.direction !== 'newer') {
    for (let index = start; index <= hit; index++) {
      if (startsHistoryTurn(rowAt(index)!)) { start = index; break }
    }
  }
  if (cursor?.direction !== 'older') stop = stopAtTurnBoundary(rowAt, hit, stop, end)
  const messages: T[] = []
  for (let index = start; index < stop; index++) {
    const row = rowAt(index)!
    messages.push(row.messageId ? row : { ...row, messageId: `history-position:${index}` })
  }
  const older = start > 0 ? makeCursor('older', start - 1) : null
  return {
    kind: 'window',
    anchorId: messages[hit - start].messageId,
    page: { messages, before: older },
    window: { older, newer: stop < end ? makeCursor('newer', stop) : null },
    until: rowAt(stop)?.timestamp ?? Infinity,
  }
}

function stopAtTurnBoundary(
  rowAt: (position: number) => SessionLoadMessage | undefined, hit: number, stop: number, end: number,
): number {
  const next = rowAt(stop)
  if (stop >= end || !next || startsHistoryTurn(next)) return stop
  for (let index = stop - 1; index > hit; index--) {
    if (startsHistoryTurn(rowAt(index)!)) return index
  }
  return stop
}
