import { createUpdateFolder, isRunTurn } from '@solus/client-core/background-updates'
import { buildTurns, groupMessages, opensSegment, runContinuesBefore, runIsLive, withoutProviderRoundTrips, type GroupedItem } from '@solus/client-core/conversation-turns'
import { joinsUserBurst } from '@solus/client-core/user-burst'
import { hostNoticeKind } from '@solus/client-core/host-notice'
import { Listeners } from '../../../lib/listeners'
import type { ConversationMeta, ConversationStore, FeedChange } from '../conversation-store'
import type { TranscriptItem } from '../lib/transcript-model'
import { COMPACT_COMMAND, feedEntryOf, type FeedEntry, type FeedEntryContext } from './feed-entry'
import { FeedExpansion } from './feed-expansion'
import { LIVE_ACTIVITY_ROW_KEY, rowItemIds, type FeedRow, type QueuedPromptRow, type ToolCallVisibility, type UserRow } from './feed-rows'
import { buildTurnRows, turnKey, turnKeyOfPrompt, type FeedTurn, type TurnResources } from './turn-rows'

export interface QueuedPromptKey {
  readonly key: string
  readonly source: QueuedPromptRow['source']
  readonly showsSending: boolean
}

export interface FeedSourceState {
  readonly isBusy: boolean
  readonly isAwaitingInput?: boolean
  readonly historyGapOrdinal: number | null
  readonly queued: readonly QueuedPromptKey[]
}

export interface FeedSource extends FeedEntryContext {
  order(): readonly string[]
  item(id: string): TranscriptItem | undefined
  subscribeFeed(listener: (change: FeedChange) => void): () => void
  state(): FeedSourceState
  subscribeState(listener: () => void): () => void
}

export interface FeedSummary {
  readonly lastTurnAt: number
  readonly hasRows: boolean
  readonly hasPrompt: boolean
  readonly latestPromptId: string | null
  readonly isWorking: boolean
}

interface TurnHome {
  segment: BuiltTurn
  turn: FeedTurn
}

interface BuiltTurn {
  index: number
  key: string
  promptId: string | null
  ids: string[]
  grouped: GroupedItem<FeedEntry>[]
  turns: FeedTurn[]
  shown: FeedTurn[]
  rowsOf: FeedTurn[] | null
  isAwaitingInput: boolean
  isLastTurn: boolean
  isWorking: boolean
  workingPromptId: string | null
  visibility: ToolCallVisibility
  afterGap: boolean
  nextPromptAt: number
  nextStartedAt: number | null
  resources?: TurnResources
  isStale: boolean
  isOwnPrompt: boolean
  rows: readonly FeedRow[]
  groupedHead: UserRow | null
  rowStart: number
}

const IDLE_STATE: FeedSourceState = { isBusy: false, historyGapOrdinal: null, queued: [] }
const NO_ROWS: readonly FeedRow[] = []
const EMPTY_SUMMARY: FeedSummary = { lastTurnAt: 0, hasRows: false, hasPrompt: false, latestPromptId: null, isWorking: false }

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
    hasComposer: true,
    get currentUserId() { return store.controller.currentUserId },
    get sessionId() { return store.controller.run.sessionId },
    order: store.orderSnapshot,
    item: (id) => store.item(id),
    subscribeFeed: (listener) => store.subscribeFeed(listener),
    subscribeState: store.meta.subscribe,
    state: () => {
      const meta = store.metaSnapshotOf()
      if (meta === heldMeta) return held
      heldMeta = meta
      const isBusy = runIsLive(meta.status) && !meta.pendingText
      const isAwaitingInput = meta.status === 'awaiting_input'
      const queued = queuedPromptKeys(meta)
      if (isBusy !== held.isBusy || isAwaitingInput !== held.isAwaitingInput || meta.historyGapOrdinal !== held.historyGapOrdinal || !sameQueued(queued, held.queued))
        held = { isBusy, isAwaitingInput, historyGapOrdinal: meta.historyGapOrdinal, queued }
      return held
    },
    ...(isLiveAppHeld && { isLiveAppHeld }),
  }
}

