import type { HistoryFindHit } from '@solus/contracts/session-history'
import type { SessionSearchTarget } from '@solus/contracts/session-search'
import type { Message } from '@solus/contracts/types'
import { tick, untrack } from 'svelte'
import { toasts } from '../../../lib/toasts'
import { createArtifactRevisionIndexer } from './artifact-revisions'
import { provideArtifactRevisions } from './artifact-revisions-context'
import { ConversationArrival } from './conversation-arrival.svelte'
import { ConversationFind } from './conversation-find.svelte'
import type { ConversationViewState } from './conversation-view-state.svelte'
import { answeredQuestionDisclosureKey, type ConversationFindMatch } from './find'
import { OlderHistoryLoader } from './older-history-loader.svelte'
import { createEndFollow, scrollConversationTo, settleScroll, type EndFollow } from './response-scroll'
import { provideTranscriptDisclosure } from './transcript-disclosure.svelte'
import { revealTranscriptMatch } from './transcript-navigation'
import { TranscriptSize } from './transcript-size.svelte'
import type { TranscriptTurns } from './transcript-turns.svelte'
import { answerKind, opensByDefault, type Turn } from './turns'

interface TranscriptViewOptions {
  viewState: ConversationViewState
  conversationId: () => string | undefined
  transcripts: () => TranscriptTurns[]
  messages: () => Message[]
  visibleMessages: () => Message[]
  isVisible: () => boolean
  isWaitingForHistory: () => boolean
  hasOlder: () => boolean
  loadOlder: (turnLimit: number) => Promise<void>
  loadAllOlder: () => Promise<void>
  openingPrompt?: () => ConversationViewState['position']
  openingSearch?: () => boolean
  pendingRowData?: ConstructorParameters<typeof ConversationArrival>[0]['pendingRowData']
  findEarlier?: (text: string, isWanted: () => boolean) => Promise<HistoryFindHit[]>
  openEarlierMatch?: (target: SessionSearchTarget, isWanted: () => boolean) => Promise<string | null>
  loadTurn?: (turn: Turn) => void
  returnFocus: () => void
}

export class TranscriptView {
  scroll = $state<HTMLElement | null>(null)
  column = $state<HTMLElement | null>(null)
  rows = $state<HTMLDivElement | null>(null)
  findBar = $state<{ focusInput(select?: boolean): Promise<void> } | null>(null)
  follower: EndFollow | undefined
  readonly size = new TranscriptSize()
  readonly arrival: ConversationArrival
  readonly older: OlderHistoryLoader
  readonly find: ConversationFind
  readonly turns = $derived.by(() => {
    const transcripts = this.options.transcripts()
    return transcripts.length === 1 ? transcripts[0].turns : transcripts.flatMap((transcript) => transcript.turns)
  })
  readonly builtTurns = $derived.by(() => {
    const transcripts = this.options.transcripts()
    return transcripts.length === 1 ? transcripts[0].builtTurns : transcripts.flatMap((transcript) => transcript.builtTurns)
  })
  private pendingFind: Promise<void> | undefined

