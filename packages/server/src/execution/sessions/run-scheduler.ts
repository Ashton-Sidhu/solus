import { checkTargetDelivery, markTargetDelivery } from '../automations/target-delivery'
import { organizationOfSession } from '../../data/sessions/session-records'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import type { RunLedger } from '../../data/sessions/run-ledger'
import { SessionRequestQueue, type QueuedRequest } from './session-request-queue'
import { sessionQueueMutationSchema, type SessionQueueMutation, type SessionQueueSnapshot } from '@solus/contracts/session-queue'
import { createLogger } from '../../logger'
import type { AgentTool } from '../agents/tools/agent-tool'
import { solusToolbox } from '../agents/tools/solus-toolbox'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import type { BackendSession, PromptOptions, NormalizedEvent, IpcContext, QueuedPromptSnapshot, QueuedPromptReason, SessionRunInput } from '@solus/contracts/types'
import { isSessionBusyStatus, isSteerableStatus } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import type { ActivityKind } from '@solus/contracts/activity'
import { sameUser } from '@solus/contracts/user'
import type { SessionRuntime, SessionRunRequest, SessionRunLifecycle } from '../session-runtime'
import { hasOpenBackgroundQuery, type BackgroundTasks } from './background-work'

const log = createLogger('SessionRuntime', 'run-scheduler.ts')

const MAX_QUEUE_DEPTH = 32

function sameAgentSender(left: PromptOptions, right: PromptOptions): boolean {
  if (right.promptSource !== 'agent' || right.via) return false
  if (left.linkedSender || right.linkedSender) {
    return left.linkedSender?.hostId === right.linkedSender?.hostId && left.linkedSender?.sessionId === right.linkedSender?.sessionId
  }
  const sender = left.sender?.kind === 'agent' ? left.sender.sessionId : undefined
  return sender === (right.sender?.kind === 'agent' ? right.sender.sessionId : undefined)
}

export class RunScheduler {
  readonly requestQueue: SessionRequestQueue
  private readonly reservedQueueEntries = new Set<string>()

  constructor(private readonly rt: SessionRuntime, runLedger: RunLedger | undefined) {
    this.requestQueue = new SessionRequestQueue(runLedger)
  }

  queuedExchanges(): Array<{ sessionId: string; queueId: string; exchangeIds: string[]; reportExchangeIds: string[]; started: boolean }> {
    return [...this.requestQueue.values()].flatMap((entries) => entries.map((entry) => ({
      sessionId: entry.sessionId, queueId: entry.queueId, exchangeIds: entry.run.exchangeIds ?? [],
      reportExchangeIds: entry.run.reportExchangeIds ?? [], started: !!entry.started,
    })))
  }

  shouldSteer(request: SessionRunRequest): boolean {
    if (!request.automaticDelivery) return request.options.delivery !== 'queue'
    if (request.options.prompt.trimStart().startsWith('/')) return false
    return !this.requestQueue.hasPromptMatching(request.sessionId, (queued) => sameAgentSender(request.options, queued))
  }

  private automationBlocked(sessionId: string): boolean {
    return this.rt.workspaceMoves.has(sessionId) || this.rt.isShuttingDown
      || this.rt.restarts.restartRuns?.get(sessionId)?.state === 'delivering'
      || this.rt.inputRequests.pendingInputEventsForSession(sessionId).length > 0
      || !!this.rt.backgroundTasks.userAction(sessionId)
  }

  canSteerAutomation(run: SessionRunRequest, session: BackendSession): boolean {
    const { sessionId, input } = run
    const queue = this.requestQueue.get(sessionId)
    return session.status === 'running' && !session.hasPendingInput && !session.handoffFrom
      && (session.backendId === 'codex' || session.backendId === 'claude-code')
      && input.provider === session.backendId && usesActiveModel(input, session.runInput)
      && input.permissionMode === session.runInput?.permissionMode
      && this.rt.sharesRunSeat(sessionId, run.actor) && !this.rt.statuses.isStoppingProviderRun(sessionId)
      && !this.automationBlocked(sessionId)
      && !!queue && queue[0]?.reason !== 'rate_limit' && queue[0]?.run.runId === run.runId && !queue.some((item) => item.held && item.run.runId !== run.runId)
  }

