import { hostPolicies } from '../../host/policy/host-policy-store'
import { organizationOfSession } from '../../data/sessions/session-records'
import { ORCHESTRATION_LIMITS, clip, type ExchangeOutcome, type ExchangeUpdate, type PlanDecision, type SessionOutput } from '@solus/contracts/session-exchange'
import type { DelegatedRequest } from '@solus/contracts/session-execution'
import type { AgentId, NormalizedEvent } from '@solus/contracts/types'
import { planKey } from '@solus/contracts/types'
import { attributionOf, type Actor } from '../../admission/actor'
import { storeAttachment } from '../../data/assets/attachment-store'
import { createLogger } from '../../logger'
import { describePendingInput, type PendingInputDescription } from '../sessions/pending-input'
import { exchangeUpdateOf, isOpenExchange, isRemoteSender, remoteSenderKey, senderSessionOf, type Exchange, type ExchangeEvent } from './exchange'
import type { ExchangeLedger } from './exchange-ledger'
import { exchangeRequestFrom, finishOutputs, sessionLinkOf, type TurnEnding } from './exchange-reports'
import { recordPlanDecision } from './plan-decisions'
import { attachToPrompt } from './prompt-attachments'
import { addOutput, answerText, outputFromEvent, outputsFromAnswer, type ResolvedInput } from './session-outputs'
import type { OrchestratedRuntime, OrchestratorDeps, PromptOrder, Prompted, RunExchanges, SendOrder, SessionHost, SessionStart, SettledRun, SpawnOrder } from './session-orders'

const log = createLogger('orchestration', 'session-exchanges.ts')

type PendingPlan = Extract<PendingInputDescription, { kind: 'plan' }>

const IMPLEMENT_PREFIX = 'Implement this plan:\n\n'
// The same copy a person's Revise sends in the session's own tab, so a decision
// taken in either place reads identically in the target's transcript.
const REVISION_PREFIX = 'Please revise the plan with these comments:\n\n'

/** What the session role needs from the control plane. It has no way to a
 *  sender's card or queue: it writes the exchange, and the sender role reacts. */
export type SessionHostRuntime = Pick<OrchestratedRuntime,
  'createSession' | 'promptSession' | 'releaseRateLimit' | 'stopSession' | 'respondToPermission' | 'pendingInputEvents'
  | 'sessionMeta' | 'turnEnding' | 'taskIdFor' | 'trackWork' | 'invalidatePlanCaches' | 'recordActivity'>

/** What the session role needs from the sender role of this host. */
export interface SenderPort {
  /** An exchange whose sender is on this host changed. */
  changed(exchange: Exchange): void
  /** What a session that `sessionId` started waits on a person for. */
  delegatedRequestOf(sessionId: string): DelegatedRequest | undefined
}

/** Takes each update of an exchange for its sender on another host. */
export type ExchangeWatcher = (update: ExchangeUpdate) => void

/** A message from a sender on another host, as this host admitted it. */
export interface RemoteMessage {
  exchangeId: string
  kind: 'create' | 'prompt'
  /** The sender, as its own host names it. */
  sender: string
  sessionId: string
  provider: AgentId
}

/**
 * The session role: every exchange to a session of this host, from the moment
 * the session takes the message until its turn settles
 * (docs/plans/session-exchanges-on-session-host.md). The control plane reports
 * what happens to a run through the hooks below; this class decides where each
 * exchange of the run stands, writes it, and calls `changed`. It never shows a
 * card, sends a notice, or delivers a report: the sender can be on another
 * host, so the sender role does that from the state written here.
 */
export class SessionExchanges implements SessionHost {
  private readonly exchanges: Map<string, Exchange>
  /** Exchange → how its sender on another host hears a change. A sender that
   *  lost its connection is not here; it reads the exchange again (`watch`). */
  private readonly watchers = new Map<string, ExchangeWatcher>()
  /** Target session → its last run that ended with background work still
   *  running. That run's exchanges stay open: the turn the finished work wakes
   *  answers them, or they settle with this run when the work ends without one. */
  private readonly backgroundRuns = new Map<string, SettledRun>()

