import { z } from 'zod'
import { historyPageMustCut, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { CODEX_ITEM_PAGE, type CodexItemsListParams, type CodexItemsListResponse } from './codex-history'
import { codexItemToMessage, completeCodexTurnMessages, toEpochMs, type CodexHistoryItem, type CodexTurnHistory } from './codex-utils'
import { LazyPageByteBudget } from '../jsonl-tail-reader'

const CONCURRENT_TURN_READS = 10

type ReadItems = (params: CodexItemsListParams) => Promise<CodexItemsListResponse>

const cursorSchema = z.object({
  turn: z.string(),
  items: z.string().optional(),
  skip: z.number().int().positive().optional(),
  last: z.string().optional(),
})
type Cursor = z.infer<typeof cursorSchema>

interface PageBudget {
  rows: number
  bytes: number
  tracker: LazyPageByteBudget<CodexHistoryItem>
}

function codexPageIsFull(budget: PageBudget, turn: CodexTurnHistory, complete: number, cursor?: Cursor): boolean {
  const openingTurns = !cursor && turn.id ? complete : 0
  return budget.tracker.isFull(budget.rows, openingTurns)
}

function estimateCodexItemBytes(item: CodexHistoryItem): number {
  let size = 256
  if (item.text) size += Buffer.byteLength(item.text)
  if (item.aggregatedOutput) size += Buffer.byteLength(item.aggregatedOutput)
  if (item.command) size += Buffer.byteLength(item.command)
  if (item.content?.length) {
    for (const part of item.content) {
      if (part.text) size += Buffer.byteLength(part.text)
      if (part.url) size += Buffer.byteLength(part.url)
    }
  }
  if (item.changes?.length || item.arguments || item.result) return Buffer.byteLength(JSON.stringify(item))
  return size
}

const historyChanged = () => new Error('Session history changed. Reopen the session to load earlier messages.')

function parseCursor(before: string): Cursor {
  try {
    return cursorSchema.parse(JSON.parse(before))
  } catch {
    throw historyChanged()
  }
}

export function historyPageTurnId(before: string | undefined): string | undefined {
  return before === undefined ? undefined : parseCursor(before).turn
}

export function historyPageWholeTurnId(before: string): string | undefined {
  const cursor = parseCursor(before)
  return cursor.skip === undefined ? cursor.turn : undefined
}

async function readItemPage(threadId: string, turn: CodexTurnHistory, readItems: ReadItems, cursor: string | undefined): Promise<CodexItemsListResponse> {
  if (turn.itemsView === 'summary' || turn.itemsView === 'notLoaded') {
    if (!turn.id) throw new Error('Codex history summary has no turn id')
    return readItems({ threadId, turnId: turn.id, cursor, limit: CODEX_ITEM_PAGE, sortDirection: 'desc' })
  }
  return { data: (turn.items ?? []).map((item) => ({ turnId: turn.id ?? '', item })).reverse(), nextCursor: null }
}

async function readTurn(
  threadId: string, turn: CodexTurnHistory, readItems: ReadItems, budget: PageBudget, resume: Cursor | undefined,
  firstPage: CodexItemsListResponse,
): Promise<{ messages: SessionLoadMessage[]; cut?: string }> {
  const startedAt = toEpochMs(turn.startedAt)
  const newest: SessionLoadMessage[] = []
  let items = resume?.items
  let skip = resume?.skip ?? 0
  let last = resume?.last
  const seenCursors = new Set<string>()
  let pendingPage: CodexItemsListResponse | undefined = firstPage
  for (;;) {
    const page = pendingPage ?? await readItemPage(threadId, turn, readItems, items)
    pendingPage = undefined
    if (skip > page.data.length || (last !== undefined && page.data[skip - 1]?.item.id !== last)) throw historyChanged()
    for (let entry = skip; entry < page.data.length; entry++) {
      const { item } = page.data[entry]
      budget.bytes = budget.tracker.add(item)
      const message = codexItemToMessage(item, startedAt)
      if (message) {
        newest.push(message)
        budget.rows++
      }
      const hasOlder = entry + 1 < page.data.length || Boolean(page.nextCursor)
      if (turn.id && hasOlder && historyPageMustCut(budget.rows, budget.bytes)) {
        return { messages: newest.reverse(), cut: JSON.stringify({ turn: turn.id, items, skip: entry + 1, last: item.id }) }
      }
    }
    skip = 0
    last = undefined
    items = page.nextCursor ?? undefined
    if (!items) return { messages: newest.reverse() }
    if (seenCursors.has(items)) throw new Error('Codex history repeated an item cursor')
    seenCursors.add(items)
  }
}

export async function loadCodexHistoryPages(
  threadId: string,
  turns: CodexTurnHistory[],
  readItems: ReadItems,
  turnLimits: readonly number[],
): Promise<Map<number, ProviderHistoryPage>> {
  const sortedLimits = [...new Set(turnLimits.filter((limit) => limit > 0))].sort((a, b) => a - b)
  if (!sortedLimits.length) return new Map()
  const maxTurnLimit = sortedLimits[sortedLimits.length - 1]!
  const loaded: SessionLoadMessage[][] = []
  const budget: PageBudget = { rows: 0, bytes: 0, tracker: new LazyPageByteBudget(estimateCodexItemBytes) }
  const snapshots = new Map<number, { count: number; before: string | null }>()
  let nextLimitIndex = 0
  let complete = 0
  const firstIndex = turns.length - 1
  const lastIndex = Math.max(0, firstIndex - maxTurnLimit + 1)
  let nextIndex = firstIndex
  const pending: Array<Promise<PromiseSettledResult<CodexItemsListResponse>>> = []
  for (let index = firstIndex; index >= 0; index--) {
    while (pending.length < CONCURRENT_TURN_READS && nextIndex >= lastIndex) {
      const turn = turns[nextIndex]
      pending.push(readItemPage(threadId, turn, readItems, undefined).then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason) => ({ status: 'rejected' as const, reason }),
      ))
      nextIndex--
    }
    const firstPage = await pending.shift()!
    if (firstPage.status === 'rejected') throw firstPage.reason
    const turn = turns[index]
    const { messages, cut } = await readTurn(threadId, turn, readItems, budget, undefined, firstPage.value)
    loaded.push(completeCodexTurnMessages(turn, messages))
    complete++
    const isFull = codexPageIsFull(budget, turn, complete)
    while (nextLimitIndex < sortedLimits.length) {
      const limit = sortedLimits[nextLimitIndex]!
      if (!cut && complete < limit && !isFull) break
      const beforeCursor = cut ?? (index > 0 && turn.id ? JSON.stringify({ turn: turn.id }) : null)
      snapshots.set(limit, { count: loaded.length, before: beforeCursor })
      nextLimitIndex++
    }
    if (nextLimitIndex >= sortedLimits.length) break
  }
  const pages = new Map<number, ProviderHistoryPage>()
  const clonesRows = sortedLimits.length > 1
  for (const limit of sortedLimits) {
    const snapshot = snapshots.get(limit) ?? { count: loaded.length, before: null }
    const ordered = loaded.slice(0, snapshot.count).reverse().flat()
    pages.set(limit, {
      messages: clonesRows ? ordered.map((row) => ({ ...row })) : ordered,
      before: snapshot.before,
    })
  }
  return pages
}

