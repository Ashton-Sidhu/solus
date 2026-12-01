import type { AgentConversationRef, AgentConversationUpdate, AgentExchange, AgentExchangeStatus, AgentId, ExchangeProgress, Message, Session } from '@solus/contracts/types'
import type { AgentConversationResultProjection } from '@solus/contracts/session-history'
import { isSessionStartTool, orchestrationToolOf, parseOrchestrationItems, promptTitle, relaySourceOfUpdate, relaySourcesOf, tidyUpdateLine, updateLineOf, type ExchangeOutcome, type OrchestrationItem, type RelaySource, type SessionOutput, type SessionReport } from '@solus/contracts/session-exchange'
import { z } from 'zod'
import { isAgentNotice, nextMsgId } from './session.utils'
import { agentIdSchema } from '@solus/contracts/types'

/**
 * The one place a conversation's agent cards are built: one card per other
 * session per turn, each holding the exchanges this conversation had with it.
 *
 * Live, the host's orchestrator sends `agent_conversation_update`s. On reload,
 * the same cards come back from the transcript: an orchestration tool row opens
 * an exchange at the state the host stamped on it when it read the page, and a
 * `[session report]` turn — read with the codec the host wrote it with —
 * settles it. A `[session notice]` turn is consumed and never shown. Both paths go through
 * `CardIndex`, so a card rebuilt from history is the card that was shown live.
 */

/** The acting orchestration tools, for both Claude (`mcp__solus__*`) and Codex
 *  (bare names). read/list/search observe; they open no exchange. */
export function isAgentConversationTool(name: string | undefined): boolean {
  return orchestrationToolOf(name) !== null
}

const SETTLED_STATUS = {
  completed: 'done',
  interrupted: 'interrupted',
  failed: 'failed',
} satisfies Record<ExchangeOutcome, AgentExchangeStatus>

const OPEN_STATUSES: ReadonlySet<AgentExchangeStatus> = new Set(['dispatched', 'queued', 'running', 'awaiting_input', 'rate_limited', 'waiting_for_children', 'answered'])

interface ExchangeOpening {
  /** The id the host gave the exchange, when known. */
  messageId?: string
  prompt: string
  origin: AgentConversationRef['origin']
  provider?: AgentId
  title?: string
  /** A created session whose provider has not started. */
  starting?: boolean
  delivery?: 'queue' | 'steer'
  model?: string
  reasoningEffort?: string
  cwd: string
  /** The session's host, when it runs on another host than this conversation. */
  serverId?: string
  timestamp: number
}

interface OpenedExchange {
  exchange: AgentExchange
  newCard: boolean
}

/** One transcript's cards and the lookups that keep each update in its card. */
class CardIndex {
  /** Session id → this turn's card for it. Cleared by every genuine user
   *  turn, so each turn gets one card per agent. */
  private currentBySession = new Map<string, Message>()
  /** Exchange id → its card, so a late result lands in the card that sent it —
   *  including a card from an earlier turn. */
  private cardByExchange = new Map<string, Message>()
  /** Session id → its cards' exchange count; indices never renumber. */
  private countBySession = new Map<string, number>()
  /** The ids of the update line rows in the transcript: a line shows once. */
  private updateLineIds = new Set<string>()
  /** Lines whose reports still wait for this conversation's model, read from a
   *  saved transcript: they are its newest news, so they go at its end. */
  private waitingLines: Message[] = []

  constructor(private readonly messages: Message[]) {
    for (const message of messages) {
      if (message.role === 'user' && !isAgentNotice(message.content)) this.currentBySession.clear()
      if (message.updateLine) this.updateLineIds.add(message.id)
      const ref = message.agentConversationRef
      if (!ref) continue
      this.currentBySession.set(ref.sessionId, message)
      for (const exchange of ref.exchanges) {
        this.cardByExchange.set(exchange.messageId, message)
        this.countBySession.set(ref.sessionId, Math.max(this.countBySession.get(ref.sessionId) ?? 0, exchange.index))
      }
    }
  }

