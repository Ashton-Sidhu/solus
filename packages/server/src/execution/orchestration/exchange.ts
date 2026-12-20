import type { AgentId, QuestionRequest } from '@solus/contracts/types'
import type { ExchangeOutcome, ExchangeRequest, ExchangeUpdate, OrchestrationItem, SessionOutput } from '@solus/contracts/session-exchange'
import type { DelegatedRequest } from '@solus/contracts/session-execution'
import type { RunFacts } from '../../data/sessions/run-ledger'
import { addOutput } from './session-outputs'


export type ExchangeState = 'dispatched' | 'queued' | 'running' | 'awaiting_input' | 'rate_limited' | 'waiting_for_children' | 'settled'

export interface Exchange {
  exchangeId: string
  kind: 'create' | 'independent' | 'prompt'
  senderSessionId: string
  targetSessionId: string
  targetHostId?: string
  provider: AgentId
  notify: boolean
  reportsAlone?: boolean
  runId?: string
  state: ExchangeState
  request?: ExchangeRequest
  questions?: QuestionRequest[]
  outputs: SessionOutput[]
  notices: string[]
  rateLimitResetsAt?: number
  rateLimitType?: string
  cwd?: string
  answers: string[]
  stops: number
  reportedBy?: string
  toolCallCount?: number
  delegatedRequest?: DelegatedRequest
  wait?: { resolve: (item: OrchestrationItem | null) => void; timer: ReturnType<typeof setTimeout> }
  outcome?: ExchangeOutcome
  revising: boolean
  dispatchedAt: number
  parentExchangeIds?: string[]
  fingerprint?: string
  disposition?: 'started' | 'steered' | 'queued'
  settledAt?: number
  report?: import('@solus/contracts/session-exchange').SessionReport
  deliveryState?: 'pending' | 'queued' | 'accepted' | 'disposed'
  deliveryQueueId?: string
  run?: RunFacts
}

export type ExchangeEvent =
  | { type: 'queued'; runId: string }
  | { type: 'started'; runId: string }
  | { type: 'input_requested'; request: ExchangeRequest }
  | { type: 'input_resolved'; outputs: SessionOutput[] }
  | { type: 'question_asked'; question: QuestionRequest }
  | { type: 'question_closed'; questionId: string; outputs: SessionOutput[] }
  | { type: 'rate_limited' }
  | { type: 'revision_requested' }
  | { type: 'children_pending'; runId: string }
  | { type: 'settled'; runId?: string; outcome: ExchangeOutcome }

const CLIENT_REQUESTER_PREFIX = 'client:'

export function clientRequesterKey(grantId: string): string {
  return `${CLIENT_REQUESTER_PREFIX}${grantId}`
}

const REMOTE_SENDER_PREFIX = 'remote:'

export function remoteSenderKey(senderThere: string): string {
  return `${REMOTE_SENDER_PREFIX}${senderThere}`
}

export function isRemoteSender(sender: string): boolean {
  return sender.startsWith(REMOTE_SENDER_PREFIX)
}

const SERVICE_SENDER_PREFIX = 'service:'

export function serviceSenderKey(installationId: string): string {
  return `${SERVICE_SENDER_PREFIX}${installationId}`
}

const PERSON_RUN_SENDER_PREFIX = 'run:'

export function personRunSenderKey(ownerKey: string): string {
  return `${PERSON_RUN_SENDER_PREFIX}${ownerKey}`
}

export function isWatchedSender(sender: string): boolean {
  return isRemoteSender(sender) || sender.startsWith(SERVICE_SENDER_PREFIX) || sender.startsWith(PERSON_RUN_SENDER_PREFIX)
}

export function senderSessionOf(sender: string): string | undefined {
  return sender.startsWith(CLIENT_REQUESTER_PREFIX) || isWatchedSender(sender) ? undefined : sender
}