  constructor(
    private readonly ledger: ExchangeLedger,
    private readonly runtime: SessionHostRuntime,
    private readonly deps: OrchestratorDeps,
    private readonly senders: SenderPort,
  ) {
    this.exchanges = ledger.exchanges
  }

  // ─── Senders on other hosts ───

  /** Takes a message from a sender on another host: from here this host keeps
   *  its exchange, and `watcher` hears where it stands. A repeat of the same
   *  message gives the exchange it already has. */
  accept(message: RemoteMessage, watcher: ExchangeWatcher): Exchange {
    const senderSessionId = remoteSenderKey(message.sender)
    const existing = this.exchanges.get(message.exchangeId)
    if (existing && (existing.senderSessionId !== senderSessionId || existing.targetSessionId !== message.sessionId)) {
      throw new Error(`Exchange ${message.exchangeId} is already in use on this host.`)
    }
    this.watchers.set(message.exchangeId, watcher)
    if (existing) return existing
    const exchange: Exchange = {
      exchangeId: message.exchangeId, kind: message.kind, senderSessionId, targetSessionId: message.sessionId,
      provider: message.provider,
      // The report goes to the sender's host as an update; nothing on this host waits for it.
      notify: false,
      state: 'dispatched', outputs: [], notices: [], revising: false, answers: [], stops: 0, dispatchedAt: Date.now(),
    }
    this.ledger.open(exchange)
    return exchange
  }

  /** Where the named exchanges to one session stand, for the host of their
   *  sender; `watcher` hears each later change. One this host does not hold is left out. */
  watch(sessionId: string, exchangeIds: readonly string[], watcher: ExchangeWatcher): ExchangeUpdate[] {
    return exchangeIds.flatMap((exchangeId) => {
      const exchange = this.exchanges.get(exchangeId)
      if (!exchange || exchange.targetSessionId !== sessionId || !isRemoteSender(exchange.senderSessionId)) return []
      if (isOpenExchange(exchange)) this.watchers.set(exchangeId, watcher)
      return [this.updateOf(exchange)]
    })
  }

  /** What a session below the target of an exchange waits on a person for
   *  changed: a sender on another host hears it. */
  delegatedRequestChanged(exchange: Exchange): void {
    if (isRemoteSender(exchange.senderSessionId)) this.tell(exchange)
  }

  private updateOf(exchange: Exchange): ExchangeUpdate {
    return exchangeUpdateOf(exchange, this.senders.delegatedRequestOf(exchange.targetSessionId))
  }

  /** Tells the sender of an exchange where it stands now. */
  private tell(exchange: Exchange): void {
    if (!isRemoteSender(exchange.senderSessionId)) return this.senders.changed(exchange)
    this.watchers.get(exchange.exchangeId)?.(this.updateOf(exchange))
    if (!isOpenExchange(exchange)) this.watchers.delete(exchange.exchangeId)
  }

  // ─── What a sender asks of this host ───