  closeTurn(): void {
    this.currentBySession.clear()
  }

  /** The exchange opened, and whether it needed a new card. */
  open(sessionId: string, opening: ExchangeOpening): OpenedExchange {
    const index = (this.countBySession.get(sessionId) ?? 0) + 1
    this.countBySession.set(sessionId, index)
    const exchange: AgentExchange = {
      messageId: opening.messageId ?? `rebuilt:${sessionId}:${index}`,
      index,
      prompt: opening.prompt,
      delivery: opening.delivery,
      dispatchedAt: opening.timestamp,
      status: 'dispatched',
    }
    const current = this.currentBySession.get(sessionId)
    if (current?.agentConversationRef) {
      const ref = current.agentConversationRef
      ref.exchanges.push(exchange)
      // A fresh message reopens an agent that was stopped earlier this turn.
      ref.closedByAgent = undefined
      if (opening.title) ref.title = opening.title
      if (opening.model) ref.model = opening.model
      if (opening.reasoningEffort) ref.reasoningEffort = opening.reasoningEffort
      if (opening.provider) ref.provider = opening.provider
      if (opening.serverId) ref.serverId = opening.serverId
      this.cardByExchange.set(exchange.messageId, current)
      // A live transcript is `$state`: keep the proxy it stored, not the plain
      // object, or later updates change a value the screen never reads again.
      return { exchange: ref.exchanges.at(-1)!, newCard: false }
    }
    const message: Message = {
      id: nextMsgId(),
      role: 'assistant',
      content: '',
      agentConversationRef: {
        sessionId,
        // Unknown until the tool row or the host names it; the status store's
        // index hydration corrects it before the card is read.
        provider: opening.provider ?? 'claude-code',
        title: opening.title || (opening.prompt ? promptTitle(opening.prompt) : sessionId.slice(0, 8)),
        cwd: opening.cwd,
        serverId: opening.serverId,
        model: opening.model,
        reasoningEffort: opening.reasoningEffort,
        origin: opening.origin,
        starting: opening.starting,
        exchanges: [exchange],
      },
      timestamp: opening.timestamp,
    }
    this.messages.push(message)
    const card = this.messages.at(-1)!
    this.currentBySession.set(sessionId, card)
    this.cardByExchange.set(exchange.messageId, card)
    return { exchange: card.agentConversationRef!.exchanges[0]!, newCard: true }
  }

  exchange(messageId: string | undefined, sessionId: string): AgentExchange | undefined {
    const tracked = messageId ? this.cardByExchange.get(messageId) : undefined
    const card = tracked?.agentConversationRef ? tracked : this.latestCard(sessionId)
    const exchanges = card?.agentConversationRef?.exchanges ?? []
    // A report that names no exchange is older than this format: the oldest
    // unanswered one is its answer, even one the host no longer carries.
    return messageId
      ? exchanges.find((exchange) => exchange.messageId === messageId)
      : exchanges.find((exchange) => OPEN_STATUSES.has(exchange.status) || exchange.status === 'lost')
  }

  card(messageId: string): Message | undefined {
    return this.cardByExchange.get(messageId)
  }

  /** The card that started the session in this transcript, if this one did. */
  startedCard(sessionId: string): Message | undefined {
    return this.messages.find((message) => message.agentConversationRef?.sessionId === sessionId && message.agentConversationRef.origin === 'created')
  }

