import type { AgentConversationUpdate } from '@solus/contracts/types'
import type { ExchangeRequest } from '@solus/contracts/session-exchange'


type ExchangeStatus = 'dispatched' | 'queued' | 'running' | 'awaiting_input' | 'rate_limited' | 'waiting_for_children' | 'answered' | 'done' | 'failed' | 'interrupted'

interface Exchange {
  messageId: string
  status: ExchangeStatus
  request: ExchangeRequest | null
}

interface Card {
  sessionId: string
  title: string
  exchanges: Exchange[]
}

export interface AgentPlanAwaiting {
  targetSessionId: string
  messageId: string
  sessionTitle: string
  planTitle: string
  content: string
}

export class AgentPlans {
  private readonly cards = new Map<string, Card>()
  private readonly decided = new Set<string>()
  private shown: readonly AgentPlanAwaiting[] = []

  apply(update: AgentConversationUpdate): void {
    switch (update.phase) {
      case 'dispatched': {
        const card = this.cards.get(update.sessionId) ?? { sessionId: update.sessionId, title: update.title, exchanges: [] }
        card.title = update.title
        card.exchanges.push({ messageId: update.messageId, status: 'dispatched', request: null })
        this.cards.set(update.sessionId, card)
        return
      }
      case 'attached':
        return
      case 'accepted':
        this.patch(update.sessionId, update.messageId, { status: update.state })
        return
      case 'awaiting_input':
        this.patch(update.sessionId, update.messageId, { status: 'awaiting_input', request: update.request })
        return
      case 'answered':
        this.patch(update.sessionId, update.messageId, { status: 'answered', request: null })
        return
      case 'rate_limited':
        this.patch(update.sessionId, update.messageId, { status: 'rate_limited' })
        return
      case 'settled': {
        const status: ExchangeStatus = update.status === 'completed' ? 'done' : update.status
        this.patch(update.sessionId, update.messageId, { status, request: null })
        return
      }
      case 'stopped': {
        const card = this.cards.get(update.sessionId)
        if (!card) return
        for (const exchange of card.exchanges) {
          if (exchange.status !== 'done' && exchange.status !== 'failed' && exchange.status !== 'queued') exchange.status = 'interrupted'
        }
        return
      }
    }
  }

  awaiting(): readonly AgentPlanAwaiting[] {
    const plans: AgentPlanAwaiting[] = []
    for (const card of this.cards.values()) {
      const last = card.exchanges[card.exchanges.length - 1]
      if (!last || this.decided.has(decisionKey(card.sessionId, last.messageId))) continue
      if (last.status === 'awaiting_input' && last.request?.kind === 'plan') {
        plans.push({ targetSessionId: card.sessionId, messageId: last.messageId, sessionTitle: card.title, planTitle: last.request.plan.title, content: last.request.plan.content })
      }
    }
    const shown = this.shown
    if (plans.length === shown.length && plans.every((plan, index) => samePlan(plan, shown[index]!))) return shown
    this.shown = plans
    return plans
  }

  markDecided(targetSessionId: string, messageId: string): void {
    this.decided.add(decisionKey(targetSessionId, messageId))
  }

  private patch(sessionId: string, messageId: string, change: Partial<Exchange>): void {
    const card = this.cards.get(sessionId)
    const exchange = card?.exchanges.find((candidate) => candidate.messageId === messageId) ?? card?.exchanges[card.exchanges.length - 1]
    if (!exchange) return
    Object.assign(exchange, change)
    this.decided.delete(decisionKey(sessionId, exchange.messageId))
  }
}

function samePlan(left: AgentPlanAwaiting, right: AgentPlanAwaiting): boolean {
  return left.targetSessionId === right.targetSessionId && left.messageId === right.messageId &&
    left.sessionTitle === right.sessionTitle && left.planTitle === right.planTitle && left.content === right.content
}

function decisionKey(targetSessionId: string, messageId: string): string {
  return `${targetSessionId}\u0000${messageId}`
}