export function exchangeUpdateOf(exchange: Exchange, delegatedRequest: DelegatedRequest | undefined): ExchangeUpdate {
  const update: ExchangeUpdate = {
    exchangeId: exchange.exchangeId,
    sessionId: exchange.targetSessionId,
    state: exchange.state,
    answers: [...exchange.answers],
    stops: exchange.stops,
    outputs: exchange.outputs,
  }
  if (exchange.cwd) update.cwd = exchange.cwd
  if (exchange.request) update.request = exchange.request
  if (exchange.questions?.length) update.questions = exchange.questions
  if (exchange.state === 'rate_limited') update.rateLimit = { resetsAt: exchange.rateLimitResetsAt, limitType: exchange.rateLimitType }
  if (delegatedRequest) update.delegatedRequest = delegatedRequest
  if (exchange.report) update.report = exchange.report
  if (exchange.reportedBy) update.reportedBy = exchange.reportedBy
  if (exchange.toolCallCount !== undefined) update.toolCallCount = exchange.toolCallCount
  if (exchange.settledAt) update.settledAt = exchange.settledAt
  return update
}

export function isOpenExchange(exchange: Exchange): boolean {
  return exchange.state !== 'settled'
}

export function applyExchangeEvent(exchange: Exchange, event: ExchangeEvent): boolean {
  if (exchange.state === 'settled') return false
  switch (event.type) {
    case 'queued': return queue(exchange, event.runId)
    case 'started': return start(exchange, event.runId)
    case 'input_requested':
      exchange.state = 'awaiting_input'
      exchange.request = event.request
      return true
    case 'input_resolved':
      if (exchange.state !== 'awaiting_input') return false
      exchange.state = 'running'
      for (const output of event.outputs) addOutput(exchange.outputs, output)
      return true
    case 'question_asked': return askQuestion(exchange, event.question)
    case 'question_closed': return closeQuestion(exchange, event.questionId, event.outputs)
    case 'rate_limited':
      if (exchange.state === 'rate_limited' || exchange.state === 'awaiting_input') return false
      exchange.state = 'rate_limited'
      return true
    case 'children_pending':
      if (exchange.runId && exchange.runId !== event.runId) return false
      exchange.state = 'waiting_for_children'
      return true
    case 'revision_requested':
      if (exchange.state !== 'awaiting_input' && exchange.state !== 'running') return false
      exchange.revising = true
      return true
    case 'settled': return settle(exchange, event.runId, event.outcome)
  }
}

function askQuestion(exchange: Exchange, question: QuestionRequest): boolean {
  if (exchange.questions?.some((open) => open.questionId === question.questionId)) return false
  exchange.questions = [...exchange.questions ?? [], question]
  return true
}

function closeQuestion(exchange: Exchange, questionId: string, outputs: SessionOutput[]): boolean {
  const questions = exchange.questions?.filter((question) => question.questionId !== questionId)
  if (!questions || questions.length === exchange.questions?.length) return false
  exchange.questions = questions
  for (const output of outputs) addOutput(exchange.outputs, output)
  return true
}

function queue(exchange: Exchange, runId: string): boolean {
  if (exchange.state !== 'dispatched' && !exchange.revising) return false
  exchange.state = 'queued'
  exchange.runId = runId
  exchange.revising = false
  return true
}

function start(exchange: Exchange, runId: string): boolean {
  if (exchange.runId === runId && exchange.state !== 'dispatched' && exchange.state !== 'queued' && exchange.state !== 'rate_limited') return false
  if (exchange.state === 'awaiting_input' && !exchange.revising && (!exchange.runId || exchange.runId === runId)) {
    exchange.runId = runId
    return false
  }
  exchange.state = 'running'
  exchange.runId = runId
  exchange.revising = false
  return true
}

function settle(exchange: Exchange, runId: string | undefined, outcome: ExchangeOutcome): boolean {
  if (exchange.revising) return false
  if (runId && exchange.runId && runId !== exchange.runId) return false
  exchange.state = 'settled'
  exchange.outcome = outcome
  return true
}