  latestCard(sessionId: string): Message | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i]!.agentConversationRef?.sessionId === sessionId) return this.messages[i]
    }
    return undefined
  }

  /** Adds the row that tells the person what a session did, in the line the
   *  session wrote for them: once for each reply, and none for a reply with no
   *  line or a session with no card here (docs/plans/meta-thread.md). With
   *  `atEnd`, the row waits for `showWaitingLines`. */
  showUpdateLine(sessionId: string, messageId: string | undefined, text: string | null, timestamp: number, atEnd = false): void {
    const id = `update-line:${messageId ?? sessionId}`
    const ref = ((messageId && this.card(messageId)) || this.latestCard(sessionId))?.agentConversationRef
    if (!text || !ref || this.updateLineIds.has(id)) return
    this.updateLineIds.add(id)
    // The card that started the session carries the session's own name.
    const title = this.startedCard(sessionId)?.agentConversationRef?.title ?? ref.title
    const row: Message = {
      id, role: 'system', content: '', timestamp,
      updateLine: { sessionId, provider: ref.provider, title, text: tidyUpdateLine(text, title), ...(ref.serverId && { serverId: ref.serverId }) },
    }
    if (atEnd) this.waitingLines.push(row)
    else this.messages.push(row)
  }

  /** The end of a saved transcript: the lines that waited for it. */
  showWaitingLines(): void {
    this.messages.push(...this.waitingLines)
    this.waitingLines = []
  }

  /** The source as its card knows it: its name, and the card that holds its open question. */
  named(source: RelaySource): RelaySource {
    const card = (source.messageId && this.card(source.messageId)) || this.latestCard(source.sessionId)
    const ref = card?.agentConversationRef
    if (!card || !ref) return source
    // A card that a message opened is named after that message; the card that
    // started the session carries the session's own name.
    const title = this.startedCard(source.sessionId)?.agentConversationRef?.title ?? ref.title
    return { ...source, title, provider: source.provider ?? ref.provider, cardId: card.id }
  }

  /** The row that leads the parent's reply about these sessions. */
  relayRow(sources: readonly RelaySource[], id: string, timestamp: number): Message | null {
    return sources.length ? { id, role: 'system', content: '', relay: sources.map((source) => this.named(source)), timestamp } : null
  }
}

/** What a person answered, one line each, as the report's outputs say it. */
function answersFrom(outputs: readonly SessionOutput[]): string[] {
  const answers: string[] = []
  for (const output of outputs) {
    if (output.kind === 'question' && output.answer !== undefined) answers.push(`${output.question} → ${output.answer}`)
    if (output.kind === 'permission') answers.push(`${output.allowed ? 'Allowed' : 'Denied'} ${output.tool}`)
  }
  return answers
}

function settle(exchange: AgentExchange, report: Pick<SessionReport, 'status' | 'reply' | 'outputs' | 'issueId' | 'durationMs'>): void {
  exchange.status = SETTLED_STATUS[report.status]
  // A request a person answered stays with the exchange — question, answer and
  // reply are one story. Live, the answers arrived one by one; rebuilt, they
  // come from the report. One nobody answered here was resolved elsewhere.
  if (!exchange.answers?.length) {
    const answers = answersFrom(report.outputs)
    if (answers.length) exchange.answers = answers
  }
  if (!exchange.answers?.length) exchange.request = undefined
  exchange.reply = report.reply
  if (report.outputs.length) exchange.outputs = report.outputs
  if (report.issueId) exchange.issueId = report.issueId
  if (report.durationMs !== undefined) exchange.durationMs = report.durationMs
}

/** Where the host said a rebuilt exchange stood when it read the page. One it
 *  no longer carries was lost to a restart, unless a report later in the
 *  transcript settles it. A finished reply still on its way reads as running. */
function applyProgress(exchange: AgentExchange, progress: ExchangeProgress | undefined): void {
  if (!progress) {
    exchange.status = 'lost'
    return
  }
  if (progress.state === 'settled') exchange.status = SETTLED_STATUS[progress.outcome ?? 'completed']
  else if (progress.state === 'reply_queued') exchange.status = 'running'
  else exchange.status = progress.state
  if (progress.state === 'awaiting_input') exchange.request = progress.request
  if (progress.state === 'rate_limited') exchange.rateLimitedUntil = progress.resetsAt
}

interface CardUpdateResult {
  newCard: boolean
  needsAttention: boolean
}

/** Live cards, one index per mounted transcript. */
export class AgentConversationCards {
  // Keyed by the messages array so clearTab's replacement drops its index.
  // Hydration expands the same reactive array in place; it calls `rebuild`.
  private indexes = new WeakMap<Message[], CardIndex>()