export class ConversationFeed {
  readonly changes = new Listeners()
  readonly expansion = new FeedExpansion()
  private readonly entries = new WeakMap<TranscriptItem, FeedEntry | null>()
  private readonly indexedEntries = new Map<string, FeedEntry | null>()
  private readonly turnOfItem = new Map<string, BuiltTurn>()
  private readonly queuedRows = new Map<string, QueuedPromptRow>()
  private turns: BuiltTurn[] = []
  private resources: TurnResources = { snapshots: [], artifacts: [], latestOnly: false }
  private orderLength = 0
  private firstLive = 0
  private state: FeedSourceState
  private visibility: ToolCallVisibility
  private foldsUpdates = false
  private readonly foldUpdates = createUpdateFolder<FeedEntry>()
  private rowsValue: readonly FeedRow[] = NO_ROWS
  private summaryValue = EMPTY_SUMMARY
  private tail: FeedRow[] = []
  private readonly stops: (() => void)[]

  constructor(private readonly source: FeedSource, visibility: ToolCallVisibility = 'showAll') {
    this.visibility = visibility
    this.state = source.state()
    this.indexTurns('reset')
    this.stops = [
      source.subscribeFeed((change) => this.onFeedChange(change)),
      source.subscribeState(() => this.onStateChange()),
      this.expansion.subscribe((key) => this.onExpansionChange(key)),
    ]
  }

  refreshCopy(): void {
    this.indexTurns('reset')
  }

  rows = (): readonly FeedRow[] => this.rowsValue

  summary = (): FeedSummary => this.summaryValue

  openingPromptKey(): string | null {
    const latest = this.turns.findLast(built => built.shown.length > 0)
    const head = latest?.rows[0]
    return latest?.isOwnPrompt && head?.kind === 'user' && latest.shown.at(-1)?.lead?.kind === 'user' ? head.key : null
  }

  turnKeyOf(itemId: string): string | null {
    const segment = this.turnOfItem.get(itemId)
    if (!segment) return null
    const turn = segment.turns.length > 1 && segment.turns.find(turn => turn.id === itemId || [...turn.body, ...turn.tail].some(item => 'message' in item
      ? item.message.id === itemId : (item.kind === 'tool-group' ? item.steps : item.messages).some(message => message.id === itemId))) || segment.turns[0]
    return turn ? turnKey(this.homeOf(segment, turn).turn) : segment.key
  }

  private homeOf(segment: BuiltTurn, turn: FeedTurn): TurnHome {
    for (let index = segment.index; index >= 0; index -= 1) {
      const candidate = this.turns[index]!
      const home = candidate.shown.find(shown => shown === turn || shown.parts?.includes(turn))
      if (home) return { segment: candidate, turn: home }
    }
    return { segment, turn }
  }

  rowIndexOf(itemId: string): number {
    return this.rowsValue.findIndex((row) => rowItemIds(row).includes(itemId))
  }

  setResources(resources: TurnResources): void {
    const current = this.resources
    if (!current.artifacts.length && !resources.artifacts.length && !current.snapshots.length && !resources.snapshots.length
      && !current.cloudTurn && !resources.cloudTurn) return
    if (current.artifacts === resources.artifacts && current.snapshots === resources.snapshots
      && current.latestOnly === resources.latestOnly && current.cloudTurn === resources.cloudTurn) return
    this.resources = resources
    this.rebuildTurns()
  }

  setVisibility(visibility: ToolCallVisibility): void {
    if (visibility === this.visibility) return
    this.visibility = visibility
    this.rebuildTurns()
  }

  setFoldsUpdates(foldsUpdates: boolean): void {
    if (foldsUpdates === this.foldsUpdates) return
    this.foldsUpdates = foldsUpdates
    for (const built of this.turns) built.isStale = true
    this.rebuildTurns()
  }

  close(): void {
    for (const stop of this.stops) stop()
  }

  private readEntry(id: string): FeedEntry | null {
    const item = this.source.item(id)
    if (!item) return null
    let entry = this.entries.get(item)
    if (entry === undefined) {
      entry = feedEntryOf(item, this.source)
      this.entries.set(item, entry)
    }
    return entry
  }

