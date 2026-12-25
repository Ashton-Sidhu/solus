import { isAgentNotice } from '@solus/client-core/conversation-notices'
import { parseOrchestrationItems } from '@solus/contracts/session-exchange'
import { startsHistoryTurn, type SessionHistoryPage, type WireSessionLoadMessage } from '@solus/contracts/session-history'

function hasPrompt(row: WireSessionLoadMessage): boolean {
  if (!startsHistoryTurn(row) || row.activity || row.questionAnswer || row.compaction) return false
  const text = row.turnItem && 'text' in row.turnItem ? row.turnItem.text : row.content
  if (row.attachedFilePaths?.length || row.imageAttachments?.length || row.imageAttachmentRefs?.length) return true
  return !!text.trim() && !isAgentNotice(text) && !parseOrchestrationItems(text)
}

// A single collapsed turn can span many transport pages. Publish it once, with its prompt.
export async function readThroughPrompt(
  cursor: string,
  read: (before: string) => Promise<SessionHistoryPage | null>,
  current: () => boolean,
): Promise<SessionHistoryPage | null> {
  const seen = new Set<string>()
  const pages: SessionHistoryPage[] = []
  while (current()) {
    seen.add(cursor)
    const page = await read(cursor)
    if (!page || !current()) return null
    if (page.before && seen.has(page.before)) throw new Error('The host repeated a history cursor.')
    if (!page.before || page.messages.some(hasPrompt)) {
      if (!pages.length) return page
      pages.push(page)
      pages.reverse()
      return {
        before: page.before,
        messages: pages.flatMap(part => part.messages),
        turnDiffs: pages.flatMap(part => part.turnDiffs ?? []),
      }
    }
    pages.push(page)
    cursor = page.before
  }
  return null
}