  private index(session: Session): CardIndex {
    let index = this.indexes.get(session.messages)
    if (!index) {
      index = new CardIndex(session.messages)
      this.indexes.set(session.messages, index)
    }
    return index
  }

  /** Re-index a transcript after hydration replaced its contents in place. */
  rebuild(session: Session): void {
    this.indexes.set(session.messages, new CardIndex(session.messages))
  }

  /** A genuine user message: the next message per agent starts a fresh card. */
  closeTurn(session: Session): void {
    this.indexes.get(session.messages)?.closeTurn()
  }

  /** The host delivered reports or notices to this session's model: the row
   *  that leads the reply they wake, naming each session it is about. The card
   *  itself settles through its own update. Null for text that carries none. */
  relayRow(session: Session, text: string, id: string, timestamp: number): Message | null {
    const items = parseOrchestrationItems(text)
    return items ? this.index(session).relayRow(relaySourcesOf(items), id, timestamp) : null
  }

  /** An update that ended the sender's waiting tool call: the sender's model
   *  read it in the call's result, so its row goes where that result landed. */
  waitedRelayRow(session: Session, update: AgentConversationUpdate, timestamp: number): Message | null {
    const source = relaySourceOfUpdate(update)
    return source ? this.index(session).relayRow([source], nextMsgId(), timestamp) : null
  }

  apply(session: Session, update: AgentConversationUpdate): CardUpdateResult {
    const index = this.index(session)
    switch (update.phase) {
      case 'dispatched': {
        const { newCard } = index.open(update.sessionId, {
          messageId: update.messageId,
          prompt: update.prompt,
          origin: update.origin,
          provider: update.provider,
          title: update.title,
          starting: update.origin === 'created' || undefined,
          delivery: update.delivery,
          model: update.model,
          reasoningEffort: update.reasoningEffort,
          cwd: update.cwd,
          serverId: update.serverId,
          timestamp: update.dispatchedAt,
        })
        return { newCard, needsAttention: false }
      }
      case 'attached': {
        const ref = index.card(update.messageId)?.agentConversationRef
        if (ref) {
          ref.starting = undefined
          if (update.cwd) ref.cwd = update.cwd
        }
        return { newCard: false, needsAttention: false }
      }
      case 'accepted': {
        const exchange = index.exchange(update.messageId, update.sessionId)
        if (exchange && OPEN_STATUSES.has(exchange.status)) {
          exchange.status = update.state
          exchange.rateLimitedUntil = undefined
        }
        return { newCard: false, needsAttention: false }
      }
      case 'awaiting_input': {
        const exchange = index.exchange(update.messageId, update.sessionId)
        if (!exchange) return { newCard: false, needsAttention: false }
        exchange.status = 'awaiting_input'
        exchange.request = update.request
        return { newCard: false, needsAttention: true }
      }
      case 'rate_limited': {
        const exchange = index.exchange(update.messageId, update.sessionId)
        if (!exchange || !OPEN_STATUSES.has(exchange.status)) return { newCard: false, needsAttention: false }
        exchange.status = 'rate_limited'
        exchange.rateLimitedUntil = update.resetsAt
        return { newCard: false, needsAttention: true }
      }
      case 'answered': {
        const exchange = index.exchange(update.messageId, update.sessionId)
        if (!exchange) return { newCard: false, needsAttention: false }
        exchange.status = 'answered'
        ;(exchange.answers ??= []).push(update.answerText)
        return { newCard: false, needsAttention: false }
      }
      case 'settled':
        this.settled(index, update)
        return { newCard: false, needsAttention: true }
      case 'stopped':
        this.stopped(index, update.sessionId)
        return { newCard: false, needsAttention: false }
    }
  }