  private onFeedChange(change: FeedChange): void {
    const previous = this.state
    this.state = this.source.state()
    if (change.order === 'reset' || previous.historyGapOrdinal !== this.state.historyGapOrdinal) {
      this.indexTurns('reset')
      return
    }
    let firstChanged = this.turns.length
    for (const id of change.items) {
      const built = this.turnOfItem.get(id)
      if (!built) {
        if (this.indexedEntries.get(id) === null && this.readEntry(id)) return this.indexTurns('reset')
        continue
      }
      const entry = this.readEntry(id)
      const before = this.indexedEntries.get(id)
      this.indexedEntries.set(id, entry)
      if (entry?.signature === before?.signature) continue
      if (!entry || !before || opensSegment(entry) !== opensSegment(before)) {
        this.indexTurns('reset')
        return
      }
      built.isStale = true
      firstChanged = Math.min(firstChanged, built.index)
    }
    if (change.order === 'prepend') this.indexTurns('prepend')
    else if (change.order === 'append') this.indexTurns('append', firstChanged)
    else if (firstChanged < this.turns.length || previous !== this.state) this.rebuildTurns(firstChanged)
  }

  private onStateChange(): void {
    const next = this.source.state()
    if (next === this.state) return
    const gapChanged = next.historyGapOrdinal !== this.state.historyGapOrdinal
    this.state = next
    if (gapChanged) this.indexTurns('reset')
    else this.rebuildTurns(Math.max(0, this.turns.length - 1))
  }

  private onExpansionChange(key: string): void {
    if (!key.startsWith('work-group:') && !key.startsWith('runless:') && !key.startsWith('leading-work:')) return
    const turn = key.startsWith('work-group:')
      ? this.turnOfItem.get(key.slice('work-group:'.length))
      : this.turns.find(built => built.key === key || built.turns.some(turn => turnKey(turn) === key))
    if (!turn) return
    const home = turn.shown.length || !turn.turns[0] ? turn : this.homeOf(turn, turn.turns[0]).segment
    home.isStale = true
    this.rebuildTurns(home.index)
  }

  private addedEntries(order: readonly string[], current: BuiltTurn | undefined, start: number, end: number) {
    const gap = this.state.historyGapOrdinal
    const added: FeedEntry[] = []
    let split = -1
    for (let index = start; index < end; index++) {
      if (index === gap) split = added.length
      const entry = this.readEntry(order[index]!)
      if (entry) added.push(entry)
      else this.indexedEntries.set(order[index]!, null)
    }
    if (added[0]?.sourceKind === 'handoff' && current && this.indexedEntries.get(current.ids.at(-1)!)?.sourceKind === 'handoff')
      return null
    const beforeGap = split < 0 ? [] : withoutProviderRoundTrips(added.slice(0, split))
    const messages = split < 0 ? withoutProviderRoundTrips(added) : beforeGap.concat(withoutProviderRoundTrips(added.slice(split)))
    return { messages, gapIndex: split < 0 ? -1 : beforeGap.length }
  }

  private indexTurns(mode: 'reset' | 'append' | 'prepend', firstChanged = 0): void {
    const order = this.source.order()
    const prepend = mode === 'prepend'
    const end = prepend ? order.length - this.orderLength : order.length
    // A leading prompt isolates the old window from both grouping and provider switches across the seam.
    if (prepend && (this.state.historyGapOrdinal !== null || !this.turns[0]?.promptId || order[end] !== this.turns[0].promptId))
      return this.indexTurns('reset')
    const previous = mode === 'reset' && this.orderLength > 0 ? new Map(this.turns.map(segment => [segment.key, segment])) : null
    if (previous) this.turnOfItem.clear()
    const turns = mode === 'append' ? this.turns : []
    const lastIndex = Math.max(0, turns.length - 1)
    const added = this.addedEntries(order, turns.at(-1), mode === 'append' ? this.orderLength : 0, end)
    if (!added) return this.indexTurns('reset')
    this.indexMessages(turns, added.messages, added.gapIndex, previous)
    if (prepend) {
      for (const segment of this.turns) {
        segment.index = turns.length
        turns.push(segment)
      }
    }
    this.turns = turns
    if (previous) this.reconcileSegments(previous, order)
    this.orderLength = order.length
    this.rebuildTurns(Math.min(firstChanged, lastIndex))
  }

