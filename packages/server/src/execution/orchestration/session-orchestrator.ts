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

const LOST_ON_HOST = 'The host that runs this session does not hold this message. Use solus_session_read to see what the session did, and solus_session_send to continue it.'

function sentMessage(exchangeId: string, result: Prompted, waited: OrchestrationItem | null | undefined): SentMessage {
  const sent: SentMessage = { exchangeId, disposition: result.disposition }
  if (result.rateLimitHold) sent.rateLimitHold = result.rateLimitHold
  if (result.rateLimitReleased !== undefined) sent.rateLimitReleased = result.rateLimitReleased
  if (waited !== undefined) sent.waited = waited
  return sent
}

const REQUEST_RANK = { permission: 0, question: 1, plan: 2, action: 3 } satisfies Record<DelegatedRequest, number>

function waitingRequestOf(exchange: Exchange): DelegatedRequest | undefined {
  if (exchange.state === 'awaiting_input') return exchange.request?.kind
  return exchange.questions?.length ? 'question' : exchange.delegatedRequest
}

interface Shown {
  state: Exchange['state']
  asked?: string
  waiting?: DelegatedRequest
  questions: string
  answers: number
  stops: number
  cwd?: string
}

function shownOf(exchange: Exchange): Shown {
  return {
    state: exchange.state,
    asked: exchange.state === 'awaiting_input' && exchange.request ? requestId(exchange.request) : undefined,
    waiting: waitingRequestOf(exchange),
    questions: questionIdsOf(exchange),
    answers: exchange.answers.length,
    stops: exchange.stops,
    cwd: exchange.cwd,
  }
}

function openQuestionsOf(exchange: Exchange): Pick<ExchangeProgress, 'questions'> {
  return isOpenExchange(exchange) && exchange.questions?.length ? { questions: exchange.questions } : {}
}

function questionIdsOf(exchange: Exchange): string {
  return (exchange.questions ?? []).map((question) => question.questionId).join(' ')
}

const RATE_LIMIT_NOTICE = 'rate_limited'

