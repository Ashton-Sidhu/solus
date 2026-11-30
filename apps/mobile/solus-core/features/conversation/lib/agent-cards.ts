import { z } from 'zod'
import type { AgentConversationResultProjection } from '@solus/contracts/session-history'
import { isSessionStartTool, orchestrationToolOf, parseOrchestrationItems, promptTitle, RELAY_STATE_WORDS, relaySourceOfUpdate, relaySourcesOf, type ExchangeOutcome, type OrchestrationItem, type RelaySource, type SessionReport } from '@solus/contracts/session-exchange'
import { agentIdSchema, type AgentConversationUpdate, type AgentExchangeStatus, type AgentId, type ExchangeProgress } from '@solus/contracts/types'

/**
 * Agent cards for the native transcript: one card per other Solus session per
 * turn, holding this conversation's exchanges with it. The rules follow the
 * desktop card index (`workspace-ui/.../agent-conversation-cards.ts`): live,
 * the host's `agent_conversation_update`s drive a card; on reload, an
 * orchestration tool row opens an exchange at the state the host stamped on it
 * (`agentConversationResults`), and a `[session report]` turn settles it.
 */

export interface AgentExchangeState {
  readonly messageId: string
  readonly status: AgentExchangeStatus
}

export interface AgentItem {
  readonly kind: 'agent'
  readonly id: string
  /** The other session, known from dispatch. */
  readonly sessionId: string
  readonly provider: AgentId | null
  readonly title: string
  readonly serverId?: string
  readonly reasoningEffort?: string
  readonly model: string | null
  /** The newest message this conversation sent it. */
  readonly prompt: string
  /** Its newest reply, once an exchange settled. */
  readonly reply: string | null
  readonly exchanges: readonly AgentExchangeState[]
  readonly startedAt: number
  readonly settledAt: number | null
  readonly durationMs: number | null
}

/** The acting orchestration tools, for Claude (`mcp__solus__*`) and Codex (bare
 *  names). read/list/search only observe; they open no exchange. */
export function isAgentConversationTool(name: string | undefined): boolean {
  return orchestrationToolOf(name) !== null
}

const OPEN_STATUSES: ReadonlySet<AgentExchangeStatus> = new Set([
  'dispatched', 'queued', 'running', 'awaiting_input', 'rate_limited', 'waiting_for_children', 'answered',
])

const SETTLED_STATUS = {
  completed: 'done',
  interrupted: 'interrupted',
  failed: 'failed',
} satisfies Record<ExchangeOutcome, AgentExchangeStatus>

/** A card reads as its newest open exchange, else its newest exchange. */
export function agentCardStatus(item: Pick<AgentItem, 'exchanges'>): AgentExchangeStatus {
  for (let index = item.exchanges.length - 1; index >= 0; index -= 1) {
    const exchange = item.exchanges[index]!
    if (OPEN_STATUSES.has(exchange.status)) return exchange.status
  }
  return item.exchanges.at(-1)?.status ?? 'dispatched'
}

/** Where the host said a rebuilt exchange stood when it read the page. One it
 *  no longer carries was lost to a restart, unless a later report settles it. */
function progressStatus(progress: ExchangeProgress | undefined): AgentExchangeStatus {
  if (!progress) return 'lost'
  if (progress.state === 'settled') return SETTLED_STATUS[progress.outcome ?? 'completed']
  if (progress.state === 'reply_queued') return 'running'
  return progress.state
}

interface Opening {
  messageId: string | undefined
  prompt: string
  provider?: AgentId
  title?: string
  model?: string
  reasoningEffort?: string
  serverId?: string
  timestamp: number
}

/** Where the model keeps cards: `add` puts a new card in the feed at the current position. */
export interface AgentCardStore {
  get(id: string): AgentItem | undefined
  add(item: AgentItem): void
  update(item: AgentItem): void
}