  private indexMessages(turns: BuiltTurn[], messages: FeedEntry[], gapIndex: number, previous: Map<string, BuiltTurn> | null): void {
    let current = turns.at(-1)
    for (let index = 0; index < messages.length; index++) {
      const entry = messages[index]!
      const id = entry.id
      if (!current || opensSegment(entry) || (index === gapIndex)) {
        const promptId = entry.role === 'user' ? id : null
        const key = promptId === null ? `leading-work:${id}` : turnKeyOfPrompt(id)
        const held = previous?.get(key)
        const turnIndex = turns.length
        current = held ? { ...held, ids: [], index: turnIndex } : {
          index: turnIndex, key, promptId, afterGap: false, nextPromptAt: Infinity, nextStartedAt: null, ids: [], grouped: [], turns: [], shown: [], rowsOf: null, isAwaitingInput: false,
          isLastTurn: false, isWorking: false, workingPromptId: null, visibility: this.visibility, isStale: true,
          isOwnPrompt: false, groupedHead: null, rowStart: 0, rows: NO_ROWS,
        }
        current.afterGap = index === gapIndex
        turns.push(current)
      }
      current.isStale ||= this.indexedEntries.get(id) !== entry
      current.ids.push(id)
      this.turnOfItem.set(id, current)
      this.indexedEntries.set(id, entry)
    }
  }

  private reconcileSegments(previous: Map<string, BuiltTurn>, order: readonly string[]): void {
    for (const built of this.turns) built.isStale ||= !sameIds(previous.get(built.key)?.ids, built.ids)
    const present = new Set(order)
    for (const id of this.indexedEntries.keys()) if (!present.has(id)) this.indexedEntries.delete(id)
  }

  private groupSegment(segment: BuiltTurn): GroupedItem<FeedEntry>[] {
    const claimed = new Set<string>()
    return groupMessages(segment.ids.map(id => {
      const entry = this.indexedEntries.get(id)!
      if (entry.sourceKind !== 'document' || !entry.workRef || entry.workRef.workId) return entry
      const title = entry.workRef.title
      const work = this.resources.artifacts.find(item => item.kind === 'work' && item.title === title && !claimed.has(item.workId))
      const workId = work?.kind === 'work' ? work.workId : id
      claimed.add(workId)
      return { ...entry, workRef: { ...entry.workRef, workId } }
    }))
  }

  private groupChangedTurns(from: number): number {
    const turns = this.turns
    for (let index = from; index < turns.length; index++) {
      const segment = turns[index]!
      if (segment.resources?.artifacts !== this.resources.artifacts && segment.grouped.some(item => item.kind === 'document'))
        segment.isStale = true
      if (segment.isStale) segment.grouped = this.groupSegment(segment)
    }
    let live = turns.length
    if (this.state.isBusy) {
      while (live > 0) {
        const segment = turns[--live]!
        if (segment.afterGap || !runContinuesBefore(segment.grouped)) break
      }
    }
    return live
  }

  private rowsAreCurrent(
    built: BuiltTurn, running: boolean, isLastTurn: boolean, workingPromptId: string | null,
    nextStartedAt: number | null, until: number,
  ): boolean {
    return !built.isStale && built.rowsOf === built.shown && built.resources === this.resources && built.nextStartedAt === nextStartedAt
        && (!built.promptId || built.nextPromptAt === until) && built.isLastTurn === isLastTurn && built.visibility === this.visibility
        && built.isWorking === running && (!isLastTurn || (built.workingPromptId === workingPromptId && built.isAwaitingInput === !!this.state.isAwaitingInput))
  }

