import { isSessionBusyStatus } from '@solus/contracts/types'
import { Listeners } from '../../../lib/listeners'
import type { ConversationMeta, ConversationStore, FeedChange } from '../conversation-store'
import type { TranscriptItem } from '../lib/transcript-model'
import { COMPACT_COMMAND, feedEntryOf, type FeedEntry } from './feed-entry'
import { FeedExpansion } from './feed-expansion'
import { LIVE_ACTIVITY_ROW_KEY, rowItemIds, type FeedRow, type QueuedPromptRow, type ToolCallVisibility, type UserRow } from './feed-rows'
import { buildTurnRows, type Turn, type TurnRows } from './turn-rows'

export interface QueuedPromptKey {
  readonly key: string
  readonly source: QueuedPromptRow['source']
  readonly showsSending: boolean
}

export interface FeedSourceState {
  readonly isBusy: boolean
  readonly historyGapOrdinal: number | null
  readonly queued: readonly QueuedPromptKey[]
}

export interface FeedSource {
  readonly sessionId: string
  order(): readonly string[]
  item(id: string): TranscriptItem | undefined
  subscribeFeed(listener: (change: FeedChange) => void): () => void
  state(): FeedSourceState
  subscribeState(listener: () => void): () => void
  isLiveAppHeld?(toolId: string): boolean
}

export interface FeedSummary {
  readonly hasRows: boolean
  readonly hasPrompt: boolean
  readonly hasCompactablePrompt: boolean
  readonly latestPromptId: string | null
  readonly isWorking: boolean
}

interface BuiltTurn {
  turn: Turn
  isLastTurn: boolean
  isWorking: boolean
  workingPromptId: string | null
  visibility: ToolCallVisibility
  isStale: boolean
  isOwnPrompt: boolean
  isCompactablePrompt: boolean
  built: TurnRows
  groupedHead: UserRow | null
  rowStart: number
}

const IDLE_STATE: FeedSourceState = { isBusy: false, historyGapOrdinal: null, queued: [] }
const NO_ROWS: readonly FeedRow[] = []
const NONE_ENTRY: FeedEntry = { type: 'none', signature: 'none' }
const EMPTY_SUMMARY: FeedSummary = { hasRows: false, hasPrompt: false, hasCompactablePrompt: false, latestPromptId: null, isWorking: false }

export function turnKeyOfPrompt(promptId: string): string {
  return `runless:${promptId}`
}

export function staticFeedSource(sessionId: string, model: { readonly order: readonly string[]; readonly items: ReadonlyMap<string, TranscriptItem> }): FeedSource {
  return {
    sessionId,
    order: () => model.order,
    item: (id) => model.items.get(id),
    subscribeFeed: () => () => {},
    state: () => IDLE_STATE,
    subscribeState: () => () => {},
  }
}

function queuedPromptKeys(meta: ConversationMeta): readonly QueuedPromptKey[] {
  if (!meta.queue.entries.length && !meta.optimisticQueued.length && !meta.pendingText) return IDLE_STATE.queued
  const keys: QueuedPromptKey[] = []
  const seen = new Set<string>()
  for (const entry of meta.queue.entries) {
    const key = entry.clientPromptId ?? entry.queueId
    seen.add(key)
    keys.push({ key, source: 'queue', showsSending: false })
  }
  for (const item of meta.optimisticQueued) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    keys.push({ key: item.id, source: 'optimistic', showsSending: false })
  }
  const pending = meta.pendingText
  if (pending && !seen.has(pending.messageId))
    keys.push({ key: pending.messageId, source: 'sending', showsSending: pending.text.trim().toLowerCase() !== COMPACT_COMMAND })
  return keys
}

function sameQueued(a: readonly QueuedPromptKey[], b: readonly QueuedPromptKey[]): boolean {
  return a.length === b.length && a.every((left, index) => {
    const right = b[index]!
    return left.key === right.key && left.source === right.source && left.showsSending === right.showsSending
  })
}