// Fields degrade alone, so an unexpected value from a newer host drops that field, not the input.
const startedSessionInputSchema = z.object({
  prompt: z.string().optional().catch(undefined),
  title: z.string().trim().min(1).optional().catch(undefined),
  reasoning_effort: z.string().optional().catch(undefined),
  model_id: z.string().optional().catch(undefined),
  agent_provider: agentIdSchema.optional().catch(undefined),
})

/** A send_session or stop_session call names its session; a start_sessions call lists its sessions. */
const sessionToolInputSchema = z.object({
  session_id: z.string().optional().catch(undefined),
  message: z.string().optional().catch(undefined),
  sessions: z.array(startedSessionInputSchema).optional().catch(undefined),
})

const sessionToolInput = (input: string | undefined): z.infer<typeof sessionToolInputSchema> => {
  try {
    return sessionToolInputSchema.catch({}).parse(JSON.parse(input || '{}'))
  } catch {
    return {}
  }
}

export class AgentCards {
  /** Session id → this turn's card. Cleared by every genuine user turn. */
  private readonly currentBySession = new Map<string, string>()
  /** Exchange id → its card, so a late result lands in the card that sent it. */
  private readonly cardByExchange = new Map<string, string>()
  private nextCard = 0
  private nextExchange = 0

  constructor(private readonly store: AgentCardStore) {}

  /** A genuine user turn: the next message per agent starts a fresh card. */
  closeTurn(): void {
    this.currentBySession.clear()
  }

  apply(update: AgentConversationUpdate): void {
    switch (update.phase) {
      case 'dispatched':
        this.open(update.sessionId, {
          messageId: update.messageId, prompt: update.prompt, provider: update.provider,
          title: update.title, model: update.model, reasoningEffort: update.reasoningEffort, serverId: update.serverId, timestamp: update.dispatchedAt,
        })
        return
      // The session's id is known from dispatch; nothing on the card changes.
      case 'attached':
        return
      case 'accepted':
        this.setStatus(update.messageId, update.state, true)
        return
      case 'awaiting_input':
        this.setStatus(update.messageId, 'awaiting_input', false)
        return
      case 'rate_limited':
        this.setStatus(update.messageId, 'rate_limited', true)
        return
      case 'answered':
        this.setStatus(update.messageId, 'answered', false)
        return
      case 'settled':
        this.settle(update.sessionId, {
          messageId: update.messageId, status: update.status, reply: update.replyText,
          durationMs: update.durationMs, settledAt: update.settledAt,
        })
        return
      case 'stopped':
        this.stop(update.sessionId)
        return
    }
  }

  /** One acting orchestration tool row from history, with one result for each
   *  exchange it opened. A call that waited returns the "From" line of the
   *  reports and notices it received, to show after it. */
  applyToolRow(toolName: string, toolInput: string | undefined, results: readonly AgentConversationResultProjection[], timestamp: number): string | null {
    this.openFromToolRow(toolName, toolInput, results, timestamp)
    const waited = results.flatMap((result): OrchestrationItem[] => [
      ...(result.report ? [{ type: 'report' as const, report: result.report }] : []),
      ...(result.notice ? [{ type: 'notice' as const, notice: result.notice }] : []),
    ])
    return waited.length ? this.relayLine(relaySourcesOf(waited)) : null
  }

  /** The "From" line of an update that ended the sender's waiting tool call:
   *  the model read it in the call's result, and no prompt carries it. */
  waitedRelayText(update: AgentConversationUpdate): string | null {
    const source = relaySourceOfUpdate(update)
    return source ? this.relayLine([source]) : null
  }

  private openFromToolRow(toolName: string, toolInput: string | undefined, results: readonly AgentConversationResultProjection[], timestamp: number): void {
    const input = sessionToolInput(toolInput)
    if (orchestrationToolOf(toolName) === 'stop_session') {
      if (input.session_id) this.stop(input.session_id)
      return
    }
    if (isSessionStartTool(toolName)) {
      for (const result of results) {
        // Each result names its place in the call's list of sessions.
        const session = result.item === undefined ? undefined : input.sessions?.[result.item]
        if (result.sessionId && session) this.openFromRow(result.sessionId, result, { prompt: session.prompt ?? '', title: session.title }, session, timestamp)
      }
      return
    }
    if (input.session_id) this.openFromRow(input.session_id, results[0], { prompt: input.message ?? '' }, {}, timestamp)
  }