  private readTurns(from: number, live: number): void {
    for (let index = from; index < this.turns.length; index += 1) {
      const built = this.turns[index]!
      const running = index >= live
      if (!built.isStale && built.isWorking === running) continue
      built.turns = buildTurns(built.grouped, { running })
      if (!this.foldsUpdates) built.shown = built.turns
    }
  }

  /** Gives each segment the turns it shows. A segment whose turns joined an earlier one shows none. Returns the first segment that changed. */
  private placeTurns(from: number): number {
    const segments = this.turns
    const headBefore = (index: number) => {
      while (index > 0 && !segments[index]!.shown.length) index -= 1
      return index
    }
    // The latest run stays apart when it failed, and joins the group above it once a newer run starts.
    let latest = Math.max(0, from - 1)
    while (latest > 0 && !segments[latest]!.turns.some(isRunTurn)) latest -= 1
    let start = headBefore(Math.max(0, headBefore(latest) - 1))
    let firstChanged = from
    while (start < segments.length) {
      let end = start + 1
      while (end < segments.length && !segments[end]!.afterGap) end += 1
      const shown = new Map(this.foldUpdates(segments.slice(start, end).flatMap(segment => segment.turns), end === segments.length).map(turn => [turn.parts?.[0] ?? turn, turn]))
      for (let index = start; index < end; index += 1) {
        const segment = segments[index]!
        const next = segment.turns.flatMap(turn => shown.get(turn) ?? [])
        if (next.length === segment.shown.length && next.every((turn, at) => turn === segment.shown[at])) continue
        segment.shown = next
        firstChanged = Math.min(firstChanged, index)
      }
      start = end
    }
    return firstChanged
  }

  private rebuildTurns(from = 0): void {
    const turns = this.turns
    const latestPromptId = turns.findLast(built => built.promptId !== null)?.promptId ?? null
    const isWorking = this.state.isBusy
    const workingPromptId = isWorking ? latestPromptId : null
    const isAwaitingInput = !!this.state.isAwaitingInput
    const live = this.groupChangedTurns(from)
    let firstBuilt = Math.min(from, this.firstLive, live)
    if (this.summaryValue.latestPromptId !== latestPromptId && this.summaryValue.latestPromptId)
      firstBuilt = Math.min(firstBuilt, this.turnOfItem.get(this.summaryValue.latestPromptId)?.index ?? 0)
    this.firstLive = live
    this.readTurns(firstBuilt, live)
    if (this.foldsUpdates) firstBuilt = this.placeTurns(firstBuilt)
    let nextPromptAt = Infinity
    let after: BuiltTurn | null = null
    for (let index = turns.length - 1; index >= firstBuilt; index--) {
      const built = turns[index]!
      const running = index >= live
      if (!built.shown.length && built.turns.length) {
        built.rows = NO_ROWS
        built.rowsOf = built.shown
        built.isWorking = running
        built.isStale = false
        continue
      }
      const isLastTurn = after === null
      const nextStartedAt = after?.shown[0]?.startedAt ?? null
      after = built
      const until = nextPromptAt
      if (built.promptId) nextPromptAt = this.indexedEntries.get(built.promptId)!.timestamp
      if (this.rowsAreCurrent(built, running, isLastTurn, workingPromptId, nextStartedAt, until)) continue
      const prompt = built.promptId ? this.indexedEntries.get(built.promptId) : null
      built.nextStartedAt = nextStartedAt
      built.nextPromptAt = until
      built.resources = this.resources
      built.rowsOf = built.shown
      built.rows = buildTurnRows(built.shown, {
        sessionId: this.source.sessionId, currentUserId: this.source.currentUserId ?? null, visibility: this.visibility, isLastTurn, workingPromptId, isAwaitingInput,
        isOpen: this.expansion.isOpen, resources: this.resources, nextStartedAt, nextPromptAt: until,
      }, built.rows)
      built.isLastTurn = isLastTurn
      built.isWorking = running
      built.workingPromptId = workingPromptId
      built.isAwaitingInput = isAwaitingInput
      built.visibility = this.visibility
      built.isStale = false
      built.isOwnPrompt = !!prompt && !prompt.sender && !hostNoticeKind(prompt)
    }
    this.assemble(firstBuilt, latestPromptId, isWorking)
  }

