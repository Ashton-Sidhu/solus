import type { AgentId } from '@solus/contracts/types'
import type { ExchangeOutcome, ExchangeRequest, ExchangeUpdate, OrchestrationItem, SessionOutput } from '@solus/contracts/session-exchange'
import type { DelegatedRequest } from '@solus/contracts/session-execution'
import { addOutput } from './session-outputs'

/**
 * One message from a sender to a target session, from the moment the sender's
 * host accepts it until its turn settles. Two roles change it. The session
 * role (`SessionExchanges`, on the host that runs the target) writes where its
 * turn stands, through `applyExchangeEvent`. The sender role
 * (`SessionOrchestrator`, on the sender's host) writes what the sender was
 * told. On one host both roles hold the same record; on two hosts each holds
 * its own, and the sender's copy takes each `ExchangeUpdate` the session host
 * sends (docs/plans/session-exchanges-on-session-host.md).
 */

export type ExchangeState = 'dispatched' | 'queued' | 'running' | 'awaiting_input' | 'rate_limited' | 'waiting_for_children' | 'settled'

export interface Exchange {
  exchangeId: string
  kind: 'create' | 'independent' | 'prompt'
  /** Who sent the message: a session id, the requester key of an outside app
   *  (`client:<grantId>`, plans/035 §8), or, on the host that runs the target,
   *  the key of a sender on another host (`remote:<its key there>`). A
   *  session's cards hear every change, and its report is delivered to it; an
   *  app has neither and reads the exchange with `read_session_exchange`; a
   *  sender on another host hears each change as an `ExchangeUpdate`. */
  senderSessionId: string
  /** The target session, known from dispatch: a created session's id is chosen before its provider starts. */
  targetSessionId: string
  /** The host the target session runs on, when it is not this host (docs/plans/session-exchanges-on-session-host.md). */
  targetHostId?: string
  provider: AgentId
  /** Whether the result wakes the sender's model, or is only shown on its card. */
  notify: boolean
  /** The `start_sessions` call that started the target together with other
   *  sessions. Their reports reach the sender in one prompt, when the last of
   *  them ends (docs/plans/meta-thread.md). Not saved: a restart ends each open
   *  exchange, so every report goes at once then. */
  batchId?: string
  /** The run the message is bound to. A result from any other run is stale. */
  runId?: string
  state: ExchangeState
  /** What the target's turn waits on a person for, kept after it is answered. */
  request?: ExchangeRequest
  /** What the turn produced, in the order it appeared: answers, plans, works,
   *  changed files, sessions it started. */
  outputs: SessionOutput[]
  /** Notices sent to the sender for this exchange that may still wait in its queue. */
  notices: string[]
  /** While `rate_limited`: when the provider's limit resets, and which limit it is. */
  rateLimitResetsAt?: number
  rateLimitType?: string
  /** The folder the target runs in, once its thread started. Not saved. */
  cwd?: string
  /** What a person answered while the turn waited, one text each. Not saved. */
  answers: string[]
  /** How many stops of the target closed the sender's card for this message. Not saved. */
  stops: number
  /** The message from the same sender whose report covers this one. Not saved. */
  reportedBy?: string
  /** Not saved. */
  toolCallCount?: number
  /** On the sender's host, for a target on another host: what a session below
   *  the target waits on a person for. Not saved. */
  delegatedRequest?: DelegatedRequest
  /** A sender's tool call waiting on this exchange: the first report or notice
   *  goes to it instead of the sender's queue, or nothing when the time runs out. */
  wait?: { resolve: (item: OrchestrationItem | null) => void; timer: ReturnType<typeof setTimeout> }
  outcome?: ExchangeOutcome
  /** A person asked for changes to a plan: the run ends, and the revision continues this exchange. */
  revising: boolean
  dispatchedAt: number
  /** Incoming requests whose work created this message; never session-wide. */
  parentExchangeIds?: string[]
  fingerprint?: string
  disposition?: 'started' | 'steered' | 'queued'
  settledAt?: number
  report?: import('@solus/contracts/session-exchange').SessionReport
  deliveryState?: 'pending' | 'queued' | 'accepted' | 'disposed'
  deliveryQueueId?: string
}

export type ExchangeEvent =
  | { type: 'queued'; runId: string }
  | { type: 'started'; runId: string }
  | { type: 'input_requested'; request: ExchangeRequest }
  | { type: 'input_resolved'; outputs: SessionOutput[] }
  /** The target's provider refused the turn on a limit; it resumes at the reset. */
  | { type: 'rate_limited' }
  | { type: 'revision_requested' }
  | { type: 'children_pending'; runId: string }
  | { type: 'settled'; runId?: string; outcome: ExchangeOutcome }

const CLIENT_REQUESTER_PREFIX = 'client:'

/** The requester key of an outside app (plans/035 §8): it sends messages, and has no session. */
export function clientRequesterKey(grantId: string): string {
  return `${CLIENT_REQUESTER_PREFIX}${grantId}`
}

const REMOTE_SENDER_PREFIX = 'remote:'

/** The key this host gives a sender on another host, from that host's own key for it. */
export function remoteSenderKey(senderThere: string): string {
  return `${REMOTE_SENDER_PREFIX}${senderThere}`
}

export function isRemoteSender(sender: string): boolean {
  return sender.startsWith(REMOTE_SENDER_PREFIX)
}

/** The session of this host that sent an exchange; undefined for an outside
 *  app, which has none, and for a sender on another host. */
export function senderSessionOf(sender: string): string | undefined {
  return sender.startsWith(CLIENT_REQUESTER_PREFIX) || sender.startsWith(REMOTE_SENDER_PREFIX) ? undefined : sender
}

/** Where an exchange stands, as the host of its sender reads it. */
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

/** Applies one event; false when the event does not apply to where the exchange stands. */
export function applyExchangeEvent(exchange: Exchange, event: ExchangeEvent): boolean {
  if (exchange.state === 'settled') return false
  switch (event.type) {
    case 'queued': return queue(exchange, event.runId)
    case 'started': return start(exchange, event.runId)
    case 'input_requested':
      // A turn that asks something has started, even if its provider spoke
      // before the launch finished reporting it.
      exchange.state = 'awaiting_input'
      exchange.request = event.request
      return true
    case 'input_resolved':
      if (exchange.state !== 'awaiting_input') return false
      exchange.state = 'running'
      for (const output of event.outputs) addOutput(exchange.outputs, output)
      return true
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

function queue(exchange: Exchange, runId: string): boolean {
  if (exchange.state !== 'dispatched' && !exchange.revising) return false
  exchange.state = 'queued'
  exchange.runId = runId
  exchange.revising = false
  return true
}

/** A run takes over this exchange: its first run, a queued one that reached
 *  the front, a steer joining the live turn, or a plan revision. */
function start(exchange: Exchange, runId: string): boolean {
  // A run parked on a rate limit starts again under its own id when the limit ends.
  if (exchange.runId === runId && exchange.state !== 'dispatched' && exchange.state !== 'queued' && exchange.state !== 'rate_limited') return false
  // The run already asked for a person before its start was reported: it is
  // still waiting, now bound to its run.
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
  // The run a revision replaced ends without ending the exchange.
  if (exchange.revising) return false
  if (runId && exchange.runId && runId !== exchange.runId) return false
  exchange.state = 'settled'
  exchange.outcome = outcome
  return true
}