  constructor(readonly options: TranscriptViewOptions) {
    const { viewState } = options
    provideTranscriptDisclosure(viewState.disclosure)
    const indexArtifactRevisions = createArtifactRevisionIndexer()
    const artifactRevisions = $derived(indexArtifactRevisions(
      options.transcripts().flatMap((transcript) => transcript.segments).flatMap((segment) => segment.artifacts),
    ))
    provideArtifactRevisions(() => artifactRevisions)

    this.arrival = new ConversationArrival({
      viewState,
      scroll: () => this.scroll,
      follower: () => this.follower,
      openingPrompt: options.openingPrompt,
      openingSearch: () => options.openingSearch?.() ?? false,
      pendingRowData: () => options.pendingRowData?.(),
      backfill: () => this.older.backfill(),
    })
    this.older = new OlderHistoryLoader({
      scroll: () => this.scroll,
      follower: () => this.follower,
      hasOlder: options.hasOlder,
      canLoad: () => options.isVisible() && !options.isWaitingForHistory() && !options.openingSearch?.(),
      isPaused: () => this.find.isOpen,
      loadPage: options.loadOlder,
    })
    this.find = new ConversationFind(options.messages, options.visibleMessages, (match, isWanted) => this.reveal(match, isWanted))

    $effect(() => {
      if (this.scroll || this.column) return this.size.observe(this.scroll, this.column)
    })
    $effect(() => {
      if (!this.scroll) return
      const follower = createEndFollow(this.scroll, untrack(() => viewState.position) === null)
      this.follower = follower
      return () => {
        follower.destroy()
        this.follower = undefined
      }
    })
    $effect(() => () => this.find.destroy())
    $effect(() => {
      void viewState.virtualizer.revision
      if (!viewState.position || !options.isVisible() || this.isSettling) return
      const position = viewState.virtualizer.position()
      if (position) viewState.position = position
    })
    $effect(() => {
      if (!this.isFindUsable || !this.rows || !this.find.query.trim()) return
      return this.find.observe(this.rows)
    })
    $effect(() => {
      const { scroll, column } = this
      if (!scroll || !column) return
      let isInitial = true
      const observer = new ResizeObserver(() => {
        if (isInitial) {
          isInitial = false
          return
        }
        if (this.isSettling || !options.isVisible()) return
        if (scroll.clientHeight > 0 && scroll.scrollHeight <= scroll.clientHeight && options.hasOlder()) void this.older.backfill()
        else {
          this.holdPlace()
          this.readEndState()
        }
      })
      observer.observe(scroll)
      observer.observe(column)
      return () => observer.disconnect()
    })
  }

  openWhenReady(): void {
    let opened: { conversationId: string; scroll: HTMLElement } | null = null
    $effect(() => {
      const { conversationId, isVisible, isWaitingForHistory } = this.options
      const id = conversationId()
      const scroll = this.scroll
      if (!id || !scroll || isWaitingForHistory()) {
        opened = null
        return
      }
      if (!isVisible()) return
      const isSameTranscript = opened?.conversationId === id && opened.scroll === scroll
      opened = { conversationId: id, scroll }
      return untrack(() => this.arrival.open(isSameTranscript))
    })
  }

  get isSettling(): boolean {
    return this.options.isWaitingForHistory() || this.arrival.pending
  }

  turnIdOf(messageId: string): string | undefined {
    for (const transcript of this.options.transcripts()) {
      const turnId = transcript.messageTurns.get(messageId)
      if (turnId) return turnId
    }
    return undefined
  }

  isExpanded(turn: Turn, index: number): boolean {
    return this.options.viewState.turnExpansion.get(turn.id)
      ?? opensByDefault(turn, index === this.turns.length - 1)
  }

  setExpanded(turn: Turn, expanded: boolean): void {
    const follower = this.follower
    if (follower?.isFollowing) {
      follower.release()
      requestAnimationFrame(() => {
        if (this.follower !== follower) return
        follower.followWhenNearEnd()
        this.readEndState()
      })
    }
    this.options.viewState.turnExpansion.set(turn.id, expanded)
    if (expanded) this.options.loadTurn?.(turn)
  }

  holdPlace(): void {
    if (this.options.isVisible() && !this.isSettling) this.options.viewState.virtualizer.holdPlace()
  }

  scrolled(): void {
    if (!this.scroll || !this.options.isVisible()) return
    this.follower?.scrolled()
    if (this.arrival.pending || this.arrival.jumpingToEnd) return
    this.readEndState()
    void this.older.load()
  }

  private readEndState(): void {
    if (!this.options.isVisible() || this.arrival.pending || this.arrival.jumpingToEnd) return
    const isFollowing = this.follower?.isFollowing ?? true
    this.arrival.isAwayFromEnd = this.follower?.isAwayFromEnd ?? false
    this.options.viewState.position = isFollowing ? null : this.options.viewState.virtualizer.position()
  }

  async jumpToEnd(): Promise<void> {
    this.options.returnFocus()
    await this.arrival.jumpToEnd(this.options.isVisible)
    this.scrolled()
  }

  async scrollToTop(): Promise<void> {
    if (!this.scroll) return
    try {
      await this.older.loadAll(this.options.loadAllOlder)
    } catch {
      toasts.error('Could not load earlier activity')
    }
    const { scroll } = this
    if (!scroll) return
    this.follower?.release()
    if (scroll.scrollTop > scroll.clientHeight) await settleScroll(scroll, () => 0, () => this.scroll !== scroll)
    else scrollConversationTo(scroll, 0)
  }

