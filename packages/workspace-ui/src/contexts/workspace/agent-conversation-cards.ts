import type { AgentConversationRef, AgentConversationUpdate, AgentExchange, AgentExchangeStatus, AgentId, ExchangeProgress, Message, Session } from '@solus/contracts/types'
import type { AgentConversationResultProjection } from '@solus/contracts/session-history'
import { isSessionStartTool, orchestrationToolOf, parseOrchestrationItems, promptTitle, relaySourceOfUpdate, relaySourcesOf, tidyUpdateLine, updateLineOf, type ExchangeOutcome, type OrchestrationItem, type RelaySource, type SessionOutput, type SessionReport } from '@solus/contracts/session-exchange'
import { z } from 'zod'
import { isAgentNotice, nextMsgId } from './session.utils'
import { agentIdSchema } from '@solus/contracts/types'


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
  messageId?: string
  prompt: string
  origin: AgentConversationRef['origin']
  provider?: AgentId
  title?: string
  starting?: boolean
  delivery?: 'queue' | 'steer'
  model?: string
  reasoningEffort?: string
  cwd: string
  serverId?: string
  timestamp: number
}

interface OpenedExchange {
  exchange: AgentExchange
  newCard: boolean
}

class CardIndex {
  private currentBySession = new Map<string, Message>()
  private cardByExchange = new Map<string, Message>()
  private countBySession = new Map<string, number>()
  private updateLineIds = new Set<string>()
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
      ref.closedByAgent = undefined
      if (opening.title) ref.title = opening.title
      if (opening.model) ref.model = opening.model
      if (opening.reasoningEffort) ref.reasoningEffort = opening.reasoningEffort
      if (opening.provider) ref.provider = opening.provider
      if (opening.serverId) ref.serverId = opening.serverId
      this.cardByExchange.set(exchange.messageId, current)
      return { exchange: ref.exchanges.at(-1)!, newCard: false }
    }
    const message: Message = {
      id: nextMsgId(),
      role: 'assistant',
      content: '',
      agentConversationRef: {
        sessionId,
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
    return messageId
      ? exchanges.find((exchange) => exchange.messageId === messageId)
      : exchanges.find((exchange) => OPEN_STATUSES.has(exchange.status) || exchange.status === 'lost')
  }

  card(messageId: string): Message | undefined {
    return this.cardByExchange.get(messageId)
  }

  startedCard(sessionId: string): Message | undefined {
    return this.messages.find((message) => message.agentConversationRef?.sessionId === sessionId && message.agentConversationRef.origin === 'created')
  }

  latestCard(sessionId: string): Message | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i]!.agentConversationRef?.sessionId === sessionId) return this.messages[i]
    }
    return undefined
  }

  showUpdateLine(sessionId: string, messageId: string | undefined, text: string | null, timestamp: number, atEnd = false): void {
    const id = `update-line:${messageId ?? sessionId}`
    const ref = ((messageId && this.card(messageId)) || this.latestCard(sessionId))?.agentConversationRef
    if (!text || !ref || this.updateLineIds.has(id)) return
    this.updateLineIds.add(id)
    const title = this.startedCard(sessionId)?.agentConversationRef?.title ?? ref.title
    const row: Message = {
      id, role: 'system', content: '', timestamp,
      updateLine: { sessionId, provider: ref.provider, title, text: tidyUpdateLine(text, title), ...(ref.serverId && { serverId: ref.serverId }) },
    }
    if (atEnd) this.waitingLines.push(row)
    else this.messages.push(row)
  }

  showWaitingLines(): void {
    this.messages.push(...this.waitingLines)
    this.waitingLines = []
  }

  named(source: RelaySource): RelaySource {
    const card = (source.messageId && this.card(source.messageId)) || this.latestCard(source.sessionId)
    const ref = card?.agentConversationRef
    if (!card || !ref) return source
    const title = this.startedCard(source.sessionId)?.agentConversationRef?.title ?? ref.title
    return { ...source, title, provider: source.provider ?? ref.provider, cardId: card.id }
  }

  relayRow(sources: readonly RelaySource[], id: string, timestamp: number): Message | null {
    return sources.length ? { id, role: 'system', content: '', relay: sources.map((source) => this.named(source)), timestamp } : null
  }
}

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
  if (!exchange.answers?.length) {
    const answers = answersFrom(report.outputs)
    if (answers.length) exchange.answers = answers
  }
  if (!exchange.answers?.length) exchange.request = undefined
  exchange.questions = undefined
  exchange.reply = report.reply
  if (report.outputs.length) exchange.outputs = report.outputs
  if (report.issueId) exchange.issueId = report.issueId
  if (report.durationMs !== undefined) exchange.durationMs = report.durationMs
}

function applyProgress(exchange: AgentExchange, progress: ExchangeProgress | undefined): void {
  if (!progress) {
    exchange.status = 'lost'
    return
  }
  if (progress.state === 'settled') exchange.status = SETTLED_STATUS[progress.outcome ?? 'completed']
  else if (progress.state === 'reply_queued') exchange.status = 'running'
  else exchange.status = progress.state
  if (progress.state === 'awaiting_input') exchange.request = progress.request
  exchange.questions = progress.questions
  if (progress.state === 'rate_limited') exchange.rateLimitedUntil = progress.resetsAt
}

interface CardUpdateResult {
  newCard: boolean
  needsAttention: boolean
}