  private openFromRow(
    sessionId: string,
    result: AgentConversationResultProjection | undefined,
    sent: { prompt: string; title?: string },
    input: { agent_provider?: AgentId; model_id?: string; reasoning_effort?: string },
    timestamp: number,
  ): void {
    const card = this.open(sessionId, {
      messageId: result?.messageId,
      prompt: sent.prompt,
      provider: result?.provider ?? input.agent_provider,
      title: sent.title,
      model: input.model_id,
      reasoningEffort: input.reasoning_effort,
      serverId: result?.serverId,
      timestamp,
    })
    const messageId = card.exchanges.at(-1)!.messageId
    this.setExchange(card, messageId, progressStatus(result?.progress))
    // A call that waited for its exchange carries the report no later turn does.
    if (result?.report) this.settleReport(result.report, timestamp)
  }

  /** For a user row from the orchestrator (reports and notices): the "From"
   *  line that goes above the reply it woke, after its reports settle their
   *  cards. Null for the person's own prompt. */
  applyUserRow(text: string, timestamp: number): string | null {
    const items = parseOrchestrationItems(text)
    if (!items) return null
    for (const item of items) if (item.type === 'report') this.settleReport(item.report, timestamp)
    return this.relayLine(relaySourcesOf(items))
  }

  /** The "From" line of a delivered report or notice, live: its cards settle
   *  through their own updates. Null for text that carries none. */
  relayText(text: string): string | null {
    const items = parseOrchestrationItems(text)
    return items ? this.relayLine(relaySourcesOf(items)) : null
  }

  /** Each session the news is from, named as its card names it, with its
   *  state (docs/plans/meta-thread.md). */
  private relayLine(sources: readonly RelaySource[]): string {
    const named = sources.map((source) => {
      const card = (source.messageId ? this.cardFor(source.messageId) : undefined) ?? this.latestCard(source.sessionId)
      const pullRequests = (source.pullRequests ?? []).map((number) => ` · PR #${number}`).join('')
      return `${card?.title ?? source.sessionId.slice(0, 8)} · ${RELAY_STATE_WORDS[source.state]}${pullRequests}`
    })
    return `From ${named.join(', ')}`
  }

  private settleReport(report: SessionReport, timestamp: number): void {
    const settled = { status: report.status, reply: report.reply, durationMs: report.durationMs, settledAt: timestamp }
    this.settle(report.sessionId, { messageId: report.messageId, provider: report.provider, ...settled })
    for (const messageId of report.alsoMessageIds ?? []) {
      const card = this.cardFor(messageId)
      if (card) this.setExchange(card, messageId, SETTLED_STATUS[report.status])
    }
  }

  private open(sessionId: string, opening: Opening): AgentItem {
    const messageId = opening.messageId ?? `rebuilt:${sessionId}:${(this.nextExchange += 1)}`
    const exchange: AgentExchangeState = { messageId, status: 'dispatched' }
    const currentId = this.currentBySession.get(sessionId)
    const current = currentId ? this.store.get(currentId) : undefined
    let card: AgentItem
    if (current) {
      card = {
        ...current,
        prompt: opening.prompt || current.prompt,
        title: opening.title || current.title,
        model: opening.model ?? current.model,
        reasoningEffort: opening.reasoningEffort ?? current.reasoningEffort,
        serverId: opening.serverId ?? current.serverId,
        provider: opening.provider ?? current.provider,
        exchanges: [...current.exchanges, exchange],
        settledAt: null,
        durationMs: null,
      }
      this.store.update(card)
    } else {
      this.nextCard += 1
      card = {
        kind: 'agent',
        id: `agent:${this.nextCard}`,
        sessionId,
        provider: opening.provider ?? null,
        title: opening.title || (opening.prompt ? promptTitle(opening.prompt) : 'Agent session'),
        model: opening.model ?? null,
        reasoningEffort: opening.reasoningEffort,
        serverId: opening.serverId,
        prompt: opening.prompt,
        reply: null,
        exchanges: [exchange],
        startedAt: opening.timestamp,
        settledAt: null,
        durationMs: null,
      }
      this.store.add(card)
      this.currentBySession.set(sessionId, card.id)
    }
    this.cardByExchange.set(messageId, card.id)
    return card
  }