  private settled(index: CardIndex, update: Extract<AgentConversationUpdate, { phase: 'settled' }>): void {
    // A reload mid-flight lost the card that sent it; the reply still deserves
    // a home in the current turn.
    const exchange = index.exchange(update.messageId, update.sessionId)
      ?? index.open(update.sessionId, { messageId: update.messageId, prompt: '', origin: 'prompted', cwd: '', timestamp: update.settledAt }).exchange
    settle(exchange, { status: update.status, reply: update.replyText, outputs: update.outputs ?? [], issueId: update.issueId, durationMs: update.durationMs })
    const ref = index.card(update.messageId)?.agentConversationRef
    if (ref) ref.starting = undefined
    exchange.toolCallCount = update.toolCallCount
    exchange.settledAt = update.settledAt
    index.showUpdateLine(update.sessionId, update.messageId, update.updateLine ?? null, update.settledAt)
  }

  private stopped(index: CardIndex, sessionId: string): void {
    const ref = index.latestCard(sessionId)?.agentConversationRef
    if (!ref) return
    for (const exchange of ref.exchanges) {
      // Stop keeps the queue, so a message still waiting will run.
      if (OPEN_STATUSES.has(exchange.status) && exchange.status !== 'queued') exchange.status = 'interrupted'
    }
    if (!ref.exchanges.some((exchange) => exchange.status === 'queued')) ref.closedByAgent = true
  }
}

// Fields degrade alone so an unexpected value from a newer host drops that
// field, not the whole parsed input.
const startedSessionInputSchema = z.object({
  prompt: z.string().optional(),
  title: z.string().trim().optional().catch(undefined),
  model_id: z.string().optional(),
  reasoning_effort: z.string().optional(),
  cwd: z.string().optional(),
  agent_provider: agentIdSchema.optional().catch(undefined),
})

/** A send_session or stop_session call names its session; a start_sessions call lists its sessions. */
const sessionToolInputSchema = z.object({
  session_id: z.string().optional(),
  message: z.string().optional(),
  sessions: z.array(startedSessionInputSchema).optional().catch(undefined),
  delivery: z.enum(['queue', 'steer']).optional().catch(undefined),
})

/** Cards rebuilt from one persisted transcript as it is read, row by row. */
export class TranscriptAgentConversations {
  private readonly index: CardIndex

  constructor(messages: Message[]) {
    this.index = new CardIndex(messages)
  }

  /** A genuine user turn: the next message per agent starts a fresh card. */
  closeTurn(): void {
    this.index.closeTurn()
  }

  /** One acting orchestration tool row. The host extracted its correlation
   *  facts: one for each exchange the row opened. A call that waited returns
   *  the row of the sessions whose report or notice it received, to show after it. */
  applyToolRow(
    toolName: string,
    toolInput: string | undefined,
    results: readonly AgentConversationResultProjection[],
    timestamp: number,
  ): Message | null {
    this.openFromToolRow(toolName, toolInput, results, timestamp)
    const waited = results.flatMap((result): OrchestrationItem[] => [
      ...(result.report ? [{ type: 'report' as const, report: result.report }] : []),
      ...(result.notice ? [{ type: 'notice' as const, notice: result.notice }] : []),
    ])
    return this.index.relayRow(relaySourcesOf(waited), nextMsgId(), timestamp)
  }

  private openFromToolRow(
    toolName: string,
    toolInput: string | undefined,
    results: readonly AgentConversationResultProjection[],
    timestamp: number,
  ): void {
    const input = parseSessionToolInput(toolInput)

    if (orchestrationToolOf(toolName) === 'stop_session') {
      const ref = input.session_id ? this.index.latestCard(input.session_id)?.agentConversationRef : undefined
      if (ref) ref.closedByAgent = true
      return
    }
    if (isSessionStartTool(toolName)) {
      this.openStarted(input.sessions ?? [], results, timestamp)
      return
    }
    const result = results[0]
    if (orchestrationToolOf(toolName) === 'send_session' && input.session_id) {
      const { exchange } = this.index.open(input.session_id, {
        messageId: result?.messageId,
        prompt: input.message ?? '',
        origin: 'prompted',
        provider: result?.provider,
        delivery: input.delivery === 'steer' ? 'steer' : undefined,
        cwd: '',
        serverId: result?.serverId,
        timestamp,
      })
      applyProgress(exchange, result?.progress)
      this.settleWaited(exchange, result, timestamp)
      this.showWaitingLine(input.session_id, result, timestamp)
    }
  }

