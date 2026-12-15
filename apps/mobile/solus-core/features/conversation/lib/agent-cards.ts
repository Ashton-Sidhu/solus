import { z } from 'zod'
import type { ToolItem } from './tool-item'
import type { AgentConversationResultProjection } from '@solus/contracts/session-history'
import { isSessionStartTool, orchestrationToolOf, parseOrchestrationItems, promptTitle, relaySourcesOf, tidyUpdateLine, updateLineOf, type OrchestrationItem, type RelaySource, type UpdateLine, type ExchangeOutcome, type SessionReport } from '@solus/contracts/session-exchange'
import { agentIdSchema, type AgentConversationUpdate, type AgentExchangeStatus, type AgentId, type ExchangeProgress } from '@solus/contracts/types'


export interface AgentExchangeState {
  readonly messageId: string
  readonly status: AgentExchangeStatus
}

export interface AgentItem {
  readonly kind: 'agent'
  readonly id: string
  readonly sessionId: string
  readonly provider: AgentId | null
  readonly title: string
  readonly serverId?: string
  readonly reasoningEffort?: string
  readonly model: string | null
  readonly prompt: string
  readonly reply: string | null
  readonly exchanges: readonly AgentExchangeState[]
  readonly startedAt: number
  readonly settledAt: number | null
  readonly durationMs: number | null
}

export function updatedAgentRows(rows: readonly (AgentItem | ToolItem)[], item: AgentItem | ToolItem): readonly (AgentItem | ToolItem)[] {
  const index = rows.findIndex(agent => agent.id === item.id)
  if (index === -1) return [...rows, item]
  const previous = rows[index]
  if (previous === item || (
    previous?.kind === 'tool' && item.kind === 'tool'
    && previous.report === item.report && previous.status === item.status
    && previous.input === item.input && previous.completedAt === item.completedAt
    && previous.providerTaskId === item.providerTaskId
  )) return rows
  const next = rows.slice()
  next[index] = item
  return next
}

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

export function agentCardStatus(item: Pick<AgentItem, 'exchanges'>): AgentExchangeStatus {
  for (let index = item.exchanges.length - 1; index >= 0; index -= 1) {
    const exchange = item.exchanges[index]!
    if (OPEN_STATUSES.has(exchange.status)) return exchange.status
  }
  return item.exchanges.at(-1)?.status ?? 'dispatched'
}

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

export interface AgentCardStore {
  get(id: string): AgentItem | undefined
  add(item: AgentItem | { kind: 'update'; id: string; timestamp: number; line: UpdateLine } | { kind: 'relay'; id: string; timestamp: number; sources: RelaySource[] }): void
  update(item: AgentItem): void
}

const startedSessionInputSchema = z.object({
  prompt: z.string().optional().catch(undefined),
  title: z.string().trim().min(1).optional().catch(undefined),
  reasoning_effort: z.string().optional().catch(undefined),
  model_id: z.string().optional().catch(undefined),
  agent_provider: agentIdSchema.optional().catch(undefined),
})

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
  private readonly currentBySession = new Map<string, string>()
  private readonly cardByExchange = new Map<string, string>()
  private readonly updates = new Set<string>()
  private nextCard = 0
  private nextExchange = 0

  constructor(private readonly store: AgentCardStore) {}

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
        this.showUpdate(update.sessionId, update.messageId, update.updateLine, update.settledAt)
        return
      case 'stopped':
        this.stop(update.sessionId)
        return
    }
  }

  applyToolRow(toolName: string, toolInput: string | undefined, results: readonly AgentConversationResultProjection[], timestamp: number): void {
    this.openTool(toolName, toolInput, results, timestamp)
    const waited = results.flatMap((result): OrchestrationItem[] => [
      ...(result.report ? [{ type: 'report' as const, report: result.report }] : []),
      ...(result.notice ? [{ type: 'notice' as const, notice: result.notice }] : []),
    ])
    const sources = relaySourcesOf(waited)
    if (sources.length) this.store.add({ kind: 'relay', id: `relay:wait:${++this.nextExchange}`, timestamp, sources })
  }

  private openTool(toolName: string, toolInput: string | undefined, results: readonly AgentConversationResultProjection[], timestamp: number): void {
    const input = sessionToolInput(toolInput)
    if (orchestrationToolOf(toolName) === 'stop_session') {
      if (input.session_id) this.stop(input.session_id)
      return
    }
    if (isSessionStartTool(toolName)) {
      for (const result of results) {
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
    this.setExchange(card, messageId, progressStatus(result?.progress), result?.progress?.updateLine)
    if (result?.report) this.settleReport(result.report, timestamp)
    this.showUpdate(sessionId, messageId, result?.progress?.updateLine, timestamp)
  }

  applyUserRow(text: string, timestamp: number): RelaySource[] | null {
    const items = parseOrchestrationItems(text)
    if (!items) return null
    for (const item of items) {
      if (item.type === 'report') this.settleReport(item.report, timestamp)
    }
    return relaySourcesOf(items)
  }

  private showUpdate(sessionId: string, messageId: string | undefined, text: string | null | undefined, timestamp: number): void {
    const id = `update-line:${messageId ?? sessionId}`
    if (!text || this.updates.has(id)) return
    const card = (messageId && this.cardFor(messageId)) || this.latestCard(sessionId)
    if (!card) return
    this.updates.add(id)
    this.store.add({ kind: 'update', id, timestamp, line: {
      sessionId, provider: card.provider ?? 'claude-code', title: card.title, text: tidyUpdateLine(text, card.title), serverId: card.serverId,
    } })
  }

  private settleReport(report: SessionReport, timestamp: number): void {
    const settled = { status: report.status, reply: report.reply, durationMs: report.durationMs, settledAt: timestamp }
    this.settle(report.sessionId, { messageId: report.messageId, provider: report.provider, ...settled })
    if (report.updateShown) this.showUpdate(report.sessionId, report.messageId, updateLineOf(report.reply), timestamp)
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

  private stop(sessionId: string): void {
    const card = this.latestCard(sessionId)
    if (!card) return
    const exchanges = card.exchanges.map((exchange) =>
      OPEN_STATUSES.has(exchange.status) && exchange.status !== 'queued' ? { ...exchange, status: 'interrupted' as const } : exchange)
    if (exchanges.some((exchange, index) => exchange !== card.exchanges[index])) this.store.update({ ...card, exchanges })
  }

  private setStatus(messageId: string, status: AgentExchangeStatus, onlyOpen: boolean): void {
    const card = this.cardFor(messageId)
    if (!card) return
    const exchange = card.exchanges.find((candidate) => candidate.messageId === messageId)
    if (!exchange || (onlyOpen && !OPEN_STATUSES.has(exchange.status))) return
    this.setExchange(card, messageId, status)
  }

  private setExchange(card: AgentItem, messageId: string, status: AgentExchangeStatus, updateLine?: string): void {
    const latest = this.store.get(card.id) ?? card
    const exchanges = latest.exchanges.map((exchange) => exchange.messageId === messageId ? { messageId, status } : exchange)
    this.store.update({ ...latest, exchanges, reply: updateLine ?? latest.reply })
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