  private settle(sessionId: string, settled: {
    messageId?: string; status: ExchangeOutcome; reply: string; durationMs?: number; settledAt: number; provider?: AgentId
  }): void {
    // The card that sent it, else the agent's card this turn; a reply whose
    // dispatch fell outside what is loaded still gets a card.
    const card = (settled.messageId ? this.cardFor(settled.messageId) : undefined)
      ?? this.latestOpenCard(sessionId)
      ?? this.open(sessionId, { messageId: settled.messageId, prompt: '', provider: settled.provider, timestamp: settled.settledAt })
    const messageId = settled.messageId && card.exchanges.some((exchange) => exchange.messageId === settled.messageId)
      ? settled.messageId
      : (card.exchanges.find((exchange) => OPEN_STATUSES.has(exchange.status) || exchange.status === 'lost') ?? card.exchanges.at(-1)!).messageId
    const latest = this.store.get(card.id) ?? card
    this.store.update({
      ...latest,
      provider: settled.provider ?? latest.provider,
      reply: settled.reply.trim() || latest.reply,
      exchanges: latest.exchanges.map((exchange) => exchange.messageId === messageId ? { messageId, status: SETTLED_STATUS[settled.status] } : exchange),
      settledAt: settled.settledAt,
      durationMs: settled.durationMs ?? null,
    })
  }

  /** Stop keeps the queue, so a message still waiting will run. */
  private stop(sessionId: string): void {
    const card = this.latestCard(sessionId)
    if (!card) return
    const exchanges = card.exchanges.map((exchange) =>
      OPEN_STATUSES.has(exchange.status) && exchange.status !== 'queued' ? { ...exchange, status: 'interrupted' as const } : exchange)
    if (exchanges.some((exchange, index) => exchange !== card.exchanges[index])) this.store.update({ ...card, exchanges })
  }

  /** `onlyOpen`: a late progress update never reopens a settled exchange. */
  private setStatus(messageId: string, status: AgentExchangeStatus, onlyOpen: boolean): void {
    const card = this.cardFor(messageId)
    if (!card) return
    const exchange = card.exchanges.find((candidate) => candidate.messageId === messageId)
    if (!exchange || (onlyOpen && !OPEN_STATUSES.has(exchange.status))) return
    this.setExchange(card, messageId, status)
  }

  private setExchange(card: AgentItem, messageId: string, status: AgentExchangeStatus): void {
    const latest = this.store.get(card.id) ?? card
    const exchanges = latest.exchanges.map((exchange) => exchange.messageId === messageId ? { messageId, status } : exchange)
    this.store.update({ ...latest, exchanges })
  }

  private cardFor(messageId: string): AgentItem | undefined {
    const id = this.cardByExchange.get(messageId)
    return id ? this.store.get(id) : undefined
  }

  private latestOpenCard(sessionId: string): AgentItem | undefined {
    const card = this.latestCard(sessionId)
    return card?.exchanges.some((exchange) => OPEN_STATUSES.has(exchange.status) || exchange.status === 'lost') ? card : undefined
  }

  private latestCard(sessionId: string): AgentItem | undefined {
    const currentId = this.currentBySession.get(sessionId)
    if (currentId) return this.store.get(currentId)
    let latest: AgentItem | undefined
    for (const id of this.cardByExchange.values()) {
      const card = this.store.get(id)
      if (card?.sessionId === sessionId && (!latest || card.startedAt >= latest.startedAt)) latest = card
    }
    return latest
  }
}