  async deliverAutomation(entry: QueuedRequest): Promise<void> {
    const { sessionId, run } = entry
    if (entry.held || this.requestQueue.get(sessionId)?.[0] !== entry) return
    const active = this.rt.activeSessions.get(sessionId)
    if (run.options.delivery === 'steer' && run.actor && active && this.canSteerAutomation(run, active)) {
      try {
        await this.changeSessionQueue(sessionId, { kind: 'steer', queueId: entry.queueId, revision: entry.revision ?? 0 }, run.actor)
      } catch (error) {
        log.info('automation_steer_deferred', { sessionId, queueId: entry.queueId, error: String(error) })
      }
    }
    if (!entry.held && this.requestQueue.get(sessionId)?.[0] === entry) this.processQueueForSession(sessionId)
  }

  hasQueuedPrompt(sessionId: string, queueId: string): boolean {
    return this.requestQueue.get(sessionId)?.some((request) => request.queueId === queueId) ?? false
  }

  replaceQueuedPrompt(sessionId: string, queueId: string, text: string, reportExchangeIds?: string[], exchangeIds?: string[]): boolean {
    return this.editQueued(sessionId, queueId, text, undefined, { reportExchangeIds, exchangeIds })
  }

  enqueueRequest(
    run: SessionRunRequest,
    metadata: {
      reason: QueuedPromptReason
      sessionId: string
      deviceId?: string
      sourceSessionId?: string
      rateLimitSessionId?: string
      releaseAt?: number
      rateLimitType?: string
      position?: 'first' | 'last'
    },
  ): SessionRunLifecycle {
    const requestedInput = { ...run.input }
    const { options } = run
    const queueKey = metadata.sessionId

    let totalDepth = 0
    for (const q of this.requestQueue.values()) totalDepth += q.length
    if (totalDepth >= MAX_QUEUE_DEPTH) {
      throw new Error('Request queue full — back-pressure')
    }

    const queueId = crypto.randomUUID()
    const enqueuedAt = Date.now()
    const prompt = options.displayPrompt ?? options.prompt
    log.info('request_queued', { sessionId: queueKey, reason: metadata.reason, depth: totalDepth + 1 })
    const queuedEvent: Extract<NormalizedEvent, { type: 'prompt_queued' }> = {
      type: 'prompt_queued',
      text: prompt,
      queueId,
      enqueuedAt,
      reason: metadata.reason,
      releaseAt: metadata.releaseAt,
      rateLimitType: metadata.rateLimitType,
      images: options.imageAttachments,
      imageRefs: options.imageAttachmentRefs,
      clientPromptId: options.clientPromptId,
    }
    if (options.via) queuedEvent.via = options.via
    if (options.sender) queuedEvent.sender = options.sender
    if (run.actor?.user) queuedEvent.author = run.actor.user
    if (options.suggestedBy) queuedEvent.suggestedBy = options.suggestedBy

    let resolveDone!: () => void
    let rejectDone!: (reason: Error) => void
    const queuedDone = new Promise<void>((resolve, reject) => {
      resolveDone = resolve
      rejectDone = reject
    })
    this.requestQueue.enqueue({
      queueId,
      prompt,
      sessionId: queueKey,
      deviceId: metadata.deviceId,
      run,
      requestedInput,
      reason: metadata.reason,
      sourceSessionId: metadata.sourceSessionId,
      rateLimitSessionId: metadata.rateLimitSessionId,
      releaseAt: metadata.releaseAt,
      rateLimitType: metadata.rateLimitType,
      resolve: resolveDone,
      reject: rejectDone,
      enqueuedAt,
    }, metadata.position)

    this.rt.publish(queueKey, queuedEvent)
    this.publishQueue(queueKey)
    const queuedExchanges = this.rt.runExchanges(run)
    if (queuedExchanges) this.rt.orchestration?.received.runQueued(queuedExchanges)

    const done = queuedDone.then(() => ({}))
    void done.catch(() => {})
    const lifecycle: SessionRunLifecycle = {
      agentSessionId: Promise.resolve({ agentSessionId: queueKey }),
      done,
      cancel: () => { this.cancelQueued(queueKey, queueId) },
      disposition: 'queued',
      queueId,
    }
    if (metadata.reason === 'rate_limit') {
      lifecycle.rateLimitHold = {}
      if (metadata.releaseAt !== undefined) lifecycle.rateLimitHold.resetsAt = metadata.releaseAt * 1000
      if (metadata.rateLimitType) lifecycle.rateLimitHold.limitType = metadata.rateLimitType
    }
    return lifecycle
  }

