import { z } from 'zod'
import { historyPageIsFull, historyPageMustCut, type ProviderHistoryPage, type SessionLoadMessage } from '@solus/contracts/session-history'
import { CODEX_ITEM_PAGE, type CodexItemsListParams, type CodexItemsListResponse } from './codex-history'
import { codexItemToMessage, completeCodexTurnMessages, toEpochMs, type CodexHistoryItem, type CodexTurnHistory } from './codex-utils'
import { OpeningHistory } from '../opening-history'
import { LazyPageByteBudget } from '../jsonl-tail-reader'

const CONCURRENT_TURN_READS = 10
const OPENING_ITEMS = 32

type ReadItems = (params: CodexItemsListParams) => Promise<CodexItemsListResponse>

const cursorSchema = z.object({
  turn: z.string(),
  items: z.string().optional(),
  skip: z.number().int().positive().optional(),
  last: z.string().optional(),
})
type Cursor = z.infer<typeof cursorSchema>

class PageBudget {
  private rows = 0
  private bytes = 0
  private readonly tracker = new LazyPageByteBudget(estimateCodexItemBytes)
  private readonly opening?: OpeningHistory

  constructor(turns?: CodexTurnHistory[]) {
    if (turns?.at(-1)?.status === 'completed' && turns.every(turn => turn.id)) this.opening = new OpeningHistory()
  }

  get parallelReads(): number {
    return this.opening && this.rows === 0 ? 1 : CONCURRENT_TURN_READS
  }

  get itemLimit(): number {
    return this.opening ? OPENING_ITEMS : CODEX_ITEM_PAGE
  }

  add(item: CodexHistoryItem, startedAt: number): SessionLoadMessage | null {
    this.bytes = this.tracker.add(item)
    const message = codexItemToMessage(item, startedAt)
    if (message) {
      this.rows++
      this.opening?.add(message)
    }
    return message
  }

  mustCut(atPageEnd: boolean): boolean {
    return historyPageMustCut(this.rows, this.bytes) || (atPageEnd && this.opening?.full(this.rows, this.bytes, true) === true)
  }

  get full(): boolean {
    return historyPageIsFull(this.rows, this.bytes) || this.opening?.full(this.rows, this.bytes, true) === true
  }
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

async function readItemPage(threadId: string, turn: CodexTurnHistory, readItems: ReadItems, cursor: string | undefined, limit = CODEX_ITEM_PAGE): Promise<CodexItemsListResponse> {
  if (turn.itemsView === 'summary' || turn.itemsView === 'notLoaded') {
    if (!turn.id) throw new Error('Codex history summary has no turn id')
    return readItems({ threadId, turnId: turn.id, cursor, limit, sortDirection: 'desc' })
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
      const message = budget.add(item, startedAt)
      if (message) newest.push(message)
      const atPageEnd = entry + 1 === page.data.length
      if (turn.id && (!atPageEnd || page.nextCursor) && budget.mustCut(atPageEnd)) {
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
  const budget = new PageBudget(turns)
  const snapshots = new Map<number, { count: number; before: string | null }>()
  let nextLimitIndex = 0
  let complete = 0
  const firstIndex = turns.length - 1
  const lastIndex = Math.max(0, firstIndex - maxTurnLimit + 1)
  let nextIndex = firstIndex
  const pending: Array<Promise<PromiseSettledResult<CodexItemsListResponse>>> = []
  for (let index = firstIndex; index >= 0; index--) {
    while (pending.length < budget.parallelReads && nextIndex >= lastIndex) {
      const turn = turns[nextIndex]
      pending.push(readItemPage(threadId, turn, readItems, undefined, budget.itemLimit).then(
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
    const isFull = budget.full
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

function pageStart(turns: CodexTurnHistory[], before?: string) {
  if (before === undefined) return { firstIndex: turns.length - 1 }
  const cursor = parseCursor(before)
  const boundary = turns.findIndex(turn => turn.id === cursor.turn)
  if (boundary < 0) throw historyChanged()
  return cursor.skip ? { firstIndex: boundary, cursor } : { firstIndex: boundary - 1 }
}

export async function loadCodexHistoryPage(
  threadId: string,
  turns: CodexTurnHistory[],
  readItems: ReadItems,
  turnLimit: number,
  before?: string,
): Promise<ProviderHistoryPage> {
  if (before === undefined && turnLimit > 1 && turnLimit <= 5) {
    const pages = await loadCodexHistoryPages(threadId, turns, readItems, [turnLimit])
    return pages.get(turnLimit)!
  }
  const { firstIndex, cursor } = pageStart(turns, before)
  let resume = cursor
  const loaded: SessionLoadMessage[][] = []
  const budget = new PageBudget()
  let complete = 0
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
    if ((++complete >= turnLimit || budget.full) && index > 0) {
      return { messages: loaded.reverse().flat(), before: turn.id ? JSON.stringify({ turn: turn.id }) : null }
    }
  }
  return { messages: loaded.reverse().flat(), before: null }
}
