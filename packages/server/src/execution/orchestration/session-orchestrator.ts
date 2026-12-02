import { randomUUID } from 'node:crypto'
import { recoverExchanges } from './recover-exchanges'
import { ExchangeLedger, NO_REPLY, type ExchangeIdentity } from './exchange-ledger'
import type { RunLedger } from '../../data/sessions/run-ledger'
import { CHILD_INTERRUPTED_BY_RESTART, promptedUpdate, settledUpdate, requestId, requestNotice, sessionLinkOf } from './exchange-reports'
export { CHILD_INTERRUPTED_BY_RESTART, turnEnding } from './exchange-reports'
import {
  promptTitle,
  updateLineOf,
  type ExchangeOutcome,
  type ExchangeUpdate,
  type OrchestrationItem,
  type SessionNotice,
} from '@solus/contracts/session-exchange'
import type { DelegatedRequest } from '@solus/contracts/session-execution'
import type { AgentConversationUpdate, AgentId, ExchangeProgress, QuestionRequest, SessionMeta } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { createLogger } from '../../logger'
import { isOpenExchange, isRemoteSender, senderSessionOf, type Exchange } from './exchange'
import { ParentDelivery } from './parent-delivery'
import type { RemoteHost } from './remote-hosts'
import { RemoteSessionHost } from './remote-session-host'
import { SessionExchanges } from './session-exchanges'
import { childColumnsFor } from '../../data/sessions/session-delegations'
import { MAX_WAIT_MS, type SpawnOrder, type SendOrder, type OrchestratedRuntime, type OrchestratorDeps, type SessionHost, type SpawnedSession, type Prompted, type SentMessage } from './session-orders'
export * from './session-orders'

const log = createLogger('orchestration', 'session-orchestrator.ts')

const LOST_ON_HOST = 'The host that runs this session does not hold this message. Use read_session to see what the session did, and send_session to continue it.'

/** What a send tells its sender: what the message became, and why it waits. */
function sentMessage(exchangeId: string, result: Prompted, waited: OrchestrationItem | null | undefined): SentMessage {
  const sent: SentMessage = { exchangeId, disposition: result.disposition }
  if (result.rateLimitHold) sent.rateLimitHold = result.rateLimitHold
  if (result.rateLimitReleased !== undefined) sent.rateLimitReleased = result.rateLimitReleased
  if (waited !== undefined) sent.waited = waited
  return sent
}

/** The sidebar's order for what waits on the person: lower is louder. */
const REQUEST_RANK: Record<DelegatedRequest, number> = { permission: 0, question: 1, plan: 2 }

/** What the exchange's target turn waits on the person for, while it waits.
 *  An independent session nests under its sender's row too, so its request counts. */
function waitingRequestOf(exchange: Exchange): DelegatedRequest | undefined {
  // For a target on another host, that host says what the sessions below it wait on.
  return exchange.state === 'awaiting_input' ? exchange.request?.kind : exchange.delegatedRequest
}

/** What the sender was last told about one exchange. `adopt` tells it the difference. */
interface Shown {
  state: Exchange['state']
  /** The id of the request it waits on, while it waits. */
  asked?: string
  waiting?: DelegatedRequest
  answers: number
  stops: number
  cwd?: string
}

function shownOf(exchange: Exchange): Shown {
  return {
    state: exchange.state,
    asked: exchange.state === 'awaiting_input' && exchange.request ? requestId(exchange.request) : undefined,
    waiting: waitingRequestOf(exchange),
    answers: exchange.answers.length,
    stops: exchange.stops,
    cwd: exchange.cwd,
  }
}

/**
 * The sender role: every message a session or an outside app of this host
 * sends to a session, and what the sender hears back
 * (docs/plans/session-exchanges-on-session-host.md). It opens the exchange,
 * shows it on the sender's card, holds the sender's waiting tool call, and
 * delivers the report. It does not decide where the target's turn stands: the
 * session role of the target's host writes that, and `adopt` reacts to it.
 */
export class SessionOrchestrator {
  private readonly ledger: ExchangeLedger
  private readonly exchanges: Map<string, Exchange>
  /** The session role of this host: the exchanges to its own sessions. */
  readonly received: SessionExchanges
  private readonly shown = new Map<string, Shown>()
  /** Open exchanges this process restored from disk, until their host is read again. */
  private readonly restored = new Set<string>()
  /** Sender session → target sessions it has sent a message to. Authorizes a
   *  person's answer from the sender's conversation. */
  private readonly contacts = new Map<string, Set<string>>()
  private readonly delivery: ParentDelivery
  /** Notices a parent was sent and that may still wait in its queue, by key. */
  private readonly openNotices = new Set<string>()
  /** Exchanges whose sender stopped the target itself: its own action needs no report. */
  private readonly stoppedBySender = new Set<string>()
  /** Host id → that host as the place that runs sessions for senders of this host. */
  private readonly remotes = new Map<string, RemoteSessionHost>()
  constructor(
    private readonly runtime: OrchestratedRuntime,
    private readonly deps: OrchestratorDeps,
    store?: RunLedger,
    schedule?: ConstructorParameters<typeof ParentDelivery>[3],
  ) {
    this.ledger = new ExchangeLedger(store)
    this.exchanges = this.ledger.exchanges
    this.received = new SessionExchanges(this.ledger, runtime, deps, {
      changed: (exchange) => this.adopt(exchange),
      delegatedRequestOf: (sessionId) => this.delegatedRequestOf(sessionId),
    })
    for (const exchange of this.exchanges.values()) {
      // A sender on another host is told by its own host, from the updates this host sends.
      if (!isOpenExchange(exchange) || isRemoteSender(exchange.senderSessionId)) continue
      this.shown.set(exchange.exchangeId, shownOf(exchange))
      if (exchange.targetHostId) this.restored.add(exchange.exchangeId)
    }
    this.delivery = new ParentDelivery(runtime, (exchangeIds, state, queueId) => this.ledger.markDelivery(exchangeIds, state, queueId),
      (senderSessionId) => this.openSessionsOf(senderSessionId), schedule)
  }