export function storeFeedSource(store: ConversationStore, isLiveAppHeld?: (toolId: string) => boolean): FeedSource {
  let heldMeta: ConversationMeta | null = null
  let held = IDLE_STATE
  return {
    get sessionId() { return store.controller.run.sessionId },
    order: store.orderSnapshot,
    item: (id) => store.item(id),
    subscribeFeed: (listener) => store.subscribeFeed(listener),
    subscribeState: store.meta.subscribe,
    state: () => {
      const meta = store.metaSnapshotOf()
      if (meta === heldMeta) return held
      heldMeta = meta
      const isBusy = isSessionBusyStatus(meta.status) && !meta.pendingText
      const queued = queuedPromptKeys(meta)
      if (isBusy !== held.isBusy || meta.historyGapOrdinal !== held.historyGapOrdinal || !sameQueued(queued, held.queued))
        held = { isBusy, historyGapOrdinal: meta.historyGapOrdinal, queued }
      return held
    },
    ...(isLiveAppHeld && { isLiveAppHeld }),
  }
}

export class ConversationFeed {
  readonly changes = new Listeners()
  readonly expansion = new FeedExpansion()
  private readonly entries = new WeakMap<TranscriptItem, FeedEntry>()
  private readonly signatures = new Map<string, string>()
  private readonly turnOfItem = new Map<string, BuiltTurn>()
  private readonly queuedRows = new Map<string, QueuedPromptRow>()
  private turns: BuiltTurn[] = []
  private orderLength = 0
  private state: FeedSourceState
  private visibility: ToolCallVisibility
  private rowsValue: readonly FeedRow[] = NO_ROWS
  private summaryValue = EMPTY_SUMMARY
  private tail: FeedRow[] = []
  private readonly stops: (() => void)[]

  constructor(private readonly source: FeedSource, visibility: ToolCallVisibility = 'showAll') {
    this.visibility = visibility
    this.state = source.state()
    this.resegment(0)
    this.stops = [
      source.subscribeFeed((change) => this.onFeedChange(change)),
      source.subscribeState(() => this.onStateChange()),
      this.expansion.subscribe((key) => this.onExpansionChange(key)),
    ]
  }

  rows = (): readonly FeedRow[] => this.rowsValue

  summary = (): FeedSummary => this.summaryValue

  turnKeyOf(itemId: string): string | null {
    return this.turnOfItem.get(itemId)?.turn.key ?? null
  }

  rowIndexOf(itemId: string): number {
    return this.rowsValue.findIndex((row) => rowItemIds(row).includes(itemId))
  }

  setVisibility(visibility: ToolCallVisibility): void {
    if (visibility === this.visibility) return
    this.visibility = visibility
    this.rebuildTurns()
  }

  close(): void {
    for (const stop of this.stops) stop()
  }

  private entryOf = (id: string): FeedEntry => {
    const item = this.source.item(id)
    if (!item) return NONE_ENTRY
    let entry = this.entries.get(item)
    if (!entry) {
      entry = feedEntryOf(item, this.source)
      this.entries.set(item, entry)
    }
    return entry
  }

  private replyText = (id: string): string => {
    const item = this.source.item(id)
    return item?.kind === 'assistant' ? item.text : ''
  }

  private onFeedChange(change: FeedChange): void {
    this.state = this.source.state()
    if (change.order === 'reset' || change.order === 'prepend') {
      this.resegment(0)
      return
    }
    let fromTurn = this.turns.length
    let startsOrEndsTurn = false
    for (const id of change.items) {
      const built = this.turnOfItem.get(id)
      if (!built) continue
      const entry = this.entryOf(id)
      const before = this.signatures.get(id)
      if (entry.signature === before) continue
      startsOrEndsTurn ||= (entry.type === 'prompt') !== (before?.startsWith('prompt:') ?? false)
      this.signatures.set(id, entry.signature)
      built.isStale = true
      fromTurn = Math.min(fromTurn, this.turns.indexOf(built))
    }
    if (startsOrEndsTurn) this.resegment(0)
    else if (change.order === 'append') this.resegment(Math.min(fromTurn, Math.max(0, this.turns.length - 1)))
    else if (fromTurn < this.turns.length) this.rebuildTurns()
  }

  private onStateChange(): void {
    const next = this.source.state()
    if (next === this.state) return
    const gapChanged = next.historyGapOrdinal !== this.state.historyGapOrdinal
    this.state = next
    if (gapChanged) this.resegment(0)
    else this.rebuildTurns()
  }

  private onExpansionChange(key: string): void {
    const turn = key.startsWith('work-group:')
      ? this.turnOfItem.get(key.slice('work-group:'.length))
      : this.turns.find((built) => built.turn.key === key)
    if (!turn) return
    turn.isStale = true
    this.rebuildTurns()
  }