  drainQueue(sessionId: string): void {
    const reason = new Error('Interrupted')
    const queue = this.requestQueue.get(sessionId)
    if (!queue) return
    for (let i = queue.length - 1; i >= 0; i--) {
      const req = queue[i]
      this.requestQueue.remove(sessionId, req.queueId)
      this.rt.cancelRunExchanges(req.run)
      req.reject(reason)
      this.rt.publish(req.sessionId, { type: 'prompt_dequeued', queueId: req.queueId })
      if (req.rateLimitSessionId) this.rt.rateLimitPark.cleanupRateLimitTimerIfUnused(req.rateLimitSessionId)
      log.info('queued_request_drained', { queueId: req.queueId, sessionId })
    }
    this.requestQueue.save(sessionId)
  }

  sessionQueue(ctx: IpcContext): SessionQueueSnapshot {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    if (!sessionId) throw new Error('A session is required to read its queue.')
    return this.queueSnapshot(sessionId)
  }

  publishQueue(sessionId: string): void {
    this.rt.publish(sessionId, { type: 'session_queue', ...this.queueSnapshot(sessionId) })
  }

  async sessionQueueChange(ctx: IpcContext, input: SessionQueueMutation, actor: Actor): Promise<SessionQueueSnapshot> {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    if (!sessionId) throw new Error('A session is required to change its queue.')
    return this.changeSessionQueue(sessionId, sessionQueueMutationSchema.parse(input), actor)
  }

  async changeSessionQueue(sessionId: string, mutation: SessionQueueMutation, actor: Actor): Promise<SessionQueueSnapshot> {
    if (mutation.kind === 'resume') {
      const entries = this.requestQueue.get(sessionId) ?? []
      if (entries.some((entry) => this.reservedQueueEntries.has(entry.queueId))) throw new Error('A queue change is still being applied. Try Resume after it finishes.')
      const resumable = entries.filter((entry) => {
        if (!entry.held) return false
        const author = entry.run.actor?.user ?? entry.author
        return author ? !!actor.user && sameUser(author.id, actor.user.id) : ['owner', 'system'].includes(actor.principal.kind)
      })
      if (!resumable.length && entries.some((entry) => entry.held)) throw new Error('Each author must resume their own queued work.')
      for (const entry of resumable) {
        entry.held = false
        entry.error = undefined
        entry.run.actor = actor
        entry.revision = (entry.revision ?? 0) + 1
      }
      this.requestQueue.save(sessionId)
      this.processQueueForSession(sessionId)
    } else {
      const policy = mutation.kind === 'edit' && mutation.selection
        ? hostPolicies().forWork(await organizationOfSession(sessionId))
        : undefined
      const entry = this.requestQueue.get(sessionId)?.find((item) => item.queueId === mutation.queueId)
      if (!entry || (entry.revision ?? 0) !== mutation.revision) {
        throw new Error('This queue entry changed or started. Refresh the queue before editing it.')
      }
      if (this.reservedQueueEntries.has(entry.queueId)) throw new Error('This queue entry is being delivered. Wait for the provider to answer.')
      await this.changeQueueEntry(entry, mutation, actor, policy)
    }
    this.publishQueue(sessionId)
    return this.queueSnapshot(sessionId)
  }

  queueSnapshot(sessionId: string): SessionQueueSnapshot {
    return { held: !!this.requestQueue.get(sessionId)?.some((entry) => entry.held), entries: this.queuedPromptsForSession(sessionId) }
  }