  topOfMessage(messageId: string): number | undefined {
    const turnId = this.turnIdOf(messageId)
    return turnId ? this.options.viewState.virtualizer.top(turnId) : undefined
  }

  async revealMessage(messageId: string, offset: number | undefined, cancelled: () => boolean): Promise<void> {
    this.follower?.release()
    const turnId = this.turnIdOf(messageId)
    if (turnId) await this.openJoinedTurn(turnId, messageId)
    if (offset === undefined) return
    if (turnId) await this.options.viewState.virtualizer.reveal(turnId, offset, cancelled)
  }

  private async openJoinedTurn(turnId: string, messageId: string): Promise<void> {
    if (turnId === messageId || !this.turns.find((turn) => turn.id === turnId)?.parts?.some((part) => part.id === messageId)) return
    this.options.viewState.turnExpansion.set(turnId, true)
    await tick()
  }

  private async reveal(match: ConversationFindMatch, isWanted: () => boolean): Promise<string | null> {
    const { viewState, openEarlierMatch, isVisible, loadTurn } = this.options
    const isReachable = () => isWanted() && isVisible()
    const messageId = match.target ? await openEarlierMatch?.(match.target, isReachable) : match.messageId
    if (!messageId || !isReachable()) return null
    this.follower?.release()
    const message = this.options.visibleMessages().find((candidate) => candidate.id === messageId)
    if (message && answerKind(message) === 'question') viewState.disclosure.forKey(answeredQuestionDisclosureKey(messageId)).expanded = true
    const resolved = { messageId, occurrence: match.occurrence }
    const revealed = await revealTranscriptMatch({
      match: resolved,
      turns: this.turns,
      turnId: this.turnIdOf(messageId),
      virtualizer: viewState.virtualizer,
      expand: (turn) => {
        viewState.turnExpansion.set(turn.id, true)
        loadTurn?.(turn)
      },
      elements: () => isReachable() ? { messages: this.rows, scroll: this.scroll } : { messages: null, scroll: null },
      highlight: (rows) => isReachable() ? this.find.paint(rows, resolved) : null,
    })
    if (revealed && isReachable()) viewState.position = viewState.virtualizer.position()
    return revealed ? messageId : null
  }

  async openFind(): Promise<void> {
    this.find.isOpen = true
    await tick()
    await this.findBar?.focusInput()
  }

  closeFind(): void {
    this.find.close()
    this.options.returnFocus()
  }

  async setFindQuery(value: string): Promise<void> {
    const revision = this.find.setQuery(value)
    const conversationId = this.options.conversationId()
    const isWanted = () => this.find.isCurrent(revision) && this.isFindUsable && this.options.conversationId() === conversationId
    const pending = this.searchAll(value.trim(), isWanted)
    this.pendingFind = pending
    try {
      await pending
    } finally {
      if (this.pendingFind === pending) this.pendingFind = undefined
    }
  }

  async navigateFind(direction: 1 | -1): Promise<void> {
    const pending = this.pendingFind
    await pending
    if (this.isFindUsable && (!this.pendingFind || pending === this.pendingFind)) await this.stepFind(direction)
  }

  private get isFindUsable(): boolean {
    return this.find.isOpen && this.options.isVisible()
  }

  private async searchAll(text: string, isWanted: () => boolean): Promise<void> {
    if (text) {
      try {
        if (this.options.findEarlier) {
          const hits = await this.options.findEarlier(text, isWanted)
          if (isWanted()) this.find.setEarlier(hits)
        } else await this.older.loadAll(this.options.loadAllOlder)
      } catch {
        if (isWanted()) toasts.error('Could not search earlier activity')
      }
    }
    if (isWanted()) await this.stepFind(1)
  }

  private async stepFind(direction: 1 | -1): Promise<void> {
    try {
      if (this.find.matches.length) await this.find.step(direction)
      else this.find.paint(this.rows)
    } catch {
      if (this.isFindUsable) toasts.error('Could not open the matching message')
    }
    if (this.isFindUsable) void this.findBar?.focusInput(false)
  }
}