  /** Starts the session a sender ordered, with the sender's files in this host's store. */
  async start(exchange: Exchange | null, order: SpawnOrder, start: SessionStart): Promise<void> {
    const { attachments, independent, isolation: _plannedByCaller, ...rest } = order
    await this.launch(exchange, async () => {
      // Without files the start is not deferred: the session starts in this tick.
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

  /** Creates the session of an exchange, however this host admitted it. The
   *  exchange learns where the session runs, or ends when the session never starts. */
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

  /** Gives one message to its session. The run it becomes carries the exchange. */
  async prompt(exchange: Exchange, message: SendOrder): Promise<Prompted> {
    const senderSessionId = senderSessionOf(exchange.senderSessionId)
    // Released first: the held prompt runs, and this message waits behind it as for any busy session.
    const rateLimitReleased = message.releaseRateLimit ? this.releaseRateLimit(exchange.targetSessionId, senderSessionId) : undefined
    const order: PromptOrder = { exchangeIds: [exchange.exchangeId], senderSessionId }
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

  /** Releases the rate-limit hold of a session, as the person's Send now does:
   *  its held prompts run now. False when no limit holds it. */
  releaseRateLimit(targetSessionId: string, senderSessionId: string | undefined): boolean {
    const released = this.runtime.releaseRateLimit(targetSessionId, senderSessionId)
    log.info('session_rate_limit_released', { sessionId: targetSessionId, senderSessionId, released })
    return released
  }

  stop(targetSessionId: string, senderSessionId: string | undefined): boolean {
    return this.runtime.stopSession(targetSessionId, senderSessionId)
  }

  /**
   * A person's decision on the plan a session holds. A plan that still holds
   * the session's turn open is answered in place. One whose turn ended needs a
   * new message: `followUp` is that message, and the sender sends it.
   */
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

  /** The plan the target's turn is waiting on. */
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
        // Implementation runs with full access, lowered to the target's policy ceiling (plans/030 §6.3).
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

  /** The deny ends the run holding the plan. The revision continues the same
   *  exchanges on the run that follows, so the sender hears the revised plan as
   *  the answer to what it asked — not an interruption and a new message. */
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

  /** A session of this host started another session: that is something its open turns produced. */
  startedSession(bySessionId: string, title: string, sessionId: string): void {
    const output: SessionOutput = { kind: 'session', sessionId, title }
    for (const exchange of this.exchanges.values()) {
      if (exchange.targetSessionId === bySessionId && isOpenExchange(exchange)) addOutput(exchange.outputs, output)
    }
  }

  // ─── Hooks from the control plane ───

  /** The run waits behind the target's current turn. */
  runQueued(run: RunExchanges): void {
    for (const exchange of this.exchangesOf(run)) {
      if (this.apply(exchange, { type: 'queued', runId: run.runId })) this.tell(exchange)
    }
  }

  /** The run started, its message joined the live turn as a steer, or a run
   *  parked on a rate limit resumed. */
  runStarted(run: RunExchanges): void {
    for (const exchange of this.exchangesOf(run)) {
      if (!this.apply(exchange, { type: 'started', runId: run.runId })) continue
      exchange.rateLimitResetsAt = undefined
      exchange.rateLimitType = undefined
      this.tell(exchange)
    }
  }

  /** The target's provider refused the turn on a limit. The control plane parks
   *  the run and resumes it at the reset; until then the exchange says so. */
  runRateLimited(run: RunExchanges, limit: { resetsAt?: number; limitType?: string }): void {
    for (const exchange of this.exchangesOf(run)) {
      if (!this.apply(exchange, { type: 'rate_limited' })) continue
      exchange.rateLimitResetsAt = limit.resetsAt
      exchange.rateLimitType = limit.limitType
      this.tell(exchange)
    }
  }

  /** A created session started its thread: its exchanges say where it runs. */
  sessionStarted(run: RunExchanges, cwd: string | undefined): void {
    for (const exchange of this.exchangesOf(run)) this.attach(exchange, cwd)
  }

  /** The target's turn stopped for a person. */
  inputRequested(run: RunExchanges, event: NormalizedEvent): void {
    const request = exchangeRequestFrom(event)
    if (!request) return
    for (const exchange of this.exchangesOf(run)) {
      if (this.apply(exchange, { type: 'input_requested', request })) this.tell(exchange)
    }
  }

  /** A person answered what the turn waited on, from whichever surface. */
  inputResolved(run: RunExchanges, resolved: ResolvedInput): void {
    const answer = answerText(resolved)
    const outputs = outputsFromAnswer(resolved)
    for (const exchange of this.exchangesOf(run)) {
      if (!this.apply(exchange, { type: 'input_resolved', outputs })) continue
      exchange.answers.push(answer)
      this.tell(exchange)
    }
  }

  /** Plans, works and changed files the target produced while its turn answered these exchanges. */
  runEvent(run: RunExchanges, event: NormalizedEvent): void {
    const output = outputFromEvent(event, run.sessionId)
    if (!output) return
    for (const exchange of this.exchangesOf(run)) addOutput(exchange.outputs, output)
  }

  /** The single settlement point: the run's turn ended. */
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

  /** The exchanges a target's background work holds open, for the turn its
   *  finished work wakes: that turn's reply answers them. */
  backgroundExchangeIds(targetSessionId: string): string[] {
    const run = this.backgroundRuns.get(targetSessionId)
    return run ? this.heldForBackground(run).map((exchange) => exchange.exchangeId) : []
  }

  /** A target's background work ended and no wake turn took its exchanges:
   *  the run that left the work running answers them. */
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

  /** The run never reached a turn: its queue entry was cancelled or drained, or it failed to launch. */
  runCancelled(run: RunExchanges, outcome: 'interrupted' | 'failed' = 'interrupted', reason = ''): void {
    for (const exchange of this.exchangesOf(run)) {
      if (!isOpenExchange(exchange) || exchange.revising) continue
      this.settle(exchange, outcome, reason)
    }
  }

  /** A target was stopped, from any surface: every sender talking to its running turn
   *  hears it, once. Stop keeps the queue, so a message whose run still waits in
   *  `queuedRunIds` stays open and runs next (plan 004 D12). */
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

  /** Ends an exchange with what its session has to say. */
  settle(
    exchange: Exchange,
    outcome: ExchangeOutcome,
    reply: string,
    settledBy: {
      run?: SettledRun
      taskId?: string
      /** Other messages from the same sender this run answered; this report names them. */
      alsoMessageIds?: string[]
      /** The message whose report covers this one: none is sent for it. */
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

  // ─── Internals ───

  private attach(exchange: Exchange, cwd: string | undefined): void {
    if (exchange.kind === 'prompt' || !cwd || exchange.cwd === cwd) return
    exchange.cwd = cwd
    this.tell(exchange)
  }

  private exchangesOf(run: RunExchanges): Exchange[] {
    return run.exchangeIds.flatMap((exchangeId) => this.exchanges.get(exchangeId) ?? [])
  }

  /** The run's exchanges no later turn has taken over. */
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
    // A run that failed before it wrote its prompt leaves the previous turn last
    // in the transcript; its own error is the only reply that is about this turn.
    if (!reply && run.outcome === 'failed' && run.error) reply = `The turn ended with an error: ${clip(run.error, ORCHESTRATION_LIMITS.questionText)}`
    if (!reply) {
      const ending = await this.runtime.turnEnding(run.provider, run.sessionId, run.projectScope).catch((): TurnEnding => ({}))
      // A turn that failed with nothing to say reports why, so the parent can act on it.
      reply = ending.reply?.trim() || (run.outcome !== 'completed' && ending.error ? `The turn ended with an error: ${clip(ending.error, ORCHESTRATION_LIMITS.questionText)}` : undefined)
    }
    const pullRequest = await this.pullRequestFor(run)
    const taskId = await this.runtime.taskIdFor(run.sessionId).catch(() => undefined)
    const open = exchanges.filter((exchange) => isOpenExchange(exchange) && !exchange.revising)
    for (const exchange of open) finishOutputs(exchange, run.gitContext?.branch ?? undefined, pullRequest)
    // One run that answers several messages from one sender is one report: the
    // first message carries it and names the others, which settle under it.
    for (const sender of new Set(open.map((exchange) => exchange.senderSessionId))) {
      const [first, ...others] = open.filter((exchange) => exchange.senderSessionId === sender)
      for (const other of others) this.settle(other, run.outcome, reply ?? '', { run, taskId, reportedBy: first!.exchangeId })
      this.settle(first!, run.outcome, reply ?? '', { run, taskId, alsoMessageIds: others.map((other) => other.exchangeId) })
    }
  }

  /** The pull request opened from the run's branch, when it works on one. */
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
