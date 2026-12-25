import { hostPolicies } from '../../host/policy/host-policy-store'
import { organizationOfSession } from '../../data/sessions/session-records'
import { ORCHESTRATION_LIMITS, clip, questionRequestFrom, type ExchangeOutcome, type ExchangeUpdate, type PlanDecision, type SessionOutput } from '@solus/contracts/session-exchange'
import type { DelegatedRequest } from '@solus/contracts/session-execution'
import type { AgentId, NormalizedEvent } from '@solus/contracts/types'
import { planKey } from '@solus/contracts/types'
import { attributionOf, type Actor } from '../../admission/actor'
import { storeAttachment } from '../../data/assets/attachment-store'
import { createLogger } from '../../logger'
import { describePendingInput, type PendingInputDescription } from '../sessions/pending-input'
import { exchangeUpdateOf, isOpenExchange, isRemoteSender, isWatchedSender, senderSessionOf, type Exchange, type ExchangeEvent } from './exchange'
import type { RunFacts } from '../../data/sessions/run-ledger'
import type { ExchangeLedger } from './exchange-ledger'
import { exchangeRequestFrom, finishOutputs, sessionLinkOf, type TurnEnding } from './exchange-reports'
import { recordPlanDecision } from './plan-decisions'
import { attachToPrompt } from './prompt-attachments'
import { addOutput, answerText, outputFromEvent, outputsFromAnswer, type ResolvedInput } from './session-outputs'
import type { OrchestratedRuntime, OrchestratorDeps, PromptOrder, Prompted, RunExchanges, SendOrder, SessionHost, SessionStart, SettledRun, SpawnOrder } from './session-orders'

const log = createLogger('orchestration', 'session-exchanges.ts')

type PendingPlan = Extract<PendingInputDescription, { kind: 'plan' }>

const IMPLEMENT_PREFIX = 'Implement this plan:\n\n'

const REVISION_PREFIX = 'Please revise the plan with these comments:\n\n'

export type SessionHostRuntime = Pick<OrchestratedRuntime,
  'createSession' | 'promptSession' | 'releaseRateLimit' | 'stopSession' | 'respondToPermission' | 'pendingInputEvents'
  | 'sessionMeta' | 'turnEnding' | 'taskIdFor' | 'trackWork' | 'invalidatePlanCaches' | 'recordActivity'>

export interface SenderPort {
  changed(exchange: Exchange): void
  delegatedRequestOf(sessionId: string): DelegatedRequest | undefined
}

export type ExchangeWatcher = (update: ExchangeUpdate) => void

export interface ReceivedMessage {
  exchangeId: string
  kind: 'create' | 'prompt'
  senderKey: string
  sessionId: string
  provider: AgentId
}

export class SessionExchanges implements SessionHost {
  private readonly exchanges: Map<string, Exchange>
  private readonly watchers = new Map<string, ExchangeWatcher>()
  private readonly backgroundRuns = new Map<string, SettledRun>()

  constructor(
    private readonly ledger: ExchangeLedger,
    private readonly runtime: SessionHostRuntime,
    private readonly deps: OrchestratorDeps,
    private readonly senders: SenderPort,
  ) {
    this.exchanges = ledger.exchanges
  }


  accept(message: ReceivedMessage, watcher: ExchangeWatcher, run?: RunFacts): Exchange {
    const senderSessionId = message.senderKey
    const existing = this.exchanges.get(message.exchangeId)
    if (existing && (existing.senderSessionId !== senderSessionId || existing.targetSessionId !== message.sessionId)) {
      throw new Error(`Exchange ${message.exchangeId} is already in use on this host.`)
    }
    this.watchers.set(message.exchangeId, watcher)
    if (existing) return existing
    const exchange: Exchange = {
      exchangeId: message.exchangeId, kind: message.kind, senderSessionId, targetSessionId: message.sessionId,
      provider: message.provider,
      notify: false,
      state: 'dispatched', outputs: [], notices: [], revising: false, answers: [], stops: 0, dispatchedAt: Date.now(),
    }
    if (run) exchange.run = run
    this.ledger.open(exchange)
    return exchange
  }

  openRun(message: ReceivedMessage, run: RunFacts, watcher: ExchangeWatcher): Exchange {
    const ended = this.exchanges.get(message.exchangeId)
    if (ended?.run && !isOpenExchange(ended) && ended.senderSessionId === message.senderKey) this.exchanges.delete(message.exchangeId)
    return this.accept(message, watcher, run)
  }