  private burstHead(built: BuiltTurn, head: UserRow, firstTail: FeedRow | undefined): UserRow {
    const before = this.turns[built.index - 1]
    const after = this.turns[built.index + 1]
    const isGroupedWithPrevious = !built.afterGap && before?.rows.length === 1 && joinsUserBurst(before.turns.at(-1), built.turns[0])
    const isGroupedWithNext = built.rows.length === 1 && (after
      ? !after.afterGap && joinsUserBurst(built.turns.at(-1), after.turns[0])
      : firstTail?.kind === 'queued-prompt')
    if (!isGroupedWithPrevious && !isGroupedWithNext) return head
    const grouped = built.groupedHead
    if (grouped && grouped.itemId === head.itemId && grouped.isCompactCommand === head.isCompactCommand
      && grouped.isGroupedWithPrevious === isGroupedWithPrevious && grouped.isGroupedWithNext === isGroupedWithNext) return grouped
    built.groupedHead = { ...head, isGroupedWithPrevious, isGroupedWithNext }
    return built.groupedHead
  }

  private assemble(firstBuilt: number, latestPromptId: string | null, isWorking: boolean): void {
    const turns = this.turns
    const held = this.rowsValue
    const from = Math.max(0, Math.min(firstBuilt, turns.length) - 1)
    let length = from === 0 ? 0 : turns[from]!.rowStart
    let rows: FeedRow[] | undefined
    const append = (row: FeedRow) => {
      if (!rows && held[length] !== row) rows = held.slice(0, length)
      rows?.push(row)
      length++
    }
    const tail = this.tailRows()
    const firstTail = tail[0]
    for (let index = from; index < turns.length; index += 1) {
      const built = turns[index]!
      built.rowStart = length
      const turnRows = built.rows
      const head = turnRows[0]
      if (!built.isOwnPrompt || head?.kind !== 'user') {
        for (const row of turnRows) append(row)
        continue
      }
      append(this.burstHead(built, head, firstTail))
      for (let at = 1; at < turnRows.length; at += 1) append(turnRows[at]!)
    }
    const hasRows = length > 0
    for (const row of tail) append(row)
    const summary = this.summaryValue
    const lastTurnAt = turns.at(-1)?.turns.at(-1)?.startedAt ?? 0
    const summaryChanged = summary.lastTurnAt !== lastTurnAt || summary.hasRows !== hasRows || summary.hasPrompt !== (latestPromptId !== null)
      || summary.latestPromptId !== latestPromptId || summary.isWorking !== isWorking
    if (summaryChanged) this.summaryValue = { lastTurnAt, hasRows, hasPrompt: latestPromptId !== null, latestPromptId, isWorking }
    const rowsChanged = rows !== undefined || length !== held.length
    if (rowsChanged) this.rowsValue = rows ?? held.slice(0, length)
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
      const entry = this.indexedEntries.get(key)
      return !entry
    })
    const lastTurn = this.turns.at(-1)
    const lastTurnRow = lastTurn?.rows.at(-1)
    const followsOwnPrompt = !!lastTurn?.isOwnPrompt && lastTurn.rows.length === 1 && lastTurnRow?.kind === 'user'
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
    if (last?.showsSending && !lastTurn?.rows.some((row) => row.kind === 'thinking' || (row.kind === 'turn-fold' && row.isLive))) {
      const fold = this.tail.find((row) => row.kind === 'sending-fold' && row.promptId === last.key)
      const thinking = this.tail.find((row) => row.kind === 'thinking' && row.promptId === last.key)
      next.push(fold ?? { kind: 'sending-fold', key: `pending-fold:${last.key}`, promptId: last.key })
      next.push(thinking ?? { kind: 'thinking', key: LIVE_ACTIVITY_ROW_KEY, promptId: last.key, isSending: true, continuesWorkLog: false })
    }
    this.tail = next
    return next
  }
}

function sameIds(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a || a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false
  return true
}