  private resegment(fromTurn: number): void {
    const order = this.source.order()
    const gap = this.state.historyGapOrdinal
    const kept = this.turns.slice(0, fromTurn)
    let start = 0
    for (const built of kept) start += built.turn.ids.length
    const previousByKey = new Map<string, BuiltTurn>()
    for (let index = fromTurn; index < this.turns.length; index += 1) previousByKey.set(this.turns[index]!.turn.key, this.turns[index]!)
    const segments: { key: string; promptId: string | null; ids: string[]; isChanged: boolean }[] = []
    let segment: (typeof segments)[number] | null = null
    for (let index = start; index < order.length; index += 1) {
      const id = order[index]!
      const entry = this.entryOf(id)
      if (entry.type === 'prompt' || segment === null || index === gap) {
        segment = entry.type === 'prompt'
          ? { key: turnKeyOfPrompt(id), promptId: id, ids: [], isChanged: false }
          : { key: `leading-work:${id}`, promptId: null, ids: [], isChanged: false }
        segments.push(segment)
      }
      segment.ids.push(id)
      if (this.signatures.get(id) === entry.signature) continue
      this.signatures.set(id, entry.signature)
      segment.isChanged = true
    }
    if (fromTurn === 0) {
      this.turnOfItem.clear()
      if (order.length < this.orderLength) {
        const present = new Set(order)
        for (const id of this.signatures.keys()) if (!present.has(id)) this.signatures.delete(id)
      }
    }
    this.orderLength = order.length
    this.turns = kept
    for (const { isChanged, ...turn } of segments) {
      const held = previousByKey.get(turn.key)
      const built: BuiltTurn = held && sameIds(held.turn.ids, turn.ids)
        ? held
        : {
            turn, isLastTurn: false, isWorking: false, workingPromptId: null, visibility: this.visibility, isStale: true,
            isOwnPrompt: false, isCompactablePrompt: false, built: held?.built ?? { rows: NO_ROWS, hasRunningWork: false }, groupedHead: null, rowStart: 0,
          }
      built.isStale ||= isChanged
      this.turns.push(built)
      for (const id of turn.ids) this.turnOfItem.set(id, built)
    }
    this.rebuildTurns(fromTurn)
  }