  private async changeQueueEntry(entry: QueuedRequest,
    mutation: Exclude<SessionQueueMutation, { kind: 'resume' }>, actor: Actor, policy?: WorkPolicy): Promise<void> {
    if (mutation.kind === 'remove') {
      this.cancelQueued(entry.sessionId, entry.queueId, actor)
      this.processQueueForSession(entry.sessionId)
    } else if (mutation.kind === 'move') {
      this.requestQueue.move(entry.sessionId, entry.queueId, mutation.beforeQueueId)
      this.rebindQueue(entry.sessionId)
    } else if (mutation.kind === 'edit') {
      this.requestQueue.edit(entry, mutation, undefined, this.defaultModelForEdit(entry, mutation, policy))
      this.recordHeldPromptChange(entry, actor, 'edited')
    } else {
      await this.promoteQueued(entry, actor)
    }
  }

  private async promoteQueued(entry: QueuedRequest, actor: Actor): Promise<void> {
    const active = this.steerDestination(entry, actor)
    entry.held = true
    entry.revision = (entry.revision ?? 0) + 1
    this.requestQueue.save(entry.sessionId)
    this.publishQueue(entry.sessionId)
    this.reservedQueueEntries.add(entry.queueId)
    let accepted: SessionRunLifecycle | null = null
    try {
      accepted = await this.rt.launcher.steerActiveTurn({ ...entry.run, actor, options: { ...entry.run.options, delivery: 'steer' } }, active.agentSessionId, active.session)
      if (!accepted) {
        entry.held = false
        throw new Error('The turn ended before steering was accepted. The prompt remains queued.')
      }
    } catch (error) {
      if (!entry.run.automationId) entry.held = false
      else if (entry.held) entry.error = 'Delivery is uncertain. Check the session before resuming.'
      this.requestQueue.save(entry.sessionId)
      this.publishQueue(entry.sessionId)
      throw error
    } finally { this.reservedQueueEntries.delete(entry.queueId) }
    this.requestQueue.remove(entry.sessionId, entry.queueId)
    this.rt.publish(entry.sessionId, { type: 'prompt_dequeued', queueId: entry.queueId })
    if (entry.run.automationId) entry.resolve()
    else void accepted.done.then(() => entry.resolve(), (error) => entry.reject(error))
  }

  private steerDestination(entry: QueuedRequest, actor: Actor) {
    if (entry.held) throw new Error('Resume the queue before steering a prompt.')
    if (entry.run.automationId) checkTargetDelivery(this.rt, { ...entry.run, actor })
    const active = this.rt.activeSessions.get(entry.sessionId)
    if (!active?.agentSessionId || !isSteerableStatus(active.status)) throw new Error('There is no active turn to steer.')
    if (entry.run.input.provider !== active.backendId) throw new Error('A prompt cannot steer across a queued provider switch.')
    if (entry.hasEditedModel && !usesActiveModel(entry.run.input, active.runInput)) {
      throw new Error('This prompt has different model settings. It can run after the active turn.')
    }
    const author = entry.run.actor?.user ?? entry.author
    if (author && (!actor.user || !sameUser(author.id, actor.user.id))) throw new Error('Only its author can promote a prompt to steering.')
    if (!this.rt.sharesRunSeat(entry.sessionId, actor)) throw new Error('This turn runs on another person\'s login. The prompt runs after it, on yours.')
    return { session: active, agentSessionId: active.agentSessionId }
  }

  private defaultModelForEdit(entry: QueuedRequest, mutation: Extract<SessionQueueMutation, { kind: 'edit' }>, policy: WorkPolicy | undefined): string | undefined {
    if (!mutation.selection) return undefined
    if (!policy) throw new Error('A model edit requires the session policy.')
    const { provider, modelConfig } = mutation.selection
    if (modelConfig.modelId === 'auto') throw new Error('Choose a specific model for this queued prompt.')
    const metadata = this.rt.backendFor(provider).metadata
    enforce(policy.runDenial({ provider, model: modelConfig.modelId ?? metadata.defaultModel, mode: entry.run.input.permissionMode }))
    if (metadata.available === false) throw new Error(metadata.unavailableReason ?? 'This provider is unavailable on the host.')
    return metadata.defaultModel
  }