export class AgentConversationCards {
  private indexes = new WeakMap<Message[], CardIndex>()

  private index(session: Session): CardIndex {
    let index = this.indexes.get(session.messages)
    if (!index) {
      index = new CardIndex(session.messages)
      this.indexes.set(session.messages, index)
    }
    return index
  }

  rebuild(session: Session): void {
    this.indexes.set(session.messages, new CardIndex(session.messages))
  }

  closeTurn(session: Session): void {
    this.indexes.get(session.messages)?.closeTurn()
  }

  relayRow(session: Session, text: string, id: string, timestamp: number): Message | null {
    const items = parseOrchestrationItems(text)
    return items ? this.index(session).relayRow(relaySourcesOf(items), id, timestamp) : null
  }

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
      case 'attached':
        this.attached(index, update)
        return { newCard: false, needsAttention: false }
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
      case 'questions':
        return { newCard: false, needsAttention: this.questionsChanged(index, update) }
      case 'settled':
        this.settled(index, update)
        return { newCard: false, needsAttention: true }
      case 'stopped':
        this.stopped(index, update.sessionId)
        return { newCard: false, needsAttention: false }
    }
  }

  private settled(index: CardIndex, update: Extract<AgentConversationUpdate, { phase: 'settled' }>): void {
    const exchange = index.exchange(update.messageId, update.sessionId)
      ?? index.open(update.sessionId, { messageId: update.messageId, prompt: '', origin: 'prompted', cwd: '', timestamp: update.settledAt }).exchange
    settle(exchange, { status: update.status, reply: update.replyText, outputs: update.outputs ?? [], issueId: update.issueId, durationMs: update.durationMs })
    const ref = index.card(update.messageId)?.agentConversationRef
    if (ref) ref.starting = undefined
    exchange.toolCallCount = update.toolCallCount
    exchange.settledAt = update.settledAt
    index.showUpdateLine(update.sessionId, update.messageId, update.updateLine ?? null, update.settledAt)
  }

  private attached(index: CardIndex, update: Extract<AgentConversationUpdate, { phase: 'attached' }>): void {
    const ref = index.card(update.messageId)?.agentConversationRef
    if (!ref) return
    ref.starting = undefined
    if (update.cwd) ref.cwd = update.cwd
  }

  private questionsChanged(index: CardIndex, update: Extract<AgentConversationUpdate, { phase: 'questions' }>): boolean {
    const exchange = index.exchange(update.messageId, update.sessionId)
    if (!exchange || !OPEN_STATUSES.has(exchange.status)) return false
    const asked = update.questions.length > (exchange.questions?.length ?? 0)
    exchange.questions = update.questions
    return asked
  }

  private stopped(index: CardIndex, sessionId: string): void {
    const ref = index.latestCard(sessionId)?.agentConversationRef
    if (!ref) return
    for (const exchange of ref.exchanges) {
      if (OPEN_STATUSES.has(exchange.status) && exchange.status !== 'queued') exchange.status = 'interrupted'
    }
    if (!ref.exchanges.some((exchange) => exchange.status === 'queued')) ref.closedByAgent = true
  }
}


const startedSessionInputSchema = z.object({
  prompt: z.string().optional(),
  title: z.string().trim().optional().catch(undefined),
  model_id: z.string().optional(),
  reasoning_effort: z.string().optional(),
  cwd: z.string().optional(),
  agent_provider: agentIdSchema.optional().catch(undefined),
})

const sessionToolInputSchema = z.object({
  session_id: z.string().optional(),
  message: z.string().optional(),
  sessions: z.array(startedSessionInputSchema).optional().catch(undefined),
  delivery: z.enum(['queue', 'steer']).optional().catch(undefined),
})

export class TranscriptAgentConversations {
  private readonly index: CardIndex

  constructor(messages: Message[]) {
    this.index = new CardIndex(messages)
  }

  closeTurn(): void {
    this.index.closeTurn()
  }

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

  private showWaitingLine(sessionId: string, result: AgentConversationResultProjection | undefined, timestamp: number): void {
    this.index.showUpdateLine(sessionId, result?.messageId, result?.progress?.updateLine ?? null, timestamp, true)
  }

  finish(): void {
    this.index.showWaitingLines()
  }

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

  private settleWaited(exchange: AgentExchange, result: AgentConversationResultProjection | undefined, timestamp: number): void {
    if (!result?.report) return
    settle(exchange, result.report)
    exchange.settledAt = timestamp
  }

  applyUserRow(text: string, timestamp: number): Message | null {
    const items = parseOrchestrationItems(text)
    if (!items) return null
    for (const item of items) {
      if (item.type === 'report') this.applyReport(item.report, timestamp)
    }
    return this.index.relayRow(relaySourcesOf(items), nextMsgId(), timestamp)
  }

  private applyReport(report: SessionReport, timestamp: number): void {
    const exchange = this.index.exchange(report.messageId, report.sessionId)
      ?? this.index.open(report.sessionId, { messageId: report.messageId, prompt: '', origin: 'prompted', provider: report.provider, cwd: '', timestamp }).exchange
    const ref = (report.messageId ? this.index.card(report.messageId) : this.index.latestCard(report.sessionId))?.agentConversationRef
    if (ref && report.provider) ref.provider = report.provider
    settle(exchange, report)
    exchange.settledAt = timestamp
    this.index.showUpdateLine(report.sessionId, report.messageId, report.updateShown ? updateLineOf(report.reply) : null, timestamp)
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