  private rebuildTurns(resegmentedFrom = this.turns.length): void {
    const turns = this.turns
    let firstBuilt = resegmentedFrom
    let latestPrompt: BuiltTurn | null = null
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      if (turns[index]!.turn.promptId !== null) {
        latestPrompt = turns[index]!
        break
      }
    }
    const latestPromptId = latestPrompt?.turn.promptId ?? null
    const latestEntry = latestPromptId === null ? null : this.entryOf(latestPromptId)
    const isWorking = this.state.isBusy && latestEntry?.type === 'prompt' && latestEntry.hasTime
    const workingPromptId = isWorking ? latestPromptId : null
    for (let index = 0; index < turns.length; index += 1) {
      const built = turns[index]!
      const isLastTurn = index === turns.length - 1
      const dependsOnWork = isLastTurn || built.isLastTurn || built.built.hasRunningWork
      if (
        !built.isStale && built.isLastTurn === isLastTurn && built.visibility === this.visibility
        && (!dependsOnWork || (built.isWorking === isWorking && built.workingPromptId === workingPromptId))
      ) continue
      firstBuilt = Math.min(firstBuilt, index)
      const promptEntry = built.turn.promptId === null ? null : this.entryOf(built.turn.promptId)
      const prompt = promptEntry?.type === 'prompt' ? promptEntry : null
      const next = buildTurnRows(built.turn, {
        sessionId: this.source.sessionId, visibility: this.visibility, isWorking, isLastTurn, workingPromptId,
        entry: this.entryOf, replyText: this.replyText, isOpen: this.expansion.isOpen,
      }, built.built.rows)
      built.built = next
      built.isLastTurn = isLastTurn
      built.isWorking = isWorking
      built.workingPromptId = workingPromptId
      built.visibility = this.visibility
      built.isStale = false
      built.isOwnPrompt = !!prompt && prompt.isOwn && !prompt.isCompactCommand
      built.isCompactablePrompt = !!prompt && !prompt.isCompactCommand
    }
    this.assemble(firstBuilt, latestPromptId, isWorking)
  }

  private assemble(firstBuilt: number, latestPromptId: string | null, isWorking: boolean): void {
    const turns = this.turns
    const held = this.rowsValue
    const from = Math.max(0, Math.min(firstBuilt, turns.length) - 1)
    const keptLength = turns[from]?.rowStart ?? 0
    const rows = from === 0 ? [] : held.slice(0, keptLength)
    const tail = this.tailRows()
    const firstTail = tail[0]
    for (let index = from; index < turns.length; index += 1) {
      const built = turns[index]!
      built.rowStart = rows.length
      const turnRows = built.built.rows
      const head = turnRows[0]
      if (!built.isOwnPrompt || head?.kind !== 'user') {
        for (const row of turnRows) rows.push(row)
        continue
      }
      const before = turns[index - 1]
      const after = turns[index + 1]
      const isGroupedWithPrevious = !!before?.isOwnPrompt && before.built.rows.length === 1
      const isGroupedWithNext = turnRows.length === 1 && (after ? after.isOwnPrompt : firstTail?.kind === 'queued-prompt')
      if (!isGroupedWithPrevious && !isGroupedWithNext) rows.push(head)
      else {
        const grouped = built.groupedHead
        if (grouped && grouped.itemId === head.itemId && grouped.isCompactCommand === head.isCompactCommand && grouped.isGroupedWithPrevious === isGroupedWithPrevious && grouped.isGroupedWithNext === isGroupedWithNext)
          rows.push(grouped)
        else {
          built.groupedHead = { ...head, isGroupedWithPrevious, isGroupedWithNext }
          rows.push(built.groupedHead)
        }
      }
      for (let at = 1; at < turnRows.length; at += 1) rows.push(turnRows[at]!)
    }
    const hasRows = rows.length > 0
    for (const row of tail) rows.push(row)
    const hasCompactablePrompt = turns.some((built) => built.isCompactablePrompt)
    const summary = this.summaryValue
    const summaryChanged = summary.hasRows !== hasRows || summary.hasPrompt !== (latestPromptId !== null)
      || summary.hasCompactablePrompt !== hasCompactablePrompt || summary.latestPromptId !== latestPromptId || summary.isWorking !== isWorking
    if (summaryChanged) this.summaryValue = { hasRows, hasPrompt: latestPromptId !== null, hasCompactablePrompt, latestPromptId, isWorking }
    let rowsChanged = rows.length !== held.length
    for (let index = keptLength; !rowsChanged && index < rows.length; index += 1) rowsChanged = rows[index] !== held[index]
    if (rowsChanged) this.rowsValue = rows
    if (rowsChanged || summaryChanged) this.changes.notify()
  }

  private tailRows(): FeedRow[] {
    const queued = this.state.queued
    if (queued.length === 0) {
      if (this.tail.length) {
        this.tail = []
        this.queuedRows.clear()
      }
      return this.tail
    }
    const shown = queued.filter(({ key }) => {
      const signature = this.turnOfItem.has(key) ? this.signatures.get(key) : undefined
      return !signature || signature === 'none'
    })
    const lastTurn = this.turns.at(-1)
    const lastTurnRow = lastTurn?.built.rows.at(-1)
    const followsOwnPrompt = !!lastTurn?.isOwnPrompt && lastTurn.built.rows.length === 1 && lastTurnRow?.kind === 'user'
    const next: FeedRow[] = shown.map(({ key, source }, index) => {
      const isGroupedWithPrevious = index > 0 || followsOwnPrompt
      const isGroupedWithNext = index < shown.length - 1
      const held = this.queuedRows.get(key)
      if (held && held.source === source && held.isGroupedWithPrevious === isGroupedWithPrevious && held.isGroupedWithNext === isGroupedWithNext) return held
      const row: QueuedPromptRow = { kind: 'queued-prompt', key, source, isGroupedWithPrevious, isGroupedWithNext }
      this.queuedRows.set(key, row)
      return row
    })
    for (const key of Array.from(this.queuedRows.keys())) if (!shown.some((queuedKey) => queuedKey.key === key)) this.queuedRows.delete(key)
    const last = shown.at(-1)
    if (last?.showsSending && !this.turns.some((built) => built.built.rows.some((row) => row.kind === 'thinking' || (row.kind === 'turn-fold' && row.isLive)))) {
      const fold = this.tail.find((row) => row.kind === 'sending-fold' && row.promptId === last.key)
      const thinking = this.tail.find((row) => row.kind === 'thinking' && row.promptId === last.key)
      next.push(fold ?? { kind: 'sending-fold', key: `pending-fold:${last.key}`, promptId: last.key })
      next.push(thinking ?? { kind: 'thinking', key: LIVE_ACTIVITY_ROW_KEY, promptId: last.key, isSending: true, continuesWorkLog: false })
    }
    this.tail = next
    return next
  }
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false
  return true
}