  recover(): void {
    recoverExchanges(this.runtime, this.ledger, this.delivery,
      (exchange, outcome, reply) => this.received.settle(exchange, outcome, reply),
      (exchange, item, hasReport) => this.deliverReport(exchange, item, hasReport))
    // A restored message that waits in a queue stands as queued now: the sender is told what follows from there.
    for (const exchange of this.exchanges.values()) {
      if (this.shown.has(exchange.exchangeId)) this.shown.set(exchange.exchangeId, shownOf(exchange))
    }
  }

  /** Acceptance is separate from the result. Queued reports are accepted when
   * their runtime turn starts, not when they merely enter its queue. */
  reportsAccepted(exchangeIds: readonly string[]): void {
    this.ledger.markDelivery(exchangeIds, 'accepted')
  }

  reportsDisposed(exchangeIds: readonly string[]): void {
    this.ledger.markDelivery(exchangeIds, 'disposed')
  }

  readExchange(senderSessionId: string, exchangeId: string): Exchange | undefined {
    return this.ledger.read(senderSessionId, exchangeId)
  }

  private async repeatedSpawn(exchange: Exchange, waitMs: number): Promise<SpawnedSession> {
    const waited = exchange.report ? { type: 'report' as const, report: exchange.report }
      : waitMs > 0 ? await this.waitOn(exchange, waitMs) : undefined
    return { exchangeId: exchange.exchangeId, sessionId: exchange.targetSessionId,
      starting: exchange.state === 'dispatched', waited }
  }

  private async repeatedSend(exchange: Exchange, waitMs: number): Promise<SentMessage> {
    return { exchangeId: exchange.exchangeId, disposition: exchange.disposition ?? 'queued',
      waited: exchange.report ? { type: 'report', report: exchange.report }
        : waitMs > 0 ? await this.waitOn(exchange, waitMs) : undefined }
  }

  // ─── Commands ───

  /** Starts a new session running `order.prompt`. With a sender, the message is
   *  an exchange and the child is recorded as the sender's delegate. A sender
   *  session hears the notices and the result of each child that is not
   *  independent; the host decides this, not the caller. An outside app's
   *  requester key is a sender with no session: the new session is nobody's
   *  delegate, and the app reads the result itself. With `remoteHost`, the session
   *  runs on that host instead of this one. `batchId` names the call that
   *  starts it together with other sessions: their reports reach the sender
   *  together, when the last of them ends. */
  async spawn(
    sender: string | undefined,
    order: SpawnOrder,
    waitMs = 0,
    requestId?: string,
    remoteHost?: RemoteHost,
    batchId?: string,
  ): Promise<SpawnedSession> {
    const identity = this.ledger.identify(sender, requestId, JSON.stringify({ kind: 'create', order, hostId: remoteHost?.hostId }))
    if (identity.existing) return this.repeatedSpawn(identity.existing, waitMs)
    const senderSessionId = sender ? senderSessionOf(sender) : undefined
    const { exchangeId } = identity
    const dispatchedAt = Date.now()
    // The new session's id is chosen now, so the sender's card names it from the start.
    const targetSessionId = order.sessionId ?? randomUUID()
    const exchange = this.openSpawn(sender, targetSessionId, order, identity, dispatchedAt, remoteHost, batchId)
    const waited = exchange && waitMs > 0 ? this.waitOn(exchange, waitMs) : undefined
    const host = this.hostOn(remoteHost)

    const starting = (async (): Promise<SpawnedSession> => {
      try {
        // This host has the sender's row, so it says where the new session sits, on any host.
        const place = senderSessionId ? childColumnsFor(senderSessionId) : undefined
        await host.start(exchange, order, { exchangeId, sessionId: targetSessionId, senderSessionId, dispatchedAt, place })
      } catch (error) {
        if (exchange) this.close(exchange, 'failed', `Session startup failed: ${error instanceof Error ? error.message : String(error)}`)
        throw error
      }
      if (exchange && isOpenExchange(exchange)) this.ledger.update(exchange, (draft) => { draft.disposition = 'started' })
      // A session that a session of this host started is something its open turns produced.
      if (senderSessionId) this.received.startedSession(senderSessionId, order.title || order.prompt, targetSessionId)
      return { exchangeId, sessionId: targetSessionId }
    })()
    if (!exchange) return starting
    // Startup failures settle the durable exchange before this catch. The
    // host tracks setup while the caller can leave its turn immediately.
    void this.runtime.trackWork(starting.catch(() => {}))
    const result = waited ? await waited : undefined
    return { exchangeId, sessionId: exchange.targetSessionId,
      starting: exchange.state === 'dispatched', waited: result }
  }

