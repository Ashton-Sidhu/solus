import type { CodexAppServerClient } from './codex-agent'
import type { CodexTurnHistory } from './codex-utils'
import type { Turn } from './generated/v2/Turn'

interface CodexTurnsListParams {
  threadId: string
  cursor?: string
  limit: number
  sortDirection: 'asc' | 'desc'
  itemsView: 'summary'
}

interface CodexTurnsListResponse<T = Turn> {
  data: T[]
  nextCursor?: string | null
}

const TURN_PAGE = 200

export async function loadCodexTurns(client: Pick<CodexAppServerClient, 'request'>, threadId: string, timeoutMs?: number): Promise<Turn[]> {
  const turns: Turn[] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await client.request<CodexTurnsListResponse, CodexTurnsListParams>('thread/turns/list', {
      threadId, cursor, limit: TURN_PAGE, sortDirection: 'asc', itemsView: 'summary',
    }, timeoutMs)
    turns.push(...page.data)
    cursor = page.nextCursor ?? undefined
    if (cursor && seenCursors.has(cursor)) throw new Error('Codex history repeated a turn cursor')
    if (cursor) seenCursors.add(cursor)
  } while (cursor)
  return turns
}

export async function loadCodexTurnWindow(client: Pick<CodexAppServerClient, 'request'>, threadId: string, beforeTurnId: string | undefined, count: number): Promise<CodexTurnHistory[]> {
  const newestFirst: CodexTurnHistory[] = []
  let boundary = beforeTurnId === undefined ? -1 : undefined
  const wanted = () => boundary === undefined ? undefined : boundary + 1 + count + 1
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  do {
    const target = wanted()
    const page = await client.request<CodexTurnsListResponse<CodexTurnHistory>, CodexTurnsListParams>('thread/turns/list', {
      threadId, cursor, limit: target === undefined ? TURN_PAGE : target - newestFirst.length, sortDirection: 'desc', itemsView: 'summary',
    })
    newestFirst.push(...page.data)
    if (boundary === undefined) {
      const index = newestFirst.findIndex((turn) => turn.id === beforeTurnId)
      if (index >= 0) boundary = index
    }
    cursor = page.nextCursor ?? undefined
    if (cursor && seenCursors.has(cursor)) throw new Error('Codex history repeated a turn cursor')
    if (cursor) seenCursors.add(cursor)
  } while (cursor && newestFirst.length < (wanted() ?? Number.POSITIVE_INFINITY))
  return newestFirst.slice(0, wanted()).reverse()
}