export class SessionOrchestrator {
  private readonly ledger: ExchangeLedger
  private readonly exchanges: Map<string, Exchange>
  readonly received: SessionExchanges
  private readonly shown = new Map<string, Shown>()
  private readonly restored = new Set<string>()
  private readonly contacts = new Map<string, Set<string>>()
  private readonly delivery: ParentDelivery
  private readonly openNotices = new Set<string>()
  private readonly startingTasks = new Map<string, Promise<void>>()
  private readonly stoppedBySender = new Set<string>()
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
      delegatedRequestOf: (sessionId) => this.targetRequestOf(sessionId),
    })
    for (const exchange of this.exchanges.values()) {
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
    for (const exchange of this.exchanges.values()) {
      if (this.shown.has(exchange.exchangeId)) this.shown.set(exchange.exchangeId, shownOf(exchange))
    }
  }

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
    const targetSessionId = order.sessionId ?? randomUUID()
    const exchange = this.openSpawn(sender, targetSessionId, order, identity, dispatchedAt, remoteHost, batchId)
    const waited = exchange && waitMs > 0 ? this.waitOn(exchange, waitMs) : undefined
    const host = this.hostOn(remoteHost)

    const starting = (async (): Promise<SpawnedSession> => {
      try {
        const place = senderSessionId && !order.topLevel ? childColumnsFor(senderSessionId) : undefined
        await host.start(exchange, order, { exchangeId, sessionId: targetSessionId, senderSessionId, dispatchedAt, place })
      } catch (error) {
        if (exchange) this.close(exchange, 'failed', `Session startup failed: ${error instanceof Error ? error.message : String(error)}`)
        throw error
      }
      if (exchange && isOpenExchange(exchange)) this.ledger.update(exchange, (draft) => { draft.disposition = 'started' })
      if (senderSessionId) this.received.startedSession(senderSessionId, order.title || order.prompt, targetSessionId)
      return { exchangeId, sessionId: targetSessionId }
    })()
    if (!exchange) return starting
    const ready = starting.then(() => {}, () => {}).finally(() => this.startingTasks.delete(exchangeId))
    this.startingTasks.set(exchangeId, ready)
    void this.runtime.trackWork(ready)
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
      if (targetHost) dispatched.serverId = targetHost.hostId
      this.publish(exchange, dispatched)
    }
    return exchange
  }

  async send(
    senderSessionId: string,
    targetSessionId: string,
    message: SendOrder,
    remoteHost?: RemoteHost,
  ): Promise<SentMessage> {
    if (targetSessionId === senderSessionId) throw new Error('Cannot message your own session.')
    const meta = remoteHost ? null : await this.localSessionMeta(targetSessionId)
    if (!remoteHost && !meta) throw new Error(`Session ${targetSessionId} not found.`)
    const provider = meta?.provider ?? this.remoteProviderOf(senderSessionId, targetSessionId, remoteHost!)
    const { waitMs: _waitMs, requestId: retryId, ...request } = message
    const identity = this.ledger.identify(senderSessionId, retryId, JSON.stringify({ kind: 'prompt', targetSessionId, hostId: remoteHost?.hostId, request }))
    if (identity.existing) return this.repeatedSend(identity.existing, message.waitMs ?? 0)
    const { exchangeId, fingerprint } = identity
    const requestIds = this.parentExchangeIdsOf(senderSessionId, message.notify)
    const parentExchangeIds = this.ledger.isAncestor(requestIds, targetSessionId) ? [] : requestIds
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
    this.publish(exchange, promptedUpdate(exchange, meta, message, remoteHost?.hostId))
    try {
      const result = await this.hostOn(remoteHost).prompt(exchange, message)
      this.ledger.update(exchange, (draft) => { draft.disposition = result.disposition })
      return sentMessage(exchangeId, result, await waited)
    } catch (error) {
      this.close(exchange, 'failed', '')
      throw error
    }
  }

  private async localSessionMeta(sessionId: string): Promise<SessionMeta | null> {
    return this.runtime.sessionMeta(sessionId) ?? await this.runtime.recordedSessionMeta?.(sessionId) ?? null
  }

  private remoteProviderOf(senderSessionId: string, targetSessionId: string, host: RemoteHost): AgentId {
    const started = [...this.exchanges.values()].find((exchange) =>
      exchange.senderSessionId === senderSessionId && exchange.targetSessionId === targetSessionId && exchange.targetHostId === host.hostId)
    if (!started) throw new Error(`Session ${targetSessionId} was not started on ${host.label} by this session.`)
    return started.provider
  }

  releaseRateLimit(senderSessionId: string, targetSessionId: string): boolean | Promise<boolean> {
    if (targetSessionId === senderSessionId) return false
    return this.hostOf(this.targetHostOf(senderSessionId, targetSessionId)).releaseRateLimit(targetSessionId, senderSessionOf(senderSessionId))
  }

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

  remoteHostFor(senderSessionId: string, targetSessionId: string): RemoteHost | undefined {
    const hostId = this.targetHostOf(senderSessionId, targetSessionId)
    return hostId ? this.remotes.get(hostId)?.host : undefined
  }

  async cancelTask(sender: string, taskId: string): Promise<boolean> {
    const task = this.ledger.read(sender, taskId)
    if (!task || task.kind !== 'create' || !task.notify || task.targetSessionId === sender) return false
    // The launch receipt can precede creation on the target host.
    await this.startingTasks.get(taskId)
    if (!isOpenExchange(task)) return false
    const target = task.targetSessionId
    if (!task.targetHostId) {
      const queued = this.runtime.queuedExchanges().find(entry => entry.sessionId === target && !entry.started && entry.exchangeIds.includes(taskId))
      if (queued) {
        if (queued.exchangeIds.length !== 1) return false
        this.stoppedBySender.add(taskId)
        const cancelled = this.runtime.cancelQueuedPrompt(target, queued.queueId)
        if (!cancelled) this.stoppedBySender.delete(taskId)
        return cancelled
      }
      const active = this.runtime.activeExchangeIdsFor(target)
      if (active.length && !active.includes(taskId)) return false
    }
    const children = this.childrenAtWork(target)
    const stopped = await this.stopExchanges(sender, target, [taskId])
    if (stopped && children.length) this.stopChildren(target, children)
    return stopped
  }

  async stop(senderSessionId: string | undefined, targetSessionId: string): Promise<boolean> {
    const marked: string[] = []
    if (senderSessionId) {
      for (const exchange of this.exchanges.values()) {
        if (exchange.senderSessionId === senderSessionId && exchange.targetSessionId === targetSessionId) marked.push(exchange.exchangeId)
      }
    }
    return this.stopExchanges(senderSessionId, targetSessionId, marked)
  }

  private async stopExchanges(senderSessionId: string | undefined, targetSessionId: string, marked: string[]): Promise<boolean> {
    for (const exchangeId of marked) this.stoppedBySender.add(exchangeId)
    const hostId = marked.map((exchangeId) => this.exchanges.get(exchangeId)?.targetHostId).find((id) => id !== undefined)
    const host = hostId ? this.remotes.get(hostId) : this.received
    if (!host) log.warn('remote_stop_unreachable', { sessionId: targetSessionId, hostId })
    const stopped = !!host && await host.stop(targetSessionId, senderSessionId ? senderSessionOf(senderSessionId) : undefined)
    if (!stopped) for (const exchangeId of marked) this.stoppedBySender.delete(exchangeId)
    return stopped
  }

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

  remoteHostOf(senderSessionId: string, targetSessionId: string): string | undefined {
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId !== senderSessionId || exchange.targetSessionId !== targetSessionId || !exchange.targetHostId) continue
      return this.remotes.get(exchange.targetHostId)?.host.label ?? exchange.targetHostId
    }
    return undefined
  }

  async decidePlan(
    senderSessionId: string,
    targetSessionId: string,
    decision: 'approve' | 'request_changes',
    actor: Actor,
    comment?: string,
  ): Promise<boolean> {
    if (!senderSessionOf(senderSessionId) || !this.contacts.get(senderSessionId)?.has(targetSessionId)) return false
    const hostId = this.targetHostOf(senderSessionId, targetSessionId)
    const { decided, followUp } = await this.hostOf(hostId).decidePlan(targetSessionId, decision, actor, comment)
    if (followUp) await this.send(senderSessionId, targetSessionId, { ...followUp, delivery: 'queue', notify: true }, hostId ? this.remotes.get(hostId)?.host : undefined)
    return decided
  }

  mayAnswer(callerSessionId: string, askingSessionId: string): boolean {
    if (!senderSessionOf(callerSessionId)) return false
    if (callerSessionId === askingSessionId) return true
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === callerSessionId && exchange.targetSessionId === askingSessionId
        && (exchange.state === 'awaiting_input' || (isOpenExchange(exchange) && exchange.questions?.length))) return true
    }
    return false
  }

  progressOf(exchangeId: string): ExchangeProgress | undefined {
    const exchange = this.exchanges.get(exchangeId)
    if (!exchange) return undefined
    const state = !isOpenExchange(exchange) ? exchange.deliveryState === 'pending' || exchange.deliveryState === 'queued' ? 'reply_queued' : 'settled' : exchange.state === 'waiting_for_children' ? 'waiting_for_children' : exchange.state === 'awaiting_input' || exchange.state === 'rate_limited'
      ? exchange.state
      : exchange.state === 'running' ? 'running' : 'queued'
    const progress: ExchangeProgress = { state, ...openQuestionsOf(exchange) }
    if (state === 'settled') progress.outcome = exchange.outcome
    if (exchange.request && exchange.state === 'awaiting_input') progress.request = exchange.request
    if (exchange.state === 'rate_limited' && exchange.rateLimitResetsAt) progress.resetsAt = exchange.rateLimitResetsAt
    const updateLine = exchange.report?.updateShown && (state === 'reply_queued' || exchange.kind === 'independent') ? updateLineOf(exchange.report.reply) : null
    if (updateLine) progress.updateLine = updateLine
    return progress
  }

  executedModelOf(targetSessionId: string): string | undefined {
    let latest: Exchange | undefined
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId !== targetSessionId || !exchange.report?.executedModel) continue
      if (!latest || (exchange.settledAt ?? 0) > (latest.settledAt ?? 0)) latest = exchange
    }
    return latest?.report?.executedModel
  }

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

  isWaitingForAgents(senderSessionId: string): boolean {
    return this.openSessionsOf(senderSessionId) > 0
  }

  private openSessionsOf(senderSessionId: string): number {
    const open = new Set<string>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === senderSessionId && exchange.notify && isOpenExchange(exchange)) open.add(exchange.targetSessionId)
    }
    return open.size
  }

  delegatedRequestOf(sessionId: string, seen = new Set([sessionId])): DelegatedRequest | undefined {
    let found: DelegatedRequest | undefined
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId !== sessionId || !isOpenExchange(exchange)) continue
      const target = exchange.targetSessionId
      let request = waitingRequestOf(exchange)
      if (!request && target && !seen.has(target)) {
        seen.add(target)
        request = this.targetRequestOf(target, seen)
      }
      if (request && (!found || REQUEST_RANK[request] < REQUEST_RANK[found])) found = request
      if (found === 'permission') return found
    }
    return found
  }

  private targetRequestOf(targetSessionId: string, seen = new Set([targetSessionId])): DelegatedRequest | undefined {
    const delegated = this.delegatedRequestOf(targetSessionId, seen)
    return delegated ?? (this.runtime.needsUserAction(targetSessionId) ? 'action' : undefined)
  }

  userActionChanged(targetSessionId: string): void {
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId !== targetSessionId || !isOpenExchange(exchange)) continue
      this.delegatedRequestChanged(exchange.senderSessionId)
      this.received.delegatedRequestChanged(exchange)
    }
  }

  senderTurnEnded(senderSessionId: string): void {
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === senderSessionId && exchange.wait) this.endWait(exchange, null)
    }
  }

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

  private hostOf(targetHostId: string | undefined): SessionHost {
    if (!targetHostId) return this.received
    const remote = this.remotes.get(targetHostId)
    if (!remote) throw new Error(`The host ${targetHostId} that runs this session is not connected. Try again when it is reachable.`)
    return remote
  }

  private targetHostOf(senderSessionId: string, targetSessionId: string): string | undefined {
    for (const exchange of this.exchanges.values()) {
      if (exchange.senderSessionId === senderSessionId && exchange.targetSessionId === targetSessionId && exchange.targetHostId) return exchange.targetHostId
    }
    return undefined
  }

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

  private mirror(hostId: string, update: ExchangeUpdate): void {
    const exchange = this.exchanges.get(update.exchangeId)
    if (!exchange || exchange.targetHostId !== hostId || !isOpenExchange(exchange)) return
    exchange.cwd = update.cwd
    exchange.stops = update.stops
    exchange.delegatedRequest = update.delegatedRequest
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
        draft.questions = update.questions
        draft.outputs = update.outputs
        draft.rateLimitResetsAt = update.rateLimit?.resetsAt
        draft.rateLimitType = update.rateLimit?.limitType
      })
    }
    this.adopt(exchange)
  }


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

  private delegatedRequestChanged(sessionId: string, seen = new Set<string>()): void {
    if (seen.has(sessionId) || !senderSessionOf(sessionId)) return
    seen.add(sessionId)
    this.runtime.delegatedRequestChanged(sessionId)
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId !== sessionId || !isOpenExchange(exchange)) continue
      this.delegatedRequestChanged(exchange.senderSessionId, seen)
      this.received.delegatedRequestChanged(exchange)
    }
  }

  private publish(exchange: Pick<Exchange, 'senderSessionId'>, update: AgentConversationUpdate): void {
    const senderSessionId = senderSessionOf(exchange.senderSessionId)
    if (senderSessionId) this.runtime.emit(senderSessionId, { type: 'agent_conversation_update', update })
  }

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
    if (next.state !== 'settled' && next.questions !== shown.questions) {
      shown.questions = next.questions
      this.publish(exchange, { phase: 'questions', ...target, questions: exchange.questions ?? [] })
    }
    if (exchange.stops > shown.stops) {
      shown.stops = exchange.stops
      this.publish(exchange, { phase: 'stopped', sessionId: exchange.targetSessionId })
    }
    if (from === 'rate_limited' && next.state !== 'rate_limited') this.withdrawNotice(exchange, RATE_LIMIT_NOTICE)
    if (moved) this.showState(exchange, from, waited)
  }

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
        if (from !== 'awaiting_input') this.publish(exchange, { phase: 'accepted', ...target, state: 'running' })
        return
      case 'awaiting_input': {
        const request = exchange.request!
        this.publish(exchange, { phase: 'awaiting_input', ...target, request, ...(exchange.wait && { endedWait: true }) })
        this.notify(exchange, requestNotice(exchange, request), `ask:${requestId(request)}`)
        return
      }
      case 'rate_limited': {
        const update: AgentConversationUpdate = { phase: 'rate_limited', ...target }
        if (exchange.wait) update.endedWait = true
        const notice: SessionNotice = { messageId: exchange.exchangeId, sessionId: exchange.targetSessionId, provider: exchange.provider, kind: 'rate_limited' }
        if (exchange.rateLimitResetsAt) update.resetsAt = notice.resetsAt = exchange.rateLimitResetsAt
        if (exchange.rateLimitType) update.limitType = notice.limitType = exchange.rateLimitType
        this.publish(exchange, update)
        this.notify(exchange, notice, RATE_LIMIT_NOTICE)
        return
      }
      case 'settled':
        this.shown.delete(exchange.exchangeId)
        this.reportResult(exchange, waited)
    }
  }

  private close(exchange: Exchange, outcome: ExchangeOutcome, reply: string, silenced = false): void {
    const closed = this.ledger.settle(exchange, { outcome, reply, silenced, link: sessionLinkOf(this.runtime.sessionMeta(exchange.targetSessionId)) })
    if (closed) this.adopt(exchange)
  }

  private reportResult(exchange: Exchange, waited: DelegatedRequest | undefined): void {
    const report = exchange.report!
    const outcome = exchange.outcome!
    const stoppedBySender = this.stoppedBySender.delete(exchange.exchangeId)
    this.ledger.update(exchange, (draft) => {
      draft.deliveryState = draft.notify && !stoppedBySender && !draft.reportedBy ? 'pending' : 'disposed'
      const waits = draft.deliveryState === 'pending' && !exchange.wait && this.waitsForBatch(exchange, outcome)
      if ((waits || draft.kind === 'independent') && updateLineOf(report.reply)) draft.report = { ...report, updateShown: true }
    })
    if (waited ?? this.delegatedRequestOf(exchange.targetSessionId)) this.delegatedRequestChanged(exchange.senderSessionId)
    if (exchange.targetHostId) this.remotes.get(exchange.targetHostId)?.settled(exchange.exchangeId)
    const update = settledUpdate(exchange, outcome, report.reply === NO_REPLY ? '' : report.reply, { durationMs: report.durationMs, toolCallCount: exchange.toolCallCount }, report.issueId)
    if (exchange.settledAt) update.settledAt = exchange.settledAt
    const updateLine = exchange.report?.updateShown ? updateLineOf(exchange.report.reply) : null
    if (updateLine) update.updateLine = updateLine
    if (exchange.wait) update.endedWait = true
    while (exchange.notices.length) this.withdrawNotice(exchange, exchange.notices[0]!)
    this.publish(exchange, update)
    const item: OrchestrationItem = { type: 'report', report: exchange.report! }
    if (this.endWait(exchange, item)) { this.ledger.markDelivery([exchange.exchangeId], 'accepted'); return }
    if (exchange.reportedBy) return
    this.deliverReport(exchange, item, exchange.notify && !stoppedBySender)
  }

  private deliverReport(exchange: Exchange, item: OrchestrationItem, hasReport: boolean): void {
    const senderSessionId = senderSessionOf(exchange.senderSessionId)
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
      this.delivery.release(senderSessionId)
    }
    if (!awaitingOthers) this.delivery.afterDelivered(senderSessionId, () => this.runtime.repliesEnded(senderSessionId))
  }

  private waitsForBatch(exchange: Exchange, outcome: ExchangeOutcome): boolean {
    return outcome === 'completed' && this.batchStillWorks(exchange)
  }

  private batchStillWorks(settled: Exchange): boolean {
    if (!settled.batchId) return false
    for (const exchange of this.exchanges.values()) {
      if (exchange !== settled && exchange.batchId === settled.batchId && exchange.notify && isOpenExchange(exchange)) return true
    }
    return false
  }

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
            : exchange.questions?.length ? 'still works, and asks the user a question on its card'
              : 'still works'
      lines.push(`- ${name}: ${state}`)
    }
    return lines.length ? `Sessions you started, as the user sees them now:\n${lines.join('\n')}` : null
  }

  private waitOn(exchange: Exchange, ms: number): Promise<OrchestrationItem | null> {
    if (exchange.wait) throw new Error('This request already has a waiting tool call. Read its exchange instead.')
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.endWait(exchange, null), Math.min(ms, MAX_WAIT_MS))
      exchange.wait = { resolve, timer }
    })
  }

  private endWait(exchange: Exchange, item: OrchestrationItem | null): boolean {
    const wait = exchange.wait
    if (!wait) return false
    exchange.wait = undefined
    clearTimeout(wait.timer)
    wait.resolve(item)
    log.info('exchange_wait_ended', { exchangeId: exchange.exchangeId, outcome: item ? item.type : 'timed_out' })
    return true
  }

  private notify(exchange: Exchange, unnamed: SessionNotice, key: string): void {
    const link = sessionLinkOf(this.runtime.sessionMeta(exchange.targetSessionId))
    const notice = link ? { ...unnamed, link } : unnamed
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

  private withdrawNotice(exchange: Exchange, key: string): void {
    const at = exchange.notices.indexOf(key)
    if (at === -1) return
    exchange.notices.splice(at, 1)
    const openKey = `${exchange.senderSessionId}:${exchange.targetSessionId}:${key}`
    if (!this.openNotices.delete(openKey)) return
    this.delivery.withdraw(exchange.senderSessionId, openKey)
  }
}