  runExchanges(): Exchange[] {
    return [...this.exchanges.values()].filter((exchange) => exchange.run !== undefined)
  }

  runExchange(runId: string): Exchange | undefined {
    const exchange = this.exchanges.get(runId)
    return exchange?.run ? exchange : undefined
  }

  changeRun(exchange: Exchange, change: (draft: Exchange) => boolean | void): void {
    this.ledger.update(exchange, change)
    if (!isOpenExchange(exchange)) this.watchers.delete(exchange.exchangeId)
  }

  watch(sessionId: string, exchangeIds: readonly string[], watcher: ExchangeWatcher): ExchangeUpdate[] {
    return exchangeIds.flatMap((exchangeId) => {
      const exchange = this.exchanges.get(exchangeId)
      if (!exchange || exchange.targetSessionId !== sessionId || !isRemoteSender(exchange.senderSessionId)) return []
      if (isOpenExchange(exchange)) this.watchers.set(exchangeId, watcher)
      return [this.updateOf(exchange)]
    })
  }

  delegatedRequestChanged(exchange: Exchange): void {
    if (isWatchedSender(exchange.senderSessionId)) this.tell(exchange)
  }

  private updateOf(exchange: Exchange): ExchangeUpdate {
    return exchangeUpdateOf(exchange, this.senders.delegatedRequestOf(exchange.targetSessionId))
  }

  private tell(exchange: Exchange): void {
    if (!isWatchedSender(exchange.senderSessionId)) return this.senders.changed(exchange)
    this.watchers.get(exchange.exchangeId)?.(this.updateOf(exchange))
    if (!isOpenExchange(exchange)) this.watchers.delete(exchange.exchangeId)
  }


  async start(exchange: Exchange | null, order: SpawnOrder, start: SessionStart): Promise<void> {
    const { attachments, independent, topLevel: _placedByCaller, isolation: _plannedByCaller, ...rest } = order
    await this.launch(exchange, async () => {
      const attached = attachments?.length ? await attachToPrompt(order.prompt, attachments, storeAttachment, start.exchangeId) : {}
      return this.runtime.createSession({
        ...rest,
        ...attached,
        sessionId: start.sessionId,
        exchangeIds: exchange ? [start.exchangeId] : undefined,
        sourceSessionId: start.senderSessionId,
        place: start.place,
        delegation: start.senderSessionId && !independent
          ? { parentSessionId: start.senderSessionId, messageId: start.exchangeId, createdAt: start.dispatchedAt }
          : undefined,
      })
    })
  }

