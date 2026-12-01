import { z } from 'zod'
import type { AgentId } from '@solus/contracts/types'
import { historyPageIsFull, startsHistoryTurn, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'

export interface HistorySegment {
  provider: AgentId
  sessionId: string | null
  projectPath?: string
  divider?: SessionLoadMessage
}

const cursorSchema = z.object({
  scope: z.string(),
  segment: z.number().int().nonnegative(),
  prefix: z.string(),
  before: z.string().optional(),
})

function providerPrefix(segments: HistorySegment[], index: number): string {
  return JSON.stringify(segments.slice(0, index + 1).map((segment) => [segment.provider, segment.sessionId]))
}

export function readProviderHistoryCursor(scope: string, segments: HistorySegment[], before: string) {
  const cursor = cursorSchema.parse(JSON.parse(before))
  if (cursor.scope !== scope || cursor.segment >= segments.length || cursor.prefix !== providerPrefix(segments, cursor.segment)) {
    throw new Error('Session history changed. Reopen the session to load earlier messages.')
  }
  return cursor
}

/** Walk lineage from newest to oldest, `turnLimit` user turns at a time. A
 * provider ends its page early at a turn start once the page is full, and the walk
 * does not start an older segment once the page holds a full budget of rows or
 * bytes. Bytes are counted on the rows as returned. The page keeps the newest
 * rows, so one page holds less than two budgets.
 * A cursor is tied to the resolved lineage, so it cannot silently page another
 * session or a rewritten chain. */
export async function loadHistoryPage(
  scope: string,
  segments: HistorySegment[],
  turnLimit: number,
  before: string | undefined,
  read: (segment: HistorySegment, turnLimit: number, before?: string) => Promise<ProviderHistoryPage>,
): Promise<ProviderHistoryPage> {
  const cursor = before ? readProviderHistoryCursor(scope, segments, before) : null
  let index = cursor?.segment ?? segments.length - 1
  let providerCursor = cursor?.before
  let messages: SessionLoadMessage[] = []
  let turns = 0
  let bytes = 0
  while (index >= 0) {
    const segment = segments[index]
    const page = segment.sessionId
      ? await read(segment, Math.max(1, turnLimit - turns), providerCursor)
      : { messages: [], before: null }
    messages = page.messages.concat(messages)
    if (page.before !== null) {
      return { messages, before: JSON.stringify({ scope, segment: index, prefix: providerPrefix(segments, index), before: page.before }) }
    }
    if (index > 0) {
      turns += page.messages.filter(startsHistoryTurn).length
      for (const message of page.messages) bytes += Buffer.byteLength(JSON.stringify(message))
    }
    if (segment.divider) messages.unshift(segment.divider)
    index--
    providerCursor = undefined
    if ((turns >= turnLimit || historyPageIsFull(messages.length, bytes)) && index >= 0) {
      return { messages, before: JSON.stringify({ scope, segment: index, prefix: providerPrefix(segments, index) }) }
    }
  }
  return { messages, before: null }
}
