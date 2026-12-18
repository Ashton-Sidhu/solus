import type { SessionLoadMessage } from '@solus/contracts/session-history'
import { codexItemToMessage, codexTurnStartedAt, codexTurnToMessages, completeCodexTurnMessages, type CodexHistoryItem, type CodexTurnHistory } from './codex-utils'


export interface CodexItemsListParams {
  threadId: string
  turnId: string
  cursor?: string
  limit: number
  sortDirection: 'desc'
}

export interface CodexItemsListResponse {
  data: Array<{ turnId: string; item: CodexHistoryItem }>
  nextCursor?: string | null
}

export const CODEX_ITEM_PAGE = 200

export async function loadCodexHistory(
  threadId: string,
  turns: CodexTurnHistory[],
  readItems: (params: CodexItemsListParams) => Promise<CodexItemsListResponse>,
  limit?: number,
): Promise<SessionLoadMessage[]> {
  const cap = limit && limit > 0 ? limit : Infinity
  const loaded: SessionLoadMessage[][] = []
  let count = 0
  for (let index = turns.length - 1; index >= 0 && count < cap; index--) {
    const turn = turns[index]
    let messages: SessionLoadMessage[]
    if (turn.itemsView === 'summary' || turn.itemsView === 'notLoaded') {
      if (!turn.id) throw new Error('Codex history summary has no turn id')
      const newestMessages: SessionLoadMessage[] = []
      const startedAt = codexTurnStartedAt(turn)
      let cursor: string | undefined
      const seenCursors = new Set<string>()
      do {
        const page = await readItems({
          threadId, turnId: turn.id, cursor,
          limit: Math.min(CODEX_ITEM_PAGE, cap - count - newestMessages.length), sortDirection: 'desc',
        })
        for (const entry of page.data) {
          const message = codexItemToMessage(entry.item, startedAt)
          if (message) newestMessages.push(message)
        }
        cursor = page.nextCursor ?? undefined
        if (cursor && seenCursors.has(cursor)) throw new Error('Codex history repeated an item cursor')
        if (cursor) seenCursors.add(cursor)
      } while (cursor && newestMessages.length < cap - count)
      messages = completeCodexTurnMessages(turn, newestMessages.reverse())
    } else {
      messages = codexTurnToMessages(turn)
    }
    loaded.push(messages)
    count += messages.length
  }
  const messages = loaded.reverse().flat()
  return messages.length > cap ? messages.slice(-cap) : messages
}