  async launch<Started extends { sessionId: string }>(exchange: Exchange | null, create: () => Promise<Started>): Promise<Started> {
    try {
      const started = await create()
      if (exchange) this.attach(exchange, this.runtime.sessionMeta(started.sessionId)?.cwd)
      return started
    } catch (error) {
      if (exchange) this.settle(exchange, 'failed', `Session startup failed: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    }
  }

  async prompt(exchange: Exchange, message: SendOrder): Promise<Prompted> {
    const senderSessionId = senderSessionOf(exchange.senderSessionId)
    const rateLimitReleased = message.releaseRateLimit ? this.releaseRateLimit(exchange.targetSessionId, senderSessionId) : undefined
    const order: PromptOrder = { exchangeIds: [exchange.exchangeId], senderSessionId, forwarded: message.forwarded }
    if (message.permissionMode) order.permissionMode = message.permissionMode
    if (message.model) order.model = message.model
    let prompt = message.prompt
    if (message.attachments?.length) {
      const attached = await attachToPrompt(message.prompt, message.attachments, storeAttachment, exchange.exchangeId)
      prompt = attached.prompt
      if (attached.imageAttachmentRefs) order.imageAttachmentRefs = attached.imageAttachmentRefs
    }
    const result = await this.runtime.promptSession(exchange.targetSessionId, prompt, message.delivery, order)
    return rateLimitReleased === undefined ? result : { ...result, rateLimitReleased }
  }

  releaseRateLimit(targetSessionId: string, senderSessionId: string | undefined): boolean {
    const released = this.runtime.releaseRateLimit(targetSessionId, senderSessionId)
    log.info('session_rate_limit_released', { sessionId: targetSessionId, senderSessionId, released })
    return released
  }

  stop(targetSessionId: string, senderSessionId: string | undefined): boolean {
    return this.runtime.stopSession(targetSessionId, senderSessionId)
  }

  async decidePlan(targetSessionId: string, decision: 'approve' | 'request_changes', actor: Actor, comment?: string): Promise<PlanDecision> {
    const pending = this.pendingPlan(targetSessionId)
    if (!pending) return { decided: false }
    const note = comment?.trim() ?? ''
    if (decision === 'request_changes' && !note) return { decided: false }
    const outcome = decision === 'approve'
      ? await this.approvePlan(pending, targetSessionId)
      : await this.requestPlanChanges(pending, note, targetSessionId)
    if (!outcome.decided) return outcome
    const status = decision === 'approve' ? 'accepted' : 'rejected'
    const meta = this.runtime.sessionMeta(targetSessionId)
    if (meta && await recordPlanDecision(targetSessionId, meta, pending, status, note || undefined, attributionOf(actor))) {
      this.runtime.invalidatePlanCaches(targetSessionId)
    }
    if (pending.planToolUseId) {
      await this.runtime.recordActivity({ kind: 'session', id: targetSessionId }, actor, { kind: 'plan_decided', planId: planKey(targetSessionId, pending.planToolUseId), decision: status })
    }
    return outcome
  }

  private pendingPlan(targetSessionId: string): PendingPlan | null {
    const held = describePendingInput(this.runtime.pendingInputEvents(targetSessionId))
    return held?.kind === 'plan' ? held : null
  }

  private async approvePlan(pending: PendingPlan, targetSessionId: string): Promise<PlanDecision> {
    if (pending.blocking) {
      return { decided: !!pending.allowOptionId && this.runtime.respondToPermission(targetSessionId, pending.questionId, pending.allowOptionId) }
    }
    return {
      decided: true,
      followUp: {
        prompt: `${IMPLEMENT_PREFIX}${pending.planContent}`,
        permissionMode: hostPolicies().forWork(await organizationOfSession(targetSessionId)).clampMode('full-access'),
      },
    }
  }

  private async requestPlanChanges(pending: PendingPlan, note: string, targetSessionId: string): Promise<PlanDecision> {
    const waiting = [...this.exchanges.values()].filter((exchange) =>
      exchange.targetSessionId === targetSessionId && exchange.state === 'awaiting_input' && exchange.request?.kind === 'plan')
    if (pending.blocking && waiting.length) return { decided: await this.reviseInPlace(pending, note, waiting, targetSessionId) }
    if (pending.blocking && pending.denyOptionId) this.runtime.respondToPermission(targetSessionId, pending.questionId, pending.denyOptionId)
    return { decided: true, followUp: { prompt: `${REVISION_PREFIX}${note}`, permissionMode: 'plan' } }
  }

  private async reviseInPlace(pending: PendingPlan, note: string, waiting: Exchange[], targetSessionId: string): Promise<boolean> {
    if (!pending.denyOptionId) return false
    const answer = `Asked for changes to the plan: ${note}`
    for (const exchange of waiting) {
      this.apply(exchange, { type: 'revision_requested' })
      if (this.apply(exchange, { type: 'input_resolved', outputs: [] })) {
        exchange.answers.push(answer)
        this.tell(exchange)
      }
    }
    if (!this.runtime.respondToPermission(targetSessionId, pending.questionId, pending.denyOptionId)) {
      for (const exchange of waiting) exchange.revising = false
      return false
    }
    try {
      await this.runtime.promptSession(targetSessionId, `${REVISION_PREFIX}${note}`, 'queue', {
        senderSessionId: waiting[0] && senderSessionOf(waiting[0].senderSessionId),
        exchangeIds: waiting.map((exchange) => exchange.exchangeId),
        permissionMode: 'plan',
      })
    } catch (error) {
      for (const exchange of waiting) {
        exchange.revising = false
        this.settle(exchange, 'failed', '')
      }
      throw error
    }
    return true
  }

  startedSession(bySessionId: string, title: string, sessionId: string): void {
    const output: SessionOutput = { kind: 'session', sessionId, title }
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId === bySessionId && isOpenExchange(exchange)) addOutput(exchange.outputs, output)
    }
  }


  runQueued(run: RunExchanges): void {
    for (const exchange of this.exchangesOf(run)) {
      if (this.apply(exchange, { type: 'queued', runId: run.runId })) this.tell(exchange)
    }
  }

  runStarted(run: RunExchanges): void {
    for (const exchange of this.exchangesOf(run)) {
      if (!this.apply(exchange, { type: 'started', runId: run.runId })) continue
      exchange.rateLimitResetsAt = undefined
      exchange.rateLimitType = undefined
      this.tell(exchange)
    }
  }

  runRateLimited(run: RunExchanges, limit: { resetsAt?: number; limitType?: string }): void {
    for (const exchange of this.exchangesOf(run)) {
      if (!this.apply(exchange, { type: 'rate_limited' })) continue
      exchange.rateLimitResetsAt = limit.resetsAt
      exchange.rateLimitType = limit.limitType
      this.tell(exchange)
    }
  }

  sessionStarted(run: RunExchanges, cwd: string | undefined): void {
    for (const exchange of this.exchangesOf(run)) this.attach(exchange, cwd)
  }

  inputRequested(run: RunExchanges, event: NormalizedEvent): void {
    const request = exchangeRequestFrom(event)
    if (!request) return
    for (const exchange of this.exchangesOf(run)) {
      if (this.apply(exchange, { type: 'input_requested', request })) this.tell(exchange)
    }
  }

  inputResolved(run: RunExchanges, resolved: ResolvedInput): void {
    const answer = answerText(resolved)
    const outputs = outputsFromAnswer(resolved)
    for (const exchange of this.exchangesOf(run)) {
      if (!this.apply(exchange, { type: 'input_resolved', outputs })) continue
      exchange.answers.push(answer)
      this.tell(exchange)
    }
  }

  questionAsked(run: RunExchanges, event: Extract<NormalizedEvent, { type: 'question_request' }>): void {
    const question = questionRequestFrom(event)
    for (const exchange of this.exchangesOf(run)) {
      if (this.apply(exchange, { type: 'question_asked', question })) this.tell(exchange)
    }
  }

  questionClosed(run: RunExchanges, questionId: string, resolved: ResolvedInput | null): void {
    const outputs = resolved ? outputsFromAnswer(resolved) : []
    for (const exchange of this.exchangesOf(run)) {
      if (this.apply(exchange, { type: 'question_closed', questionId, outputs })) this.tell(exchange)
    }
  }

  runEvent(run: RunExchanges, event: NormalizedEvent): void {
    const output = outputFromEvent(event, run.sessionId)
    if (!output) return
    for (const exchange of this.exchangesOf(run)) addOutput(exchange.outputs, output)
  }

  runSettled(run: SettledRun): void {
    const exchanges = this.exchangesOf(run).filter((exchange) =>
      isOpenExchange(exchange) && !exchange.revising && (!exchange.runId || exchange.runId === run.runId))
    if (!exchanges.length) return
    const waitsOnBackground = run.outcome === 'completed' && !!run.hasBackgroundWork
    if (waitsOnBackground) this.backgroundRuns.set(run.sessionId, run)
    const ready = exchanges.filter((exchange) => {
      if (run.outcome !== 'completed' || (!waitsOnBackground && !this.ledger.hasChildren(exchange.exchangeId))) return true
      if (this.apply(exchange, { type: 'children_pending', runId: run.runId })) this.tell(exchange)
      return false
    })
    if (!ready.length) return
    void this.runtime.trackWork(this.settleRun(run, ready)).catch((error) => {
      log.warn('exchange_settle_failed', { sessionId: run.sessionId, error: String(error) })
    })
  }

  backgroundExchangeIds(targetSessionId: string): string[] {
    const run = this.backgroundRuns.get(targetSessionId)
    return run ? this.heldForBackground(run).map((exchange) => exchange.exchangeId) : []
  }

  backgroundEnded(targetSessionId: string): void {
    const run = this.backgroundRuns.get(targetSessionId)
    if (!run) return
    this.backgroundRuns.delete(targetSessionId)
    const ready = this.heldForBackground(run).filter((exchange) => !this.ledger.hasChildren(exchange.exchangeId))
    if (!ready.length) return
    void this.runtime.trackWork(this.settleRun(run, ready)).catch((error) => {
      log.warn('exchange_settle_failed', { sessionId: run.sessionId, error: String(error) })
    })
  }

  runCancelled(run: RunExchanges, outcome: 'interrupted' | 'failed' = 'interrupted', reason = ''): void {
    for (const exchange of this.exchangesOf(run)) {
      if (!isOpenExchange(exchange) || exchange.revising) continue
      this.settle(exchange, outcome, reason)
    }
  }

  targetStopped(targetSessionId: string, queuedRunIds: ReadonlySet<string> = new Set()): void {
    const senders = new Set<string>()
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId !== targetSessionId || !isOpenExchange(exchange)) continue
      if (exchange.runId && queuedRunIds.has(exchange.runId)) continue
      if (!senders.has(exchange.senderSessionId)) {
        senders.add(exchange.senderSessionId)
        exchange.stops += 1
        this.tell(exchange)
      }
      if (exchange.state === 'waiting_for_children') this.settle(exchange, 'interrupted', 'Stopped while waiting for child work.')
    }
  }

  settle(
    exchange: Exchange,
    outcome: ExchangeOutcome,
    reply: string,
    settledBy: {
      run?: SettledRun
      taskId?: string
      alsoMessageIds?: string[]
      reportedBy?: string
    } = {},
  ): void {
    const { run, taskId, alsoMessageIds, reportedBy } = settledBy
    const settled = this.ledger.settle(exchange, {
      outcome, reply, taskId, alsoMessageIds, reportedBy,
      runId: run?.runId,
      link: sessionLinkOf(this.runtime.sessionMeta(exchange.targetSessionId)),
      model: run?.model,
      executedModel: run?.executedModel,
      durationMs: run?.durationMs,
      toolCallCount: run?.toolCallCount,
    })
    if (!settled) return
    log.debug('exchange_changed', { exchangeId: exchange.exchangeId, event: 'settled', state: exchange.state })
    this.tell(exchange)
  }


  private attach(exchange: Exchange, cwd: string | undefined): void {
    if (exchange.kind === 'prompt' || !cwd || exchange.cwd === cwd) return
    exchange.cwd = cwd
    this.tell(exchange)
  }

  private exchangesOf(run: RunExchanges): Exchange[] {
    return run.exchangeIds.flatMap((exchangeId) => this.exchanges.get(exchangeId) ?? [])
  }

  private heldForBackground(run: SettledRun): Exchange[] {
    return this.exchangesOf(run).filter((exchange) =>
      exchange.state === 'waiting_for_children' && !exchange.revising && (!exchange.runId || exchange.runId === run.runId))
  }

  private apply(exchange: Exchange, event: ExchangeEvent): boolean {
    const changed = this.ledger.apply(exchange, event)
    if (changed) log.debug('exchange_changed', { exchangeId: exchange.exchangeId, event: event.type, state: exchange.state })
    return changed
  }

  private async settleRun(run: SettledRun, exchanges: Exchange[]): Promise<void> {
    let reply = run.resultText?.trim()
    if (!reply && run.outcome === 'failed' && run.error) reply = `The turn ended with an error: ${clip(run.error, ORCHESTRATION_LIMITS.questionText)}`
    if (!reply) {
      const ending = await this.runtime.turnEnding(run.provider, run.sessionId, run.projectScope).catch((): TurnEnding => ({}))
      reply = ending.reply?.trim() || (run.outcome !== 'completed' && ending.error ? `The turn ended with an error: ${clip(ending.error, ORCHESTRATION_LIMITS.questionText)}` : undefined)
    }
    const pullRequest = await this.pullRequestFor(run)
    const taskId = await this.runtime.taskIdFor(run.sessionId).catch(() => undefined)
    const open = exchanges.filter((exchange) => isOpenExchange(exchange) && !exchange.revising)
    for (const exchange of open) finishOutputs(exchange, run.gitContext?.branch ?? undefined, pullRequest)
    for (const sender of new Set(open.map((exchange) => exchange.senderSessionId))) {
      const [first, ...others] = open.filter((exchange) => exchange.senderSessionId === sender)
      for (const other of others) this.settle(other, run.outcome, reply ?? '', { run, taskId, reportedBy: first!.exchangeId })
      this.settle(first!, run.outcome, reply ?? '', { run, taskId, alsoMessageIds: others.map((other) => other.exchangeId) })
    }
  }

  private async pullRequestFor(run: SettledRun): Promise<SessionOutput | null> {
    const checkout = run.gitContext
    if (!checkout?.branch || !checkout.targetBranch || checkout.branch === checkout.targetBranch || !run.projectScope) return null
    const pullRequest = await this.deps.findPullRequest(checkout, run.projectScope).catch((error) => {
      log.warn('exchange_pull_request_lookup_failed', { sessionId: run.sessionId, error: String(error) })
      return null
    })
    return pullRequest ? { kind: 'pull_request', number: pullRequest.number, url: pullRequest.url } : null
  }
}