  private rebindQueue(sessionId: string): void {
    const active = this.rt.activeSessions.get(sessionId)
    const first = this.requestQueue.get(sessionId)?.[0]
    const lineage = resolveSessionLineageById(sessionId)?.active
    const provider = active?.backendId ?? lineage?.provider
    const current = active?.runInput ?? (first && first.run.input.provider === provider ? first.run.input : first?.requestedInput ?? first?.run.input)
    if (current) this.requestQueue.rebind(sessionId, { ...current, provider: provider ?? current.provider,
      agentSessionId: active?.agentSessionId ?? lineage?.providerSessionId ?? current.agentSessionId })
  }

  cancelQueuedPrompt(ctx: IpcContext, queueId: string, actor: Actor): boolean {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    if (!sessionId) return false
    return this.cancelQueued(sessionId, queueId, actor)
  }

  cancelQueued(sessionId: string, queueId: string, actor?: Actor): boolean {
    const queue = this.requestQueue.get(sessionId)
    if (!queue) return false
    const idx = queue.findIndex((r) => r.queueId === queueId)
    if (idx === -1 || this.reservedQueueEntries.has(queueId)) return false
    this.rt.cancelRunExchanges(queue[idx]!.run)
    const req = this.requestQueue.remove(sessionId, queueId)!
    this.rebindQueue(sessionId)
    req.reject(new Error('Cancelled by user'))
    this.rt.publish(req.sessionId, { type: 'prompt_dequeued', queueId: req.queueId })
    this.recordHeldPromptChange(req, actor, 'removed')
    if (req.rateLimitSessionId) this.rt.rateLimitPark.cleanupRateLimitTimerIfUnused(req.rateLimitSessionId)
    this.requestQueue.save(sessionId)
    this.publishQueue(sessionId)
    log.info('queued_request_cancelled', { queueId, sessionId })
    return true
  }

  editQueuedPrompt(ctx: IpcContext, queueId: string, text: string, actor: Actor): boolean {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    return sessionId ? this.editQueued(sessionId, queueId, text, actor) : false
  }

  private editQueued(sessionId: string, queueId: string, text: string, actor?: Actor, reports?: { reportExchangeIds?: string[]; exchangeIds?: string[] }): boolean {
    const trimmed = text.trim()
    if (!trimmed) return false
    const req = this.requestQueue.get(sessionId)?.find((r) => r.queueId === queueId)
    if (!req) return false

    if (this.reservedQueueEntries.has(req.queueId)) return false
    this.requestQueue.edit(req, { kind: 'edit', queueId, revision: req.revision ?? 0, text: trimmed }, reports)
    this.rt.publish(req.sessionId, { type: 'prompt_queue_updated', queueId, text: trimmed })
    this.recordHeldPromptChange(req, actor, 'edited')
    this.publishQueue(sessionId)
    log.info('queued_request_edited', { queueId, sessionId })
    return true
  }

  private recordHeldPromptChange(req: QueuedRequest, actor: Actor | undefined, change: 'removed' | 'edited'): void {
    const by = actor?.user
    const author = req.run.actor?.user ?? undefined
    if (!actor || !by || (author && sameUser(by.id, author.id))) return
    const kind: ActivityKind = author
      ? { kind: 'queued_prompt_changed', queueId: req.queueId, change, author }
      : { kind: 'queued_prompt_changed', queueId: req.queueId, change }
    void this.rt.recordActivity({ kind: 'session', id: req.sessionId }, actor, kind)
  }

  hasReadyQueuedRequest(sessionId: string): boolean {
    const next = this.requestQueue.get(sessionId)?.[0]
    return !!next && this.isQueuedRequestReady(next)
  }