  /** The line of a reply that no row of this transcript carries: its report still waits, or none is sent. */
  private showWaitingLine(sessionId: string, result: AgentConversationResultProjection | undefined, timestamp: number): void {
    this.index.showUpdateLine(sessionId, result?.messageId, result?.progress?.updateLine ?? null, timestamp, true)
  }

  /** The transcript is read to its end: the lines that waited for it go there. */
  finish(): void {
    this.index.showWaitingLines()
  }

  /** One card for each session a start_sessions row started; each result names its place in the list. */
  private openStarted(sessions: readonly z.infer<typeof startedSessionInputSchema>[], results: readonly AgentConversationResultProjection[], timestamp: number): void {
    for (const result of results) {
      const session = result.item === undefined ? undefined : sessions[result.item]
      if (!result.sessionId || !session) continue
      const { exchange } = this.index.open(result.sessionId, {
        messageId: result.messageId,
        prompt: session.prompt ?? '',
        title: session.title,
        origin: 'created',
        provider: result.provider ?? session.agent_provider,
        model: session.model_id,
        reasoningEffort: session.reasoning_effort,
        cwd: session.cwd ?? '',
        serverId: result.serverId,
        timestamp,
      })
      applyProgress(exchange, result.progress)
      this.settleWaited(exchange, result, timestamp)
      this.showWaitingLine(result.sessionId, result, timestamp)
    }
  }

  /** A call that waited for its exchange carries the report no later turn does. */
  private settleWaited(exchange: AgentExchange, result: AgentConversationResultProjection | undefined, timestamp: number): void {
    if (!result?.report) return
    settle(exchange, result.report)
    exchange.settledAt = timestamp
  }

  /** For a user turn from the orchestrator — reports and notices — the row
   *  that leads the parent's reply about them, to show in its place. Null for
   *  any other turn. */
  applyUserRow(text: string, timestamp: number): Message | null {
    const items = parseOrchestrationItems(text)
    if (!items) return null
    for (const item of items) {
      // A notice's request lives on the host while it waits, and a report ends
      // it; the notice itself changes no card.
      if (item.type === 'report') this.applyReport(item.report, timestamp)
    }
    return this.index.relayRow(relaySourcesOf(items), nextMsgId(), timestamp)
  }

  private applyReport(report: SessionReport, timestamp: number): void {
    // A report's dispatching tool row can sit outside the hydrated history
    // window; the reply still gets a card rather than being dropped.
    const exchange = this.index.exchange(report.messageId, report.sessionId)
      ?? this.index.open(report.sessionId, { messageId: report.messageId, prompt: '', origin: 'prompted', provider: report.provider, cwd: '', timestamp }).exchange
    const ref = (report.messageId ? this.index.card(report.messageId) : this.index.latestCard(report.sessionId))?.agentConversationRef
    if (ref && report.provider) ref.provider = report.provider
    settle(exchange, report)
    exchange.settledAt = timestamp
    // Only a report that did not wake this conversation showed its line to the person.
    this.index.showUpdateLine(report.sessionId, report.messageId, report.updateShown ? updateLineOf(report.reply) : null, timestamp)
    // The same turn answered these messages too; the report stands for them.
    for (const messageId of report.alsoMessageIds ?? []) {
      const answered = this.index.exchange(messageId, report.sessionId)
      if (!answered) continue
      settle(answered, report)
      answered.settledAt = timestamp
    }
  }
}

function parseSessionToolInput(toolInput: string | undefined): z.infer<typeof sessionToolInputSchema> {
  try {
    return sessionToolInputSchema.parse(JSON.parse(toolInput || '{}'))
  } catch {
    return {}
  }
}