  private openSpawn(
    sender: string | undefined, targetSessionId: string,
    order: SpawnOrder,
    identity: ExchangeIdentity, dispatchedAt: number, targetHost?: RemoteHost, batchId?: string,
  ): Exchange | null {
    const { exchangeId, fingerprint } = identity
    // A sender session hears from each child but an independent one.
    const notify = !!sender && !!senderSessionOf(sender) && !order.independent
    const exchange = sender
      ? this.open({
          exchangeId,
          kind: order.independent ? 'independent' : 'create',
          senderSessionId: sender,
          targetSessionId,
          targetHostId: targetHost?.hostId,
          provider: order.provider,
          notify,
          ...(batchId && notify && { batchId }),
          dispatchedAt, fingerprint,
          parentExchangeIds: this.parentExchangeIdsOf(sender, notify),
        })
      : null
    if (exchange) {
      const dispatched: AgentConversationUpdate = {
        phase: 'dispatched',
        sessionId: exchange.targetSessionId,
        messageId: exchangeId,
        origin: 'created',
        prompt: order.prompt,
        provider: order.provider,
        title: order.title || promptTitle(order.prompt),
        cwd: order.cwd,
        model: order.modelId,
        reasoningEffort: order.reasoningEffort,
        dispatchedAt,
      }
      // A client opens the session on the host it runs on.
      if (targetHost) dispatched.serverId = targetHost.installationId
      this.publish(exchange, dispatched)
    }
    return exchange
  }

  /** Sends one message to an existing session. The sender's card shows it before
   *  the target can answer, and the result comes back under the same id. With
   *  `remoteHost`, the session runs on that host: one the sender started there. */
  async send(
    senderSessionId: string,
    targetSessionId: string,
    message: SendOrder,
    remoteHost?: RemoteHost,
  ): Promise<SentMessage> {
    if (targetSessionId === senderSessionId) throw new Error('Cannot message your own session.')
    const meta = remoteHost ? null : await this.localSessionMeta(targetSessionId)
    // Refused before the card shows it: there is nothing to send it to.
    if (!remoteHost && !meta) throw new Error(`Session ${targetSessionId} not found.`)
    const provider = meta?.provider ?? this.remoteProviderOf(senderSessionId, targetSessionId, remoteHost!)
    const { waitMs: _waitMs, requestId: retryId, ...request } = message
    const identity = this.ledger.identify(senderSessionId, retryId, JSON.stringify({ kind: 'prompt', targetSessionId, hostId: remoteHost?.hostId, request }))
    if (identity.existing) return this.repeatedSend(identity.existing, message.waitMs ?? 0)
    const { exchangeId, fingerprint } = identity
    // A message up the tree is not part of the request it answers: that request
    // would wait for a reply from the session that waits for it.
    const requestIds = this.parentExchangeIdsOf(senderSessionId, message.notify)
    const parentExchangeIds = this.ledger.isAncestor(requestIds, targetSessionId) ? [] : requestIds
    // Stopped before this message opens: the stop settles the sender's earlier
    // messages to the target, never this one, which runs when the turn exits.
    if (message.restart) void this.stop(senderSessionId, targetSessionId)
    const dispatchedAt = Date.now()
    const exchange = this.open({
      exchangeId,
      kind: 'prompt',
      senderSessionId,
      targetSessionId,
      targetHostId: remoteHost?.hostId,
      provider,
      notify: message.notify,
      dispatchedAt, fingerprint, parentExchangeIds,
    })
    const waited = message.waitMs && message.waitMs > 0 ? this.waitOn(exchange, message.waitMs) : undefined
    this.publish(exchange, promptedUpdate(exchange, meta, message, remoteHost?.installationId))
    try {
      const result = await this.hostOn(remoteHost).prompt(exchange, message)
      this.ledger.update(exchange, (draft) => { draft.disposition = result.disposition })
      return sentMessage(exchangeId, result, await waited)
    } catch (error) {
      // Never accepted, so no turn will ever settle it.
      this.close(exchange, 'failed', '')
      throw error
    }
  }

  /** A session on this host: from the index, else from its record (a fork that no turn has run in). */
  private async localSessionMeta(sessionId: string): Promise<SessionMeta | null> {
    return this.runtime.sessionMeta(sessionId) ?? await this.runtime.recordedSessionMeta?.(sessionId) ?? null
  }

  /** The provider of a session the sender started on `host`; only such a session is reachable there. */
  private remoteProviderOf(senderSessionId: string, targetSessionId: string, host: RemoteHost): AgentId {
    const started = [...this.exchanges.values()].find((exchange) =>
      exchange.senderSessionId === senderSessionId && exchange.targetSessionId === targetSessionId && exchange.targetHostId === host.hostId)
    if (!started) throw new Error(`Session ${targetSessionId} was not started on ${host.label} by this session.`)
    return started.provider
  }

  /** Releases the rate-limit hold of a session for the sender, as the person's
   *  Send now does: its held prompts run now. False when no limit holds it. */
  releaseRateLimit(senderSessionId: string, targetSessionId: string): boolean | Promise<boolean> {
    if (targetSessionId === senderSessionId) return false
    return this.hostOf(this.targetHostOf(senderSessionId, targetSessionId)).releaseRateLimit(targetSessionId, senderSessionOf(senderSessionId))
  }

