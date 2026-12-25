import { isAgentNotice } from '@solus/client-core/conversation-notices'
import { parseOrchestrationItems } from '@solus/contracts/session-exchange'
import { startsHistoryTurn, HISTORY_PAGE_BYTES, HISTORY_PAGE_ROWS, type SessionLoadMessage } from '@solus/contracts/session-history'

const MAX_PAGES_PER_JUMP = 4

type HistoryRows<T> = { messages: T[]; before: string | null }

export async function readHistoryThroughEntry<T extends SessionLoadMessage>(
  read: (before?: string) => Promise<HistoryRows<T>>,
  before: string | undefined,
  throughEntryId: string | undefined,
  compactTurns = false,
): Promise<HistoryRows<T>> {
  const first = await read(before)
  if (!throughEntryId && !compactTurns) return first
  const pages = [first.messages]
  const seen = new Set([before])
  let current = first
  let rows = first.messages.length
  let bytes = 0
  while (current.before !== null) {
    if (seen.has(current.before)) throw new Error('Session history did not advance.')
    if (throughEntryId ? current.messages.some(row => row.messageId === throughEntryId)
      : current.messages.some(row => startsHistoryTurn(row) && !row.activity && !row.questionAnswer && !row.compaction &&
          !isAgentNotice(row.content) && !parseOrchestrationItems(row.content))) break
    if (pages.length >= MAX_PAGES_PER_JUMP || rows >= HISTORY_PAGE_ROWS) break
    if (pages.length === 1) bytes = Buffer.byteLength(JSON.stringify(first.messages))
    if (bytes >= HISTORY_PAGE_BYTES) break
    seen.add(current.before)
    const older = await read(current.before)
    rows += older.messages.length
    bytes += Buffer.byteLength(JSON.stringify(older.messages))
    if (rows > HISTORY_PAGE_ROWS || bytes > HISTORY_PAGE_BYTES) break
    pages.push(older.messages)
    current = older
  }
  return pages.length === 1 ? first : { messages: pages.reverse().flat(), before: current.before }
}