  waitsForOpenBackground(request: SessionRunRequest, session: BackendSession): boolean {
    const { agentSessionId, backendId, sessionId } = session
    if (!agentSessionId || !hasOpenBackgroundQuery(session, this.rt.backgroundTasks) || this.rt.launcher.mayJoinTurn(request, session)) return false
    return this.rt.backendFor(backendId).isSessionRunning(agentSessionId)
      || (!this.rt.runResources.mayJoin(request, false) && this.rt.backgroundTasks.ofThread(sessionId, agentSessionId).length > 0)
  }

  private isQueuedRequestReady(req: QueuedRequest): boolean {
    if (req.held) return false
    if (this.rt.statuses.isStoppingProviderRun(req.sessionId)) return false
    if (this.rt.turns.stoppable(req.sessionId)?.phase.phase === 'starting') return false
    const session = this.rt.activeSessions.get(req.sessionId)
    if (session?.agentSessionId && session.backendId === req.run.input.provider
      && req.hasEditedModel && hasOpenBackgroundQuery(session, this.rt.backgroundTasks) && !usesActiveModel(req.run.input, session.runInput)
      && this.rt.backendFor(session.backendId).isSessionRunning(session.agentSessionId)) return false
    if (session && this.waitsForOpenBackground(req.run, session)) return false
    if (req.run.automationId && (this.automationBlocked(req.sessionId)
      || (session && hasOpenBackgroundQuery(session, this.rt.backgroundTasks)))) return false
    return req.reason !== 'rate_limit' || this.rateLimitReleased(req)
  }

  private rateLimitReleased(req: QueuedRequest): boolean {
    if (!req.rateLimitSessionId) return true
    const event = this.rt.rateLimitPark.rateLimits.current(req.rateLimitSessionId, Date.now() / 1000)
    if (!event) return true
    if (event.resetsAt === null) return false
    return event.resetsAt * 1000 <= Date.now()
  }

  private validateTarget(entry: QueuedRequest): boolean {
    try {
      checkTargetDelivery(this.rt, entry.run)
      entry.run.tools = this.rt.dispatch.unattendedTools(true)
      return true
    } catch (error) {
      this.requestQueue.remove(entry.sessionId, entry.queueId)
      entry.reject(error instanceof Error ? error : new Error(String(error)))
      this.rt.publish(entry.sessionId, { type: 'prompt_dequeued', queueId: entry.queueId })
      this.publishQueue(entry.sessionId)
      return false
    }
  }

  processQueueForSession(sessionId: string): boolean {
    if (this.rt.isShuttingDown) return false
    const queue = sessionId ? this.requestQueue.get(sessionId) : undefined
    if (!queue?.length) return false
    const resident = this.rt.activeSessions.get(sessionId)
    if (resident && isSessionBusyStatus(resident.status) && resident.status !== 'background') return false

    const req = queue[0]
    if (!this.isQueuedRequestReady(req)) return false

    if (req.run.automationId && !this.validateTarget(req)) return this.processQueueForSession(sessionId)
    try { this.requestQueue.claim(sessionId) } catch (error) {
      req.held = true
      req.error = `The host could not save the delivery receipt: ${error instanceof Error ? error.message : String(error)}`
      req.revision = (req.revision ?? 0) + 1
      this.publishQueue(sessionId)
      log.error('queue_receipt_save_failed', { sessionId, queueId: req.queueId, error: String(error) })
      return false
    }
    log.info('queued_request_processing', { queueId: req.queueId })

    this.rt.publish(req.sessionId, { type: 'prompt_dequeued', queueId: req.queueId })

    if (req.run.automationId) markTargetDelivery(req.run, false)
    this.startClaimedRequest(req)
    return true
  }