  /** The questions a session on another host waits on a person for, as the
   *  sender that sent it work knows them, and that host: it holds the requests and takes the answers. */
  remoteQuestionsOf(senderSessionId: string, targetSessionId: string): { host: RemoteHost; questions: QuestionRequest[] } | undefined {
    const host = this.remoteHostFor(senderSessionId, targetSessionId)
    if (!host) return undefined
    const questions = new Map<string, QuestionRequest>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId !== senderSessionId || exchange.targetSessionId !== targetSessionId) continue
      if (exchange.state === 'awaiting_input' && exchange.request?.kind === 'question') questions.set(exchange.request.question.questionId, exchange.request.question)
    }
    return { host, questions: [...questions.values()] }
  }

  /** The other host that runs the session the sender sent work to, while this host is connected to it. */
  remoteHostFor(senderSessionId: string, targetSessionId: string): RemoteHost | undefined {
    const hostId = this.targetHostOf(senderSessionId, targetSessionId)
    return hostId ? this.remotes.get(hostId)?.host : undefined
  }

  /** Stops the target for the sender. The sender's own messages to it settle
   *  without a report — it asked for the stop — and its card closes. */
  async stop(senderSessionId: string | undefined, targetSessionId: string): Promise<boolean> {
    const marked: string[] = []
    if (senderSessionId) {
      for (const exchange of this.exchanges.values()) {
        if (exchange.senderSessionId === senderSessionId && exchange.targetSessionId === targetSessionId) marked.push(exchange.exchangeId)
      }
    }
    for (const exchangeId of marked) this.stoppedBySender.add(exchangeId)
    const hostId = marked.map((exchangeId) => this.exchanges.get(exchangeId)?.targetHostId).find((id) => id !== undefined)
    const host = hostId ? this.remotes.get(hostId) : this.received
    if (!host) log.warn('remote_stop_unreachable', { sessionId: targetSessionId, hostId })
    // This host stops the session in this call; another host answers later, and its stopped turn settles as interrupted.
    const stopped = !!host && await host.stop(targetSessionId, senderSessionId ? senderSessionOf(senderSessionId) : undefined)
    // Nothing stopped: a later result is not the sender's own doing.
    if (!stopped) for (const exchangeId of marked) this.stoppedBySender.delete(exchangeId)
    return stopped
  }

  /** The sessions `parentSessionId` started that still do work for it: a
   *  session it created, with a message from it still open. A child that
   *  finished its parent's work is not one, even if it runs again for a person. */
  childrenAtWork(parentSessionId: string): string[] {
    const created = new Set<string>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.kind === 'create' && exchange.senderSessionId === parentSessionId) created.add(exchange.targetSessionId)
    }
    const children = new Set<string>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === parentSessionId && created.has(exchange.targetSessionId) && isOpenExchange(exchange)) {
        children.add(exchange.targetSessionId)
      }
    }
    return [...children]
  }

  /** A person stopped the parent: each child stops for it, and the children
   *  each one started stop in turn. A child's own children are read before
   *  its stop settles the messages that name them. */
  stopChildren(parentSessionId: string, childSessionIds: readonly string[], seen = new Set([parentSessionId])): void {
    for (const childSessionId of childSessionIds) {
      if (seen.has(childSessionId)) continue
      seen.add(childSessionId)
      const grandchildren = this.childrenAtWork(childSessionId)
      log.info('session_child_stopped_with_parent', { sessionId: childSessionId, parentSessionId })
      void this.stop(parentSessionId, childSessionId)
      this.stopChildren(childSessionId, grandchildren, seen)
    }
  }

  /** The host the sender's session `targetSessionId` runs on, when it is not this host. */
  remoteHostOf(senderSessionId: string, targetSessionId: string): string | undefined {
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId !== senderSessionId || exchange.targetSessionId !== targetSessionId || !exchange.targetHostId) continue
      return this.remotes.get(exchange.targetHostId)?.host.label ?? exchange.targetHostId
    }
    return undefined
  }

  /** A person's decision on a plan a target session wrote, from the conversation
   *  that sent it work. A plan still holding the target's turn open is answered
   *  in place; one whose turn ended is carried on by a new message. */
  async decidePlan(
    senderSessionId: string,
    targetSessionId: string,
    decision: 'approve' | 'request_changes',
    /** Who decided; the note filed on the plan and the `plan_decided` activity are theirs. */
    actor: Actor,
    comment?: string,
  ): Promise<boolean> {
    if (!senderSessionOf(senderSessionId) || !this.contacts.get(senderSessionId)?.has(targetSessionId)) return false
    const hostId = this.targetHostOf(senderSessionId, targetSessionId)
    const { decided, followUp } = await this.hostOf(hostId).decidePlan(targetSessionId, decision, actor, comment)
    if (followUp) await this.send(senderSessionId, targetSessionId, { ...followUp, delivery: 'queue', notify: true }, hostId ? this.remotes.get(hostId)?.host : undefined)
    return decided
  }

  /** Whether the conversation `callerSessionId` may answer what `askingSessionId`
   *  is waiting on: its own session's request, or one a session it sent work to
   *  is waiting on. The control plane then checks the request is that session's. */
  mayAnswer(callerSessionId: string, askingSessionId: string): boolean {
    // An outside app's requester key is never a conversation.
    if (!senderSessionOf(callerSessionId)) return false
    if (callerSessionId === askingSessionId) return true
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === callerSessionId && exchange.targetSessionId === askingSessionId && exchange.state === 'awaiting_input') return true
    }
    return false
  }

  /** Where one exchange stands, for a card rebuilt from the transcript. An
   *  exchange this process does not carry was lost to a restart or expired. */
  progressOf(exchangeId: string): ExchangeProgress | undefined {
    const exchange = this.exchanges.get(exchangeId)
    if (!exchange) return undefined
    const state = !isOpenExchange(exchange) ? exchange.deliveryState === 'pending' || exchange.deliveryState === 'queued' ? 'reply_queued' : 'settled' : exchange.state === 'waiting_for_children' ? 'waiting_for_children' : exchange.state === 'awaiting_input' || exchange.state === 'rate_limited'
      ? exchange.state
      : exchange.state === 'running' ? 'running' : 'queued'
    const progress: ExchangeProgress = { state }
    if (state === 'settled') progress.outcome = exchange.outcome
    if (exchange.request && exchange.state === 'awaiting_input') progress.request = exchange.request
    if (exchange.state === 'rate_limited' && exchange.rateLimitResetsAt) progress.resetsAt = exchange.rateLimitResetsAt
    // No row of the sender's transcript carries the line: the report still waits, or none is sent.
    const updateLine = exchange.report?.updateShown && (state === 'reply_queued' || exchange.kind === 'independent') ? updateLineOf(exchange.report.reply) : null
    if (updateLine) progress.updateLine = updateLine
    return progress
  }

  /** The model the provider reported running for the latest settled message to `targetSessionId`. */
  executedModelOf(targetSessionId: string): string | undefined {
    let latest: Exchange | undefined
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId !== targetSessionId || !exchange.report?.executedModel) continue
      if (!latest || (exchange.settledAt ?? 0) > (latest.settledAt ?? 0)) latest = exchange
    }
    return latest?.report?.executedModel
  }

  /** Children whose turn the previous process never settled. A parent that
   *  delegated to one gets a report instead of waiting for a reply nothing will
   *  send; boot marks each record interrupted, so a child is reported once. */
  reportChildrenInterruptedByRestart(childSessionIds: readonly string[]): void {
    for (const childSessionId of childSessionIds) {
      const meta = this.runtime.sessionMeta(childSessionId)
      const delegation = meta?.delegation
      if (!meta || !delegation || this.exchanges.has(delegation.messageId)) continue
      log.info('session_child_interrupted_by_restart', { sessionId: childSessionId, parentSessionId: delegation.parentSessionId })
      this.delivery.deliver(delegation.parentSessionId, {
        exchangeId: delegation.messageId,
        targetSessionId: childSessionId,
        item: { type: 'report', report: {
          messageId: delegation.messageId,
          sessionId: childSessionId,
          link: sessionLinkOf(meta),
          provider: meta.provider,
          status: 'interrupted',
          outputs: [],
          reply: CHILD_INTERRUPTED_BY_RESTART,
        } },
      })
    }
  }

  /** A sender still waits on a session that reports to it: a child at work or
   *  a message not yet answered. After its turn ends, this holds it in
   *  'background' (docs/background-work.md). An independent child reports to
   *  nobody, so it does not hold it: Stop could not end that wait. */
  isWaitingForAgents(senderSessionId: string): boolean {
    return this.openSessionsOf(senderSessionId) > 0
  }

  /** How many sessions that report to the sender still work. */
  private openSessionsOf(senderSessionId: string): number {
    const open = new Set<string>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === senderSessionId && exchange.notify && isOpenExchange(exchange)) open.add(exchange.targetSessionId)
    }
    return open.size
  }

  /** What a session that `sessionId` started, at any depth, waits on the
   *  person for: the request its card in this conversation shows. A permission
   *  outranks a question, and a question a plan, as the sidebar ranks them.
   *  An independent session nests under its sender's row, so it counts too. */
  delegatedRequestOf(sessionId: string, seen = new Set([sessionId])): DelegatedRequest | undefined {
    let found: DelegatedRequest | undefined
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId !== sessionId || !isOpenExchange(exchange)) continue
      const target = exchange.targetSessionId
      let request = waitingRequestOf(exchange)
      if (!request && target && !seen.has(target)) {
        seen.add(target)
        request = this.delegatedRequestOf(target, seen)
      }
      if (request && (!found || REQUEST_RANK[request] < REQUEST_RANK[found])) found = request
      if (found === 'permission') return found
    }
    return found
  }

  /** The sender's turn ended: a tool call it left waiting has no reader now.
   *  Its waits end, so a later report goes to the sender's queue and wakes it. */
  senderTurnEnded(senderSessionId: string): void {
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === senderSessionId && exchange.wait) this.endWait(exchange, null)
    }
  }

  /** A stopped sender stops waiting: its open messages settle, and nothing is
   *  delivered to it for them. */
  cancelSentBy(senderSessionId: string): boolean {
    let cancelled = false
    for (const exchange of this.exchanges.values()) {
      if (exchange.kind === 'independent' || exchange.senderSessionId !== senderSessionId || !isOpenExchange(exchange)) continue
      this.close(exchange, 'interrupted', '', true)
      cancelled = true
    }
    this.delivery.discardHeld(senderSessionId)
    return cancelled
  }

  // ─── The host that runs the session ───

  /** The place that runs the session: this host, or `remoteHost`. A host named
   *  for the first time is read for the exchanges this host still has open there. */
  private hostOn(remoteHost: RemoteHost | undefined): SessionHost {
    if (!remoteHost) return this.received
    const known = this.remotes.get(remoteHost.hostId)
    if (known?.host === remoteHost) return known
    known?.close()
    const { hostId } = remoteHost
    const remote = new RemoteSessionHost(remoteHost, this.runtime, {
      open: () => [...this.exchanges.values()].filter((exchange) => exchange.targetHostId === hostId && isOpenExchange(exchange)),
      updated: (update) => this.mirror(hostId, update),
      lost: (exchange) => this.close(exchange, 'interrupted', LOST_ON_HOST),
    })
    this.remotes.set(hostId, remote)
    void remote.resync()
    return remote
  }

  /** The place that runs the sessions of an exchange this host already has. */
  private hostOf(targetHostId: string | undefined): SessionHost {
    if (!targetHostId) return this.received
    const remote = this.remotes.get(targetHostId)
    if (!remote) throw new Error(`The host ${targetHostId} that runs this session is not connected. Try again when it is reachable.`)
    return remote
  }

  /** The other host that runs the session the sender sent work to, if it is not this host. */
  private targetHostOf(senderSessionId: string, targetSessionId: string): string | undefined {
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === senderSessionId && exchange.targetSessionId === targetSessionId && exchange.targetHostId) return exchange.targetHostId
    }
    return undefined
  }

  /** Connects again to each host that runs a session for an exchange this host
   *  restored, so that each of them says where its exchanges stand now. */
  async resumeRemote(connect: (senderSessionId: string | undefined, hostId: string) => Promise<RemoteHost | null>): Promise<void> {
    const senders = new Map<string, string | undefined>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetHostId && isOpenExchange(exchange) && !senders.has(exchange.targetHostId)) senders.set(exchange.targetHostId, senderSessionOf(exchange.senderSessionId))
    }
    for (const [hostId, senderSessionId] of senders) {
      if (this.remotes.has(hostId)) continue
      const host = await connect(senderSessionId, hostId).catch(() => null)
      if (host) this.hostOn(host)
      else log.warn('remote_exchange_host_unreachable', { hostId })
    }
  }

  /** Another host says where an exchange stands: this host's copy takes it, and the sender is told. */
  private mirror(hostId: string, update: ExchangeUpdate): void {
    const exchange = this.exchanges.get(update.exchangeId)
    if (!exchange || exchange.targetHostId !== hostId || !isOpenExchange(exchange)) return
    exchange.cwd = update.cwd
    exchange.stops = update.stops
    exchange.delegatedRequest = update.delegatedRequest
    // A copy this host restored knows of no answers: those it missed were shown before the restart.
    const shown = this.shown.get(exchange.exchangeId)
    if (shown && this.restored.delete(exchange.exchangeId)) shown.answers = update.answers.length
    exchange.answers = update.answers
    const { report } = update
    if (update.state === 'settled' && report) {
      this.ledger.settle(exchange, {
        outcome: report.status, reply: report.reply === NO_REPLY ? '' : report.reply,
        link: report.link, taskId: report.issueId, model: report.model, executedModel: report.executedModel,
        durationMs: report.durationMs, toolCallCount: update.toolCallCount, outputs: update.outputs,
        settledAt: update.settledAt, alsoMessageIds: report.alsoMessageIds, reportedBy: update.reportedBy,
      })
    } else {
      this.ledger.update(exchange, (draft) => {
        draft.state = update.state
        draft.request = update.request
        draft.outputs = update.outputs
        draft.rateLimitResetsAt = update.rateLimit?.resetsAt
        draft.rateLimitType = update.rateLimit?.limitType
      })
    }
    this.adopt(exchange)
  }

  // ─── Internals ───

  /** The open requests of a sender session whose work a message is part of,
   *  when the sender asked to hear back. An outside app has no session, so none. */
  private parentExchangeIdsOf(sender: string, notify: boolean): string[] {
    const senderSessionId = senderSessionOf(sender)
    return notify && senderSessionId ? this.runtime.activeExchangeIdsFor(senderSessionId).slice() : []
  }

  private open(fields: Omit<Exchange, 'state' | 'outputs' | 'notices' | 'revising' | 'answers' | 'stops'>): Exchange {
    const exchange: Exchange = { ...fields, state: 'dispatched', outputs: [], notices: [], revising: false, answers: [], stops: 0 }
    this.ledger.open(exchange)
    this.shown.set(exchange.exchangeId, shownOf(exchange))
    this.remember(exchange.senderSessionId, exchange.targetSessionId)
    return exchange
  }

  private remember(senderSessionId: string, targetSessionId: string): void {
    let targets = this.contacts.get(senderSessionId)
    if (!targets) this.contacts.set(senderSessionId, targets = new Set())
    targets.add(targetSessionId)
  }

  /** A request of a session that `sessionId` started began or stopped waiting:
   *  `sessionId` and every session above it learn of it. */
  private delegatedRequestChanged(sessionId: string, seen = new Set<string>()): void {
    // An outside app has no session row to show the request on.
    if (seen.has(sessionId) || !senderSessionOf(sessionId)) return
    seen.add(sessionId)
    this.runtime.delegatedRequestChanged(sessionId)
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId !== sessionId || !isOpenExchange(exchange)) continue
      this.delegatedRequestChanged(exchange.senderSessionId, seen)
      this.received.delegatedRequestChanged(exchange)
    }
  }

  /** Shows a change on the sender's card. An outside app has no conversation, so no card. */
  private publish(exchange: Pick<Exchange, 'senderSessionId'>, update: AgentConversationUpdate): void {
    const senderSessionId = senderSessionOf(exchange.senderSessionId)
    if (senderSessionId) this.runtime.emit(senderSessionId, { type: 'agent_conversation_update', update })
  }

  /**
   * Tells the sender what changed on one of its exchanges since it was last
   * told: its card, the notices to its model, its waiting tool call, and, when
   * the exchange settled, its report. This is the one place where a change of
   * an exchange reaches its sender, for a session on this host and for one on
   * another host alike. It reads the record, never the event that changed it,
   * so a change that it was not told about one at a time is not lost.
   */
  adopt(exchange: Exchange): void {
    const shown = this.shown.get(exchange.exchangeId)
    if (!shown) return
    const target = { sessionId: exchange.targetSessionId, messageId: exchange.exchangeId }
    const from = shown.state
    const wasAsked = shown.asked
    const waited = shown.waiting
    const next = shownOf(exchange)
    const moved = next.state !== from || next.asked !== wasAsked
    shown.state = next.state
    shown.asked = next.asked
    shown.waiting = next.waiting
    if (next.state !== 'settled' && next.waiting !== waited) this.delegatedRequestChanged(exchange.senderSessionId)
    if (exchange.cwd && exchange.cwd !== shown.cwd) {
      shown.cwd = exchange.cwd
      this.publish(exchange, { phase: 'attached', ...target, cwd: exchange.cwd })
    }
    for (; shown.answers < exchange.answers.length; shown.answers += 1) {
      this.publish(exchange, { phase: 'answered', ...target, answerText: exchange.answers[shown.answers]! })
      if (wasAsked) this.withdrawNotice(exchange, `ask:${wasAsked}`)
    }
    if (exchange.stops > shown.stops) {
      shown.stops = exchange.stops
      this.publish(exchange, { phase: 'stopped', sessionId: exchange.targetSessionId })
    }
    if (moved) this.showState(exchange, from, waited)
  }

  /** The exchange stands somewhere else than the sender was last told. */
  private showState(exchange: Exchange, from: Exchange['state'], waited: DelegatedRequest | undefined): void {
    const target = { sessionId: exchange.targetSessionId, messageId: exchange.exchangeId }
    switch (exchange.state) {
      case 'dispatched':
        return
      case 'queued':
      case 'waiting_for_children':
        this.publish(exchange, { phase: 'accepted', ...target, state: exchange.state })
        return
      case 'running':
        // An answer already said that the turn continues.
        if (from !== 'awaiting_input') this.publish(exchange, { phase: 'accepted', ...target, state: 'running' })
        return
      case 'awaiting_input': {
        // A person answers; the sender's model does not. A sender that asked to
        // hear back is told at once with a short notice.
        const request = exchange.request!
        this.publish(exchange, { phase: 'awaiting_input', ...target, request, ...(exchange.wait && { endedWait: true }) })
        this.notify(exchange, requestNotice(exchange, request), `ask:${requestId(request)}`)
        return
      }
      case 'rate_limited': {
        // The sender's model is not woken: the turn resumes on its own, and the
        // sender reads the limit in its next turn (`standingOf`). A sender that
        // waits in its tool call hears it there, so it does not wait out the limit.
        const update: AgentConversationUpdate = { phase: 'rate_limited', ...target }
        // The notice below ends a waiting call; the client marks where the sender read it.
        if (exchange.wait) update.endedWait = true
        const notice: SessionNotice = { messageId: exchange.exchangeId, sessionId: exchange.targetSessionId, provider: exchange.provider, kind: 'rate_limited' }
        if (exchange.rateLimitResetsAt) update.resetsAt = notice.resetsAt = exchange.rateLimitResetsAt
        if (exchange.rateLimitType) update.limitType = notice.limitType = exchange.rateLimitType
        this.publish(exchange, update)
        this.endWait(exchange, { type: 'notice', notice })
        return
      }
      case 'settled':
        this.shown.delete(exchange.exchangeId)
        this.reportResult(exchange, waited)
    }
  }

  /** Ends an exchange from the sender's side: its session never took the
   *  message, or the sender stopped waiting for it. */
  private close(exchange: Exchange, outcome: ExchangeOutcome, reply: string, silenced = false): void {
    const closed = this.ledger.settle(exchange, { outcome, reply, silenced, link: sessionLinkOf(this.runtime.sessionMeta(exchange.targetSessionId)) })
    if (closed) this.adopt(exchange)
  }

  /** The exchange has its result: the sender's card shows it, and its report
   *  goes to the sender's waiting tool call or to its queue. */
  private reportResult(exchange: Exchange, waited: DelegatedRequest | undefined): void {
    const report = exchange.report!
    const outcome = exchange.outcome!
    const stoppedBySender = this.stoppedBySender.delete(exchange.exchangeId)
    this.ledger.update(exchange, (draft) => {
      draft.deliveryState = draft.notify && !stoppedBySender && !draft.reportedBy ? 'pending' : 'disposed'
      // The person hears from the session itself when its report wakes nobody now:
      // it waits for its batch, or the session is independent and sends none.
      const waits = draft.deliveryState === 'pending' && !exchange.wait && this.waitsForBatch(exchange, outcome)
      if ((waits || draft.kind === 'independent') && updateLineOf(report.reply)) draft.report = { ...report, updateShown: true }
    })
    // A settle ends the wait of the target, and of every session below it.
    if (waited ?? this.delegatedRequestOf(exchange.targetSessionId)) this.delegatedRequestChanged(exchange.senderSessionId)
    if (exchange.targetHostId) this.remotes.get(exchange.targetHostId)?.settled(exchange.exchangeId)
    const update = settledUpdate(exchange, outcome, report.reply === NO_REPLY ? '' : report.reply, { durationMs: report.durationMs, toolCallCount: exchange.toolCallCount }, report.issueId)
    if (exchange.settledAt) update.settledAt = exchange.settledAt
    const updateLine = exchange.report?.updateShown ? updateLineOf(exchange.report.reply) : null
    if (updateLine) update.updateLine = updateLine
    // The report below ends a waiting call; the client marks where the sender read it.
    if (exchange.wait) update.endedWait = true
    // Whatever the turn was still waiting on ended with it; the report says how.
    while (exchange.notices.length) this.withdrawNotice(exchange, exchange.notices[0]!)
    this.publish(exchange, update)
    const item: OrchestrationItem = { type: 'report', report: exchange.report! }
    // A sender waiting in its tool call gets the report there, and only there.
    if (this.endWait(exchange, item)) { this.ledger.markDelivery([exchange.exchangeId], 'accepted'); return }
    if (exchange.reportedBy) return
    this.deliverReport(exchange, item, exchange.notify && !stoppedBySender)
  }

  /** Sends a settled report as soon as it is ready. The report of a session
   *  that ended well waits while a session of its batch still works: it goes
   *  with the last report of the batch, or with whatever wakes the sender
   *  before that (docs/plans/meta-thread.md). */
  private deliverReport(exchange: Exchange, item: OrchestrationItem, hasReport: boolean): void {
    const senderSessionId = senderSessionOf(exchange.senderSessionId)
    // An outside app has no session to wake: it reads the report with read_session_exchange.
    if (!senderSessionId) {
      if (hasReport) this.ledger.markDelivery([exchange.exchangeId], 'disposed')
      return
    }
    const awaitingOthers = this.isWaitingForAgents(senderSessionId)
    if (hasReport) {
      const entry = {
        exchangeId: exchange.exchangeId,
        targetSessionId: exchange.targetSessionId,
        continuationExchangeIds: exchange.parentExchangeIds,
        item,
      }
      if (exchange.outcome && this.waitsForBatch(exchange, exchange.outcome)) this.delivery.hold(senderSessionId, entry)
      else this.delivery.deliver(senderSessionId, entry)
    } else if (exchange.notify && exchange.batchId && !this.batchStillWorks(exchange)) {
      // The sender stopped the last session of the batch itself: no report comes to carry the ones that waited.
      this.delivery.release(senderSessionId)
    }
    // Asked after the delivery, so a report that wakes the sender has started its turn.
    if (!awaitingOthers) this.delivery.afterDelivered(senderSessionId, () => this.runtime.repliesEnded(senderSessionId))
  }

  /** The report of a session that ended well waits while its batch still works. */
  private waitsForBatch(exchange: Exchange, outcome: ExchangeOutcome): boolean {
    return outcome === 'completed' && this.batchStillWorks(exchange)
  }

  /** Another session that the same `start_sessions` call started still works for the sender. */
  private batchStillWorks(settled: Exchange): boolean {
    if (!settled.batchId) return false
    for (const exchange of this.exchanges.values()) {
      if (exchange !== settled && exchange.batchId === settled.batchId && exchange.notify && isOpenExchange(exchange)) return true
    }
    return false
  }

  /**
   * Where the sessions that report to `senderSessionId` stand, for a turn of
   * the sender that no report started: the person's own message, mostly. The
   * person sees each session's card and update line, so the sender's model must
   * know the same facts, or it contradicts the thread. Null when no session
   * works for the sender and no report waits (docs/plans/meta-thread.md).
   */
  standingOf(senderSessionId: string): string | null {
    const lines: string[] = []
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId !== senderSessionId || !exchange.notify) continue
      const waiting = exchange.deliveryState === 'pending' || exchange.deliveryState === 'queued'
      if (!isOpenExchange(exchange) && !waiting) continue
      const name = sessionLinkOf(this.runtime.sessionMeta(exchange.targetSessionId)) ?? `session ${exchange.targetSessionId}`
      const said = exchange.report ? updateLineOf(exchange.report.reply) : null
      const state = !isOpenExchange(exchange) ? `done${said ? `: ${said}` : ''} (its full report comes to you later)`
        : exchange.state === 'awaiting_input' ? 'waits for the user on its card'
          : exchange.state === 'rate_limited' ? `paused by a rate limit${exchange.rateLimitResetsAt ? ` until ${new Date(exchange.rateLimitResetsAt).toISOString()}` : ''}; it resumes on its own`
            : 'still works'
      lines.push(`- ${name}: ${state}`)
    }
    return lines.length ? `Sessions you started, as the user sees them now:\n${lines.join('\n')}` : null
  }

  /** Holds the sender's tool call until the exchange reports, a notice ends the
   *  wait, or `ms` passes. The child is never stopped by the wait ending. */
  private waitOn(exchange: Exchange, ms: number): Promise<OrchestrationItem | null> {
    if (exchange.wait) throw new Error('This request already has a waiting tool call. Read its exchange instead.')
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.endWait(exchange, null), Math.min(ms, MAX_WAIT_MS))
      exchange.wait = { resolve, timer }
    })
  }

  /** Ends a waiting tool call with `item`; false when nobody waits. */
  private endWait(exchange: Exchange, item: OrchestrationItem | null): boolean {
    const wait = exchange.wait
    if (!wait) return false
    exchange.wait = undefined
    clearTimeout(wait.timer)
    wait.resolve(item)
    log.info('exchange_wait_ended', { exchangeId: exchange.exchangeId, outcome: item ? item.type : 'timed_out' })
    return true
  }

  /**
   * Tells the sender's model about a child that needs a person or is blocked.
   * One notice per sender and request, however many of the sender's messages
   * the turn answers. Only send notices when the sender asked to hear back.
   */
  private notify(exchange: Exchange, unnamed: SessionNotice, key: string): void {
    const link = sessionLinkOf(this.runtime.sessionMeta(exchange.targetSessionId))
    const notice = link ? { ...unnamed, link } : unnamed
    // A sender waiting in its tool call hears it there: the wait ends at once.
    if (this.endWait(exchange, { type: 'notice', notice })) return
    if (!exchange.notify || !senderSessionOf(exchange.senderSessionId)) return
    exchange.notices.push(key)
    const openKey = `${exchange.senderSessionId}:${exchange.targetSessionId}:${key}`
    if (this.openNotices.has(openKey)) return
    this.openNotices.add(openKey)
    const item: Promise<OrchestrationItem> = this.runtime.taskIdFor(exchange.targetSessionId)
      .catch(() => undefined)
      .then((taskId) => ({ type: 'notice', notice: taskId ? { ...notice, issueId: taskId } : notice }))
    this.delivery.deliver(exchange.senderSessionId, item.then((resolved) => ({
      item: resolved,
      exchangeId: exchange.exchangeId,
      targetSessionId: exchange.targetSessionId,
      noticeKey: openKey,
    })))
  }

  /** The notice's cause is over: take it back if the sender has not read it. */
  private withdrawNotice(exchange: Exchange, key: string): void {
    const at = exchange.notices.indexOf(key)
    if (at === -1) return
    exchange.notices.splice(at, 1)
    const openKey = `${exchange.senderSessionId}:${exchange.targetSessionId}:${key}`
    if (!this.openNotices.delete(openKey)) return
    this.delivery.withdraw(exchange.senderSessionId, openKey)
  }
}