export async function loadCodexHistoryPage(
  threadId: string,
  turns: CodexTurnHistory[],
  readItems: ReadItems,
  turnLimit: number,
  before?: string,
): Promise<ProviderHistoryPage> {
  const cursor = before === undefined ? undefined : parseCursor(before)
  const boundary = cursor ? turns.findIndex((turn) => turn.id === cursor.turn) : turns.length
  if (boundary < 0) throw historyChanged()
  let resume = cursor?.skip ? cursor : undefined
  const loaded: SessionLoadMessage[][] = []
  const budget: PageBudget = { rows: 0, bytes: 0, tracker: new LazyPageByteBudget(estimateCodexItemBytes) }
  let complete = 0
  const firstIndex = resume ? boundary : boundary - 1
  const lastIndex = Math.max(0, firstIndex - turnLimit + 1)
  let nextIndex = firstIndex
  const pending: Array<Promise<PromiseSettledResult<CodexItemsListResponse>>> = []
  for (let index = firstIndex; index >= 0; index--) {
    while (pending.length < CONCURRENT_TURN_READS && nextIndex >= lastIndex) {
      const turn = turns[nextIndex]
      const items = nextIndex === firstIndex ? resume?.items : undefined
      pending.push(readItemPage(threadId, turn, readItems, items).then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason) => ({ status: 'rejected' as const, reason }),
      ))
      nextIndex--
    }
    const firstPage = await pending.shift()!
    if (firstPage.status === 'rejected') throw firstPage.reason
    const turn = turns[index]
    const { messages, cut } = await readTurn(threadId, turn, readItems, budget, resume, firstPage.value)
    loaded.push(resume ? messages : completeCodexTurnMessages(turn, messages))
    resume = undefined
    if (cut) return { messages: loaded.reverse().flat(), before: cut }
    complete++
    if ((complete >= turnLimit || codexPageIsFull(budget, turn, complete, cursor)) && index > 0) {
      return { messages: loaded.reverse().flat(), before: turn.id ? JSON.stringify({ turn: turn.id }) : null }
    }
  }
  return { messages: loaded.reverse().flat(), before: null }
}