  private startClaimedRequest(req: QueuedRequest): void {
    const sessionId = req.sessionId
    const reqInput = req.run.input
    const dispatchSession = this.rt.activeSessions.get(req.sessionId)
    const freshProvider = reqInput.provider
    const input: SessionRunInput = {
      ...reqInput,
      provider: freshProvider,
      agentSessionId: dispatchSession?.backendId === freshProvider ? dispatchSession.agentSessionId : reqInput.agentSessionId,
    }

    const run: SessionRunRequest = {
      ...req.run,
      input,
      target: { kind: 'session', sessionId: req.sessionId },
      sessionId: req.sessionId,
      servedQueueId: req.queueId,
      servedEnqueuedAt: req.enqueuedAt,
      tools: req.run.automationId || req.run.tools.length ? req.run.tools : Object.values(solusToolbox).flatMap((group) => Object.values(group)) as AgentTool[],
      options: { ...req.run.options, promptSource: req.run.automationId ? 'automation' : 'queued' },
    }
    const attempt = req.attempt
    const backgroundThreadId = dispatchSession && queuedBackgroundThread(req, dispatchSession, this.rt.backgroundTasks)
    const lifecycle = dispatchSession && backgroundThreadId
      ? this.rt.launcher.steerActiveTurn(run, backgroundThreadId, dispatchSession)
        .then((steered) => steered ?? this.rt.launcher.startRunLifecycle(run))
      : this.rt.launcher.startRunLifecycle(run)
    lifecycle
      .then((lifecycle) => {
        if (req.run.automationId) {
          void lifecycle.agentSessionId.catch(() => {})
          if (attempt === req.attempt) req.cancelTurn = lifecycle.cancel
        }
        return lifecycle.done
      })
      .then(() => {
        if (attempt !== req.attempt) return
        this.requestQueue.settle(req)
        req.resolve()
        this.publishQueue(sessionId)
      })
      .catch((error) => {
        if (attempt !== req.attempt) return
        const failedTurn = req.run.automationId && req.cancelTurn
        req.cancelTurn = undefined
        try { this.requestQueue.settle(req, failedTurn ? undefined : error instanceof Error ? error.message : String(error)) } catch (saveError) {
          this.requestQueue.holdUncertain(req, `The host could not save the result. Check its history before resuming: ${String(saveError)}`)
          log.error('queue_settlement_save_failed', { sessionId, queueId: req.queueId, error: String(saveError) })
        }
        if (req.run.automationId && this.hasQueuedPrompt(sessionId, req.queueId)) markTargetDelivery(req.run, true)
        else req.reject(error)
        this.publishQueue(sessionId)
      })
  }

  queuedPromptsForSession(sessionId: string): QueuedPromptSnapshot[] {
    const queue = this.requestQueue.get(sessionId) ?? []
    return queue
      .filter((entry) => entry.run.options.via !== 'session-report' && entry.run.options.via !== 'question-answer')
      .map((r) => ({
        queueId: r.queueId,
        revision: r.revision ?? 0, held: r.held, error: r.error,
        provider: r.run.input.provider,
        modelConfig: { modelId: r.run.input.preferredModel, reasoningEffort: r.run.input.reasoningEffort, contextWindow: r.run.input.contextWindow, fastMode: r.run.input.fastMode },
        attachments: r.run.options.queueAttachments,
        composer: r.run.options.queueComposer,
        clientPromptId: r.run.options.clientPromptId,
        text: r.prompt,
        enqueuedAt: r.enqueuedAt,
        reason: r.reason,
        releaseAt: r.releaseAt,
        rateLimitType: r.rateLimitType,
        images: r.run.options.imageAttachments,
        imageRefs: r.run.options.imageAttachmentRefs,
        author: r.run.actor?.user ?? r.author,
        sender: r.run.options.sender,
        suggestedBy: r.run.options.suggestedBy,
      }))
  }
}

function usesActiveModel(input: SessionRunInput, active: SessionRunInput | undefined): boolean {
  return !!active && input.model === active.model && input.reasoningEffort === active.reasoningEffort
    && input.contextWindow === active.contextWindow && input.fastMode === active.fastMode
}

function queuedBackgroundThread(entry: QueuedRequest, session: BackendSession, tasks: BackgroundTasks): string | null {
  if (!hasOpenBackgroundQuery(session, tasks) || session.backendId !== entry.run.input.provider) return null
  if (entry.hasEditedModel && !usesActiveModel(entry.run.input, session.runInput)) return null
  return session.agentSessionId
}
