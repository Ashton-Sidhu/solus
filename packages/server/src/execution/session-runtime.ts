import { prepareProviderRun } from './seats/provider-runtime'
import type { KeptFolders } from './projects/kept-folders'
import { SessionPermissionStore } from '../data/sessions/session-permission-store'
import { RunLedger } from '../data/sessions/run-ledger'
import { EventEmitter } from 'events'
import { join } from 'path'
import { createLogger } from '../logger'
import { CheckoutService } from '../git/checkout-service'
import { AgentRunner, type AgentRun, type AgentRunRequest, type AgentRunSessionState } from './agents/agent-runner'
import type { AgentTool } from './agents/tools/agent-tool'
import { runInputFromContext } from './agents/run-input'
import { isAuthFailureMessage } from './agents/auth-failure'
import { actingPreferences } from './person-settings'
import { buildHandoff } from './agents/session-handoff'
import { isWindowClosed } from './rate-limits'
import { UsageLimitsStore } from '../usage/usage-store'
import { AttentionService } from '../attention/attention-service'
import { prepareSessionTask } from '../data/tasks/session-task'
import { recordSessionExecutionPreferences } from '../data/sessions/session-states'
import { ResponseTextBuffer } from './sessions/response-text-buffer'
import { SessionActivity } from './sessions/session-activity'
import { AppModelContexts } from './sessions/app-model-contexts'
import { inheritedOrganizationOf, parentSessionIdOf, recordSessionSettings } from './sessions/session-settings'
import { LOCAL_ORGANIZATION_ID } from '../admission/principal'
import { organizationOfSession } from '../data/sessions/session-records'
import { inheritSessionOrganization } from './sessions/turn-organization'
import { getIndexedSession } from '../db/session-indexer'
import { cancelProvisionalSessionHandoff, resolveSessionLineageById, sessionIdOfThread } from '../data/sessions/session-lineage'
import { type RunExchanges, type SessionOrchestrator } from './orchestration/session-orchestrator'
import type { SessionExchanges } from './orchestration/session-exchanges'
import type { SessionChildColumns } from '../data/sessions/session-delegations'
import type { RateLimitHold } from './orchestration/session-orders'
import { ClaudeGoalStore } from '../data/sessions/claude-goal-store'
import { AntigravityGoals } from './sessions/antigravity-goals'
import { GoalHolds } from './sessions/goal-holds'
import type { AgentBackend, RunHandle } from './agents/agent-backend'
import type { AgentId, AgentMetadata, BackendSession, NormalizedEvent, IpcContext, PromptOptions, SessionRunInput, SessionStarter, AcceptPlanRequest, AcceptPlanResult } from '@solus/contracts/types'
import { isSessionBusyStatus, isSteerableStatus, projectScopeOf } from '@solus/contracts/types'
import { activityLeases } from './activity-leases'
import { SessionEmitter } from './observability/session-emitter'
import { isSeatProvider, seatKey, type SeatStore, type TurnSeat } from './seats/seat-manager'
import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { attributionOf, HOST_ACTOR, seatFor, type Actor, type AgentVia } from '../admission/actor'
import type { Activity, ActivityKind, ActivitySubject } from '@solus/contracts/activity'
import { appendActivity, newActivity } from '../data/activity/activity'
import { RunScheduler } from './sessions/run-scheduler'
import { RateLimitPark } from './sessions/rate-limit-park'
import { RestartRecovery } from './sessions/restart-recovery'
import { SessionStatuses } from './sessions/session-statuses'
import { ProviderEvents } from './sessions/provider-events'
import { InputRequests } from './sessions/input-requests'
import { RunLauncher } from './sessions/run-launcher'
import type { ProjectCopyRun, RepositoryRun } from './sessions/dispatch-repository'
import { SessionWatchers } from './sessions/session-watchers'
import { SessionHistory } from './sessions/session-history'
import { ProviderHandoffs } from './sessions/provider-handoffs'
import { SessionCheckouts } from './sessions/session-checkouts'
import { SessionFolders } from './sessions/session-folders'
import { SessionTaskFolders } from './sessions/session-task-folders'
import type { WorktreeStarts } from '../git/task-folders'
import { RunFollowers } from './service-runs/run-followers'
import { RunResources } from './service-runs/run-resources'
import { ServiceTurns } from './service-runs/service-turns'
import { PromptDispatch } from './sessions/prompt-dispatch'
import { BackgroundTasks, hasOpenBackgroundQuery, type TrackedTask } from './sessions/background-work'
import { Turns } from './sessions/turns'
import type { SessionContinuations } from './sessions/session-continuations'
import type { SessionArchiveWriter } from '../sync/sessions/session-archive-writer'
import type { SessionSync } from './sessions/session-sync'

const log = createLogger('SessionRuntime', 'session-runtime.ts')

const TURN_LOG_MAX_EVENTS = 2000

function isTurnPrompt(event: NormalizedEvent): boolean {
  return event.type === 'user_message' && event.delivery !== 'steer'
}

type OrchestrationHooks = Pick<SessionOrchestrator,
  | 'reportsAccepted' | 'reportsDisposed' | 'isWaitingForAgents' | 'cancelSentBy' | 'senderTurnEnded'
  | 'childrenAtWork' | 'stopChildren' | 'delegatedRequestOf' | 'standingOf' | 'userActionChanged'> & {
  received: Pick<SessionExchanges,
    | 'runQueued' | 'runStarted' | 'runRateLimited' | 'runSettled' | 'runCancelled' | 'sessionStarted'
    | 'inputRequested' | 'inputResolved' | 'questionAsked' | 'questionClosed' | 'runEvent' | 'targetStopped' | 'backgroundExchangeIds' | 'backgroundEnded'>
}

export interface SessionRunLifecycle {
  agentSessionId: Promise<{ agentSessionId: string; taskId?: string }>
  done: Promise<{ output?: string }>
  cancel: () => void
  disposition: 'started' | 'steered' | 'queued'
  queueId?: string
  rateLimitHold?: RateLimitHold
}

export type DispatchTarget =
  | { kind: 'new-session' }
  | { kind: 'session'; sessionId: string }

export interface SessionRunRequest {
  automationId?: string
  automaticDelivery?: boolean
  target: DispatchTarget
  input: SessionRunInput
  options: PromptOptions
  tools: AgentTool[]
  sessionId: string
  sourceClientId?: string
  writtenByPerson?: boolean
  servedQueueId?: string
  servedEnqueuedAt?: number
  runId?: string
  exchangeIds?: string[]
  reportExchangeIds?: string[]
  delegation?: { parentSessionId: string; messageId: string; createdAt: number }
  place?: SessionChildColumns
  startedBy?: SessionStarter
  title?: string
  actor?: Actor
  repository?: RepositoryRun
  deviceId?: string
  projectCopy?: ProjectCopyRun
  worktreeStarts?: WorktreeStarts
  beforeStart?: () => Promise<void>
}

interface SessionRuntimeOptions {
  buildHandoff?: typeof buildHandoff
  prepareSessionTask?: typeof prepareSessionTask
  queueDirectory?: string
  temporaryPlaces?: readonly string[]
}

export class SessionRuntime extends EventEmitter {
  activeSessions = new Map<string, BackendSession>()
  agentSessionToSession = new Map<string, string>()
  activeRunRequests = new Map<string, SessionRunRequest>()
  readonly serviceTurns = new ServiceTurns()
  readonly runResources = new RunResources()
  readonly runFollowers = new RunFollowers((sessionId) =>
    this.activeRunRequests.get(sessionId)?.exchangeIds ?? this.orchestration?.received.backgroundExchangeIds(sessionId) ?? [])
  private readonly sessionActors = new Map<string, Actor>()

  rememberSessionActor(sessionId: string, actor: Actor | undefined): void {
    if (actor) this.sessionActors.set(sessionId, actor)
    else this.sessionActors.delete(sessionId)
  }

  actorOfSession(sessionId: string): Actor | undefined {
    return this.activeRunRequests.get(sessionId)?.actor ?? this.sessionActors.get(sessionId)
  }

  assertDecidesPlan(callerSessionId: string, targetSessionId: string, actor: Actor): void {
    const seatSessionId = this.activeSessions.has(targetSessionId) ? targetSessionId : callerSessionId
    if (!this.sharesRunSeat(seatSessionId, actor)) throw new Error('This turn runs on another person\'s login. Only that person can answer it.')
  }

  sharesRunSeat(sessionId: string, actor: Actor | undefined): boolean {
    const running = this.actorOfSession(sessionId)
    return seatKey(running ? seatFor(running) : HOST_LOGIN_SEAT) === seatKey(actor ? seatFor(actor) : HOST_LOGIN_SEAT)
  }
  turnLog = new Map<string, NormalizedEvent[]>()
  private readonly turnEpochs = new WeakMap<NormalizedEvent[], string>()
  private readonly eventCursors = new WeakMap<NormalizedEvent, string>()
  private readonly trimmedLogs = new WeakSet<NormalizedEvent[]>()
  private readonly promptTimes = new WeakMap<NormalizedEvent, number>()
  private nextEvent = 0

  hasRun(sessionId: string): boolean {
    return this.activeSessions.has(sessionId) || this.activeRunRequests.has(sessionId) || this.launcher.pendingSetupControllers.has(sessionId)
  }

  runningTurnStartedAt(sessionId: string): number | undefined {
    if (!this.hasRun(sessionId)) return undefined
    const prompt = this.turnLog.get(sessionId)?.findLast(isTurnPrompt)
    return prompt && this.promptTimes.get(prompt)
  }

  promptTimeIn(events: readonly NormalizedEvent[]): number | undefined {
    const prompt = events.findLast(isTurnPrompt)
    return prompt && this.promptTimes.get(prompt)
  }

  eventCursor(event: NormalizedEvent): string | undefined {
    return this.eventCursors.get(event)
  }

  turnLogPosition(sessionId: string, afterEvent: string): number {
    const log = this.turnLog.get(sessionId)
    const epoch = log && this.turnEpochs.get(log)
    if (!log || !epoch || typeof afterEvent !== 'string' || !afterEvent.startsWith(epoch + '.')) return -1
    const position = log.findIndex(event => this.eventCursors.get(event) === afterEvent)
    // A trimmed log can miss events right after its first one, the prompt it keeps.
    return position === 0 && this.trimmedLogs.has(log) ? -1 : position
  }
  missingRunCounts = new Map<string, number>()

  readonly scheduler: RunScheduler
  readonly rateLimitPark = new RateLimitPark(this)
  readonly restarts: RestartRecovery
  readonly statuses = new SessionStatuses(this)
  readonly providerEvents = new ProviderEvents(this)
  readonly backgroundTasks = new BackgroundTasks((sessionId, event) => this.publish(sessionId, event), (sessionId) => {
    this.statuses.userActionChanged(sessionId)
    this.orchestration?.userActionChanged(sessionId)
  })
  readonly inputRequests = new InputRequests(this)
  readonly launcher = new RunLauncher(this)
  readonly turns = new Turns((sessionId, turn) => this.publish(sessionId, { type: 'turn_started', turnId: turn.id, startedAt: Date.now() }))
  readonly watchers = new SessionWatchers(this)
  readonly history = new SessionHistory(this)
  readonly handoffs: ProviderHandoffs
  readonly sessionCheckouts: SessionCheckouts
  readonly sessionFolders: SessionFolders
  readonly taskFolders: SessionTaskFolders
  readonly dispatch = new PromptDispatch(this)
  readonly appModelContexts = new AppModelContexts()

  readonly sessionPermissionModes: SessionPermissionStore
  isShuttingDown = false
  backends: Map<AgentId, AgentBackend>
  private agentRunner: AgentRunner
  private activeAgentRuns = new Set<AgentRun>()
  activeUnattendedAgentRuns = new Set<AgentRun>()
  readonly claudeGoals = new ClaudeGoalStore()
  readonly antigravityGoals = new AntigravityGoals()
  readonly goalHolds = new GoalHolds(this)
  readonly sessionEmitter = new SessionEmitter()
  readonly responseText = new ResponseTextBuffer()
  readonly activity = new SessionActivity((event) => this.emit('session-activity', event))
  readonly usageLimits = new UsageLimitsStore()
  orchestration: OrchestrationHooks | null = null
  mcpTaskHolds: ((sessionId: string) => boolean) | null = null
  sessionArchive: Pick<SessionArchiveWriter, 'turnEnded'> | null = null
  keptFolders: Pick<KeptFolders, 'turnStarted' | 'turnEnded'> | null = null
  sessionSync: SessionSync | null = null
  continuations: SessionContinuations | null = null
  readonly attention = new AttentionService()
  readonly checkouts = new CheckoutService(() => activityLeases.hasForegroundLease())
  readonly runLedger?: RunLedger
  readonly sessionTaskPreparer: typeof prepareSessionTask
  private seats: SeatStore | null = null

  constructor(backends: Map<AgentId, AgentBackend>, opts: SessionRuntimeOptions = {}) {
    super()
    this.runLedger = opts.queueDirectory ? new RunLedger() : undefined
    this.sessionPermissionModes = new SessionPermissionStore(opts.queueDirectory ? join(opts.queueDirectory, 'policies', 'permissions.json') : undefined)
    this.handoffs = new ProviderHandoffs(this, opts.buildHandoff ?? buildHandoff,
      opts.queueDirectory ? join(opts.queueDirectory, 'handoff-carry') : undefined)
    this.scheduler = new RunScheduler(this, this.runLedger)
    this.restarts = new RestartRecovery(this, this.runLedger)
    for (const saved of this.restarts.restartRuns?.list() ?? []) {
      if (saved.clientPromptId) this.dispatch.acceptedClientPromptIds.add(`${saved.sessionId}:${saved.clientPromptId}`)
    }
    this.backends = backends
    this.agentRunner = new AgentRunner(backends)
    this.sessionTaskPreparer = opts.prepareSessionTask ?? prepareSessionTask
    for (const backend of this.backends.values()) {
      this.providerEvents.wire(backend)
    }
    this.sessionCheckouts = new SessionCheckouts(this)
    this.sessionFolders = new SessionFolders(this, opts.temporaryPlaces)
    this.taskFolders = new SessionTaskFolders(this)
    for (const backend of this.backends.values()) {
      backend.useSessionFolders?.(this.sessionFolders)
      backend.useGoalHolds?.(this.goalHolds)
    }
  }

  isKnownSession(sessionId: string): boolean {
    return this.hasSession(sessionId) || getIndexedSession(sessionId) !== null
  }

  hasSession(sessionId: string): boolean {
    return this.activeSessions.has(sessionId) || this.watchers.watches.has(sessionId)
      || this.launcher.pendingSetupControllers.has(sessionId) || !!this.turns.stoppable(sessionId)
      || this.launcher.failedSetupPrompts.has(sessionId)
      || resolveSessionLineageById(sessionId) !== null
  }

  sessionOfThread(threadId: string): string | undefined {
    const live = this.agentSessionToSession.get(threadId)
    if (live) return live
    const lineaged = sessionIdOfThread(threadId)
    return lineaged !== threadId || resolveSessionLineageById(threadId) ? lineaged : undefined
  }

  agentSessionIdFor(sessionId: string): string | undefined {
    return this.activeSessions.get(sessionId)?.agentSessionId ?? undefined
  }

  async turnOrganization(sessionId: string): Promise<string | undefined> {
    const organizationId = await organizationOfSession(sessionId)
    return organizationId !== LOCAL_ORGANIZATION_ID ? organizationId : undefined
  }

  async settleRunOrganization(request: SessionRunRequest): Promise<void> {
    const forkSource = request.input.forked && request.input.agentSessionId ? await organizationOfSession(sessionIdOfThread(request.input.agentSessionId)) : undefined
    const ownOrganization = await this.turnOrganization(request.sessionId) ?? LOCAL_ORGANIZATION_ID
    const recordOrganization = [ownOrganization, forkSource]
      .find((candidate) => candidate !== undefined && candidate !== LOCAL_ORGANIZATION_ID) ?? LOCAL_ORGANIZATION_ID
    const originSessionId = recordOrganization !== LOCAL_ORGANIZATION_ID ? null
      : request.delegation?.parentSessionId ?? await parentSessionIdOf(request.sessionId)
    const organizationId = await inheritedOrganizationOf(request.sessionId, recordOrganization, originSessionId)
    if (organizationId !== LOCAL_ORGANIZATION_ID && ownOrganization === LOCAL_ORGANIZATION_ID) {
      await inheritSessionOrganization(request.sessionId, organizationId)
    }
    recordSessionSettings(request.sessionId, { organizationId, preferences: request.input.executionPreferences })
  }

  sessionTranscriptSource(sessionId: string): { provider: AgentId; agentSessionId: string; projectPath: string | undefined } | null {
    const session = this.activeSessions.get(sessionId)
    if (!session?.agentSessionId) return null
    return { provider: session.backendId, agentSessionId: session.agentSessionId, projectPath: session.runInput?.projectPath }
  }

  runAgent(request: AgentRunRequest, sessionState?: AgentRunSessionState): AgentRun {
    if (!sessionState && this.updateWorkCount === 0) this.assertNewWorkAllowed()
    const run = this.agentRunner.run(prepareProviderRun(request, sessionState), sessionState)
    this.activeAgentRuns.add(run)
    if (request.unattended) {
      this.activeUnattendedAgentRuns.add(run)
      this.statuses.notifyActiveWork()
    }
    void run.done.finally(() => {
      this.activeAgentRuns.delete(run)
      if (this.activeUnattendedAgentRuns.delete(run)) this.statuses.notifyActiveWork()
    }).catch(() => {})
    return run
  }

  async resetSession(ctx: IpcContext): Promise<void> {
    const sessionId = this.sessionIdForCtx(ctx)
    if (!sessionId) return
    const session = this.activeSessions.get(sessionId)
    if (session?.agentSessionId && (this.backgroundTasks.ofThread(sessionId, session.agentSessionId).length
      || this.backendFor(session.backendId).hasBackgroundTasks?.(session.agentSessionId))) {
      throw new Error('Stop the current provider’s background work before resetting its session.')
    }
    log.info('session_reset', { sessionId, agentSessionId: session?.agentSessionId ?? null })
    this.rateLimitPark.rateLimits.clear(sessionId)
    const pendingHandoff = this.handoffs.pendingHandoffFor(sessionId)
    if (pendingHandoff) cancelProvisionalSessionHandoff(sessionId)
    this.handoffs.pendingHandoffs.delete(sessionId)

    if (session) {
      session.agentSessionId = null
      session.runInput = { ...runInputFromContext(ctx, actingPreferences(ctx.session.organizationId)), agentSessionId: null }
      session.gitContext = ctx.session.gitContext ?? undefined
    }
    this.statuses.clearTurn(sessionId)
    this.sessionCheckouts.setSessionGitEnvironment(sessionId, ctx.session.workingDirectory, ctx.session.gitContext)
  }

  async acceptPlan(ctx: IpcContext, request: AcceptPlanRequest, actor: Actor): Promise<AcceptPlanResult> {
    const sessionId = this.sessionIdForCtx(ctx) ?? ctx.session.sessionId
    if (!this.sharesRunSeat(sessionId, actor)) throw new Error('This turn runs on another person\'s login. Only that person can answer it.')
    if (this.statuses.isSessionBusy(sessionId)) this.stopSession(sessionId, HOST_ACTOR)
    const result: AcceptPlanResult = {}
    const decided: Extract<ActivityKind, { kind: 'plan_decided' }> = { kind: 'plan_decided', planId: request.planId, decision: 'accepted' }
    if (request.provider) {
      result.handoff = await this.handoffs.switchSessionProvider(sessionId, request.provider, ctx.session.agentSessionId, actor)
    } else if (request.startNewSession) {
      await this.resetSession(ctx)
      decided.newSessionId = sessionId
    }
    await this.recordActivity({ kind: 'session', id: sessionId }, actor, decided)
    return result
  }

  useSessionArchive(sessionArchive: Pick<SessionArchiveWriter, 'turnEnded'>): void {
    this.sessionArchive = sessionArchive
  }

  useSessionSync(sessionSync: SessionSync): void {
    this.sessionSync = sessionSync
  }

  useSessionContinuations(continuations: SessionContinuations): void {
    this.continuations = continuations
    this.on('session-status', ({ sessionId }: { sessionId: string }) => continuations.sessionStatusChanged(sessionId))
    this.on('event', (sessionId: string, event: NormalizedEvent) => { if (event.type === 'session_queue') continuations.sessionStatusChanged(sessionId) })
  }

  useMcpTaskHolds(holds: (sessionId: string) => boolean): void {
    this.mcpTaskHolds = holds
  }

  useOrchestration(orchestration: OrchestrationHooks): void {
    this.orchestration = orchestration
  }

  runExchanges(run: SessionRunRequest): RunExchanges | null {
    if (!run.exchangeIds?.length || !run.runId) return null
    return { runId: run.runId, sessionId: run.sessionId, exchangeIds: run.exchangeIds }
  }

  reportToActiveRun(sessionId: string, report: (run: RunExchanges) => void): void {
    const active = this.activeRunRequests.get(sessionId)
    const run = active ? this.runExchanges(active) : null
    if (run) report(run)
  }

  cancelRunExchanges(run: SessionRunRequest | undefined, outcome: 'interrupted' | 'failed' = 'interrupted', reason?: string): void {
    const exchanges = run ? this.runExchanges(run) : null
    if (run?.reportExchangeIds?.length) this.orchestration?.reportsDisposed(run.reportExchangeIds)
    if (!exchanges) return
    const cancelled = { ...exchanges, exchangeIds: run!.exchangeIds!.splice(0) }
    this.orchestration?.received.runCancelled(cancelled, outcome, reason)
  }

  settleRunExchanges(
    run: SessionRunRequest,
    outcome: 'completed' | 'interrupted' | 'failed',
    handle: RunHandle,
    runMeta: { durationMs?: number; toolCallCount?: number; error?: string },
  ): void {
    if (!this.orchestration) return
    const agentSessionId = handle.agentSessionId
    const isPreviousThread = !!agentSessionId && this.handoffs.previousThreads.has(agentSessionId)
    const hasBackgroundWork = !isPreviousThread && !!agentSessionId && !!this.backends.get(run.input.provider)?.hasBackgroundTasks?.(agentSessionId)
    if (!isPreviousThread) {
      this.orchestration.senderTurnEnded(run.sessionId)
      if (!hasBackgroundWork) this.orchestration.received.backgroundEnded(run.sessionId)
    }
    const exchanges = this.runExchanges(run)
    if (!exchanges) return
    const session = this.activeSessions.get(run.sessionId)
    this.orchestration.received.runSettled({
      ...exchanges,
      exchangeIds: run.exchangeIds!.splice(0),
      outcome,
      resultText: handle.resultText,
      error: runMeta.error,
      durationMs: runMeta.durationMs,
      toolCallCount: runMeta.toolCallCount,
      provider: run.input.provider,
      model: run.input.model,
      executedModel: handle.executedModel,
      projectScope: projectScopeOf(run.input),
      gitContext: session?.gitContext ?? run.input.gitContext,
      hasBackgroundWork,
    })
  }

  activeExchangeIdsFor(sessionId: string): string[] {
    return this.activeRunRequests.get(sessionId)?.exchangeIds ?? []
  }

  trackUpdateWork<T>(work: Promise<T>): Promise<T> {
    this.updateWorkCount++
    return work.finally(() => { this.updateWorkCount-- })
  }

  useSeats(seats: SeatStore): void {
    this.seats = seats
  }

  needsConnection(seat: Seat, provider: AgentId): Promise<boolean> {
    return this.seats ? this.seats.needsConnection(seat, provider) : Promise.resolve(false)
  }

  async seatForTurn(actor: Actor | undefined, provider: AgentId, exchangeIds?: readonly string[]): Promise<TurnSeat | null> {
    if (!actor) return null
    if (actor.principal.kind === 'guest') throw new Error('A guest\'s message runs only when a person who can prompt sends it.')
    if (!this.seats) return null
    const geminiApiKey = provider === 'antigravity' && exchangeIds ? this.runResources.geminiKeyFor(actor, exchangeIds) : undefined
    return this.seats.resolveForTurn(seatFor(actor), provider, geminiApiKey)
  }

  commandSeatFor(actor: Actor, provider: AgentId): TurnSeat | undefined {
    if (!this.seats || !isSeatProvider(provider)) return undefined
    return this.seats.connectedSeat(seatFor(actor), provider) ?? undefined
  }

  expireSeatForTurn(actor: Actor | undefined, provider: AgentId, error: string): void {
    if (!this.seats || !actor || !isSeatProvider(provider)) return
    this.seats.markExpired(seatFor(actor), provider, error).catch((err) => {
      log.warn('seat_expire_failed', { provider, error: err instanceof Error ? err.message : String(err) })
    })
  }

  private updatePending = false
  private updateWorkCount = 0

  setUpdatePending(pending: boolean): void { this.updatePending = pending }

  hasWorkForUpdate(): boolean { return this.updateWorkCount > 0 || this.activeAgentRuns.size > 0 || this.launcher.pendingSetupControllers.size > 0 || this.scheduler.requestQueue.size > 0 }

  assertNewWorkAllowed(): void {
    if (this.updatePending) throw new Error('This host is waiting to update Solus. Cancel the update to start new work.')
  }

  readonly workspaceMoves = new Set<string>()
  readonly admittingTurns = new Map<string, number>()

  async runTurn(request: SessionRunRequest, deviceId?: string): Promise<SessionRunLifecycle> {
    const { sessionId } = request
    if (this.workspaceMoves.has(sessionId)) throw new Error('Wait for the session to move before sending a prompt.')
    this.admittingTurns.set(sessionId, (this.admittingTurns.get(sessionId) ?? 0) + 1)
    try {
      return await this.admitRun(request, deviceId)
    } finally {
      const remaining = (this.admittingTurns.get(sessionId) ?? 1) - 1
      if (remaining) this.admittingTurns.set(sessionId, remaining)
      else this.admittingTurns.delete(sessionId)
    }
  }

  private async admitRun(request: SessionRunRequest, deviceId?: string): Promise<SessionRunLifecycle> {
    if (this.isShuttingDown) throw new Error('The host is shutting down')
    this.dispatch.assertSessionCurrent(request.sessionId, request.options)
    if (request.options.promptSource !== 'automation' && !(request.options.promptSource === 'agent' && this.hasWorkForUpdate())) this.assertNewWorkAllowed()
    this.sessionPermissionModes.set(request.sessionId, request.input.permissionMode)
    await recordSessionExecutionPreferences(request.sessionId, request.input.executionPreferences)
    const previousRestart = this.restarts.restartRuns?.get(request.sessionId)
    this.restarts.restartRuns?.remove(request.sessionId)
    let removedRecovery = false
    for (const entry of [...(this.scheduler.requestQueue.get(request.sessionId) ?? [])]) {
      if (entry.run.options.clientPromptId?.startsWith('restart:')) {
        this.scheduler.requestQueue.remove(request.sessionId, entry.queueId)
        removedRecovery = true
      }
    }
    if (removedRecovery) this.scheduler.publishQueue(request.sessionId)
    request.runId ??= crypto.randomUUID()
    if (!request.options.clientPromptId) request.options = { ...request.options, clientPromptId: crypto.randomUUID() }
    this.updateWorkCount++
    try {
      const lifecycle = await this._acceptTurn(request, deviceId)
      void lifecycle.done.finally(() => { this.updateWorkCount-- }).catch(() => {})
      return lifecycle
    } catch (error) {
      this.updateWorkCount--
      if (previousRestart && !this.isShuttingDown && previousRestart.input.agentSessionId
        && this.backendFor(previousRestart.input.provider).isSessionRunning(previousRestart.input.agentSessionId)
        && !this.restarts.restartRuns?.get(request.sessionId)) {
        this.restarts.restartRuns?.save(previousRestart)
      }
      throw error
    }
  }

  private async _acceptTurn(request: SessionRunRequest, deviceId?: string): Promise<SessionRunLifecycle> {
    const turn = this.turns.stoppable(request.sessionId)
    if (turn?.phase.phase === 'starting') {
      return this.scheduler.enqueueRequest(request, { sessionId: request.sessionId, reason: 'busy', deviceId })
    }
    if (request.target.kind === 'session') {
      const sessionId = request.target.sessionId
      if (this.statuses.isStoppingProviderRun(sessionId)) {
        return this.scheduler.enqueueRequest(request, { sessionId, reason: 'busy', deviceId })
      }
      const session = this.activeSessions.get(sessionId)
      if (session) {
        const isOtherProvider = request.input.provider !== session.backendId
        const queued = this.scheduler.requestQueue.get(sessionId) ?? []
        if (isOtherProvider && session.status === 'rate_limited' && queued.every((entry) => entry.rateLimitSessionId === sessionId)) {
          return this.launcher.startRunLifecycle(request)
        }
        const pendingRateLimit = this.rateLimitPark.currentRateLimitEvent(sessionId)
        if (
          !isOtherProvider &&
          pendingRateLimit?.type === 'rate_limit' &&
          isWindowClosed(pendingRateLimit) &&
          (request.input.rateLimitBehavior === 'ask' || request.input.rateLimitBehavior === 'queue')
        ) {
          return this.scheduler.enqueueRequest(request, {
            sessionId,
            reason: 'rate_limit',
            deviceId,
            rateLimitSessionId: sessionId,
            releaseAt: pendingRateLimit.resetsAt ?? undefined,
            rateLimitType: pendingRateLimit.rateLimitType,
          })
        }

        const hasQueuedForSession = queued.length > 0
        if (isSessionBusyStatus(session.status)) {
          const goalTurn = request.options.promptSource === 'agent' && request.options.via === 'pull-request-watch'
            && request.options.delivery === 'queue' && turn?.phase.phase === 'running' && !turn.wasStopped
            ? turn : undefined
          if ((this.scheduler.shouldSteer(request) || goalTurn) && !isOtherProvider) {
            const steered = session.agentSessionId && isSteerableStatus(session.status)
              ? await this.launcher.steerActiveTurn(request, session.agentSessionId, session, goalTurn)
              : null
            if (steered) return steered
            const currentSession = this.activeSessions.get(sessionId)
            const hasQueuedAfterSteer = (this.scheduler.requestQueue.get(sessionId)?.length ?? 0) > 0
            if ((!currentSession || !isSessionBusyStatus(currentSession.status)) && !hasQueuedAfterSteer && !this.statuses.isStoppingProviderRun(sessionId)) {
              return this.launcher.startRunLifecycle(request)
            }
          }
          return this.scheduler.enqueueRequest(request, {
            sessionId,
            reason: 'busy',
            deviceId,
          })
        }
        if (hasQueuedForSession) {
          return this.scheduler.enqueueRequest(request, {
            sessionId,
            reason: 'busy',
            deviceId,
            position: this.runResources.continuesRun(request) ? 'first' : 'last',
          })
        }
        if (hasOpenBackgroundQuery(session, this.backgroundTasks) && session.agentSessionId && !isOtherProvider) {
          if (this.scheduler.waitsForOpenBackground(request, session)) return this.scheduler.enqueueRequest(request, { sessionId, reason: 'busy', deviceId })
          const steered = await this.launcher.steerActiveTurn(request, session.agentSessionId, session)
          if (steered) return steered
        }
      }
    }

    if ((this.scheduler.requestQueue.get(request.sessionId)?.length ?? 0) > 0) {
      return this.scheduler.enqueueRequest(request, { sessionId: request.sessionId, reason: 'busy', deviceId })
    }
    return this.launcher.startRunLifecycle(request)
  }

  async stopBackgroundTasks(sessionId: string): Promise<boolean> {
    if (!this.handoffs.hasBackgroundWork(sessionId) && this.statuses.waitsOutsideRun(sessionId)) {
      const children = this.orchestration?.childrenAtWork(sessionId) ?? []
      const stoppedWaiting = !!this.orchestration?.cancelSentBy(sessionId)
      if (children.length) this.orchestration?.stopChildren(sessionId, children)
      return stoppedWaiting
    }
    if (!this.handoffs.hasBackgroundWork(sessionId)) {
      log.info('background_tasks_stop_found_none', { sessionId })
      this.publish(sessionId, { type: 'background_work', running: false })
      return true
    }
    const tasks = this.backgroundTasks.tasksOf(sessionId)
    const threads = new Set(tasks.map(task => task.threadId))
    const current = this.activeSessions.get(sessionId)
    if (current?.agentSessionId && threads.has(current.agentSessionId) && this.backendFor(current.backendId).stopBackgroundTask) {
      this.restarts.restartRuns?.remove(sessionId)
    }
    const stopped = this.stopTrackedTasks(sessionId, tasks)
    const cancelsPreviousThreads = [...this.handoffs.previousWork.get(sessionId) ?? []]
      .filter(([threadId]) => !threads.has(threadId))
      .map(([threadId, session]) => {
        const backend = this.backendFor(session.backendId)
        return !!backend.hasBackgroundTasks?.(threadId) && backend.cancelSession(threadId)
      })
    return (await stopped) || cancelsPreviousThreads.some(Boolean)
  }

  stopServiceBackgroundTasks(sessionId: string): Promise<boolean> {
    return this.stopTrackedTasks(sessionId, this.backgroundTasks.tasksOf(sessionId).filter((task) => task.byService))
  }

  async stopTrackedTasks(sessionId: string, tasks: TrackedTask[]): Promise<boolean> {
    if (!tasks.length) return false
    log.info('background_tasks_stop_requested', { sessionId, taskIds: tasks.map(task => task.taskId) })
    const results = await Promise.all(tasks.map(async task => {
      const backend = this.backendFor(task.backendId)
      if (!backend.stopBackgroundTask) return false
      try {
        const result = await backend.stopBackgroundTask(task.threadId, task.taskId)
        if (result === 'missing') this.providerEvents.forgetBackgroundTask(sessionId, task, 'killed')
        return result !== false
      } catch (error) {
        log.warn('background_task_stop_failed', { sessionId, taskId: task.taskId, error: error instanceof Error ? error.message : String(error) })
        this.providerEvents.forgetBackgroundTask(sessionId, task, 'failed')
        return false
      }
    }))
    return results.some(Boolean)
  }

  async stopSessionSubagent(sessionId: string, toolId: string): Promise<boolean> {
    for (const session of this.handoffs.backgroundSessions(sessionId)) {
      if (session.agentSessionId && await this.backendFor(session.backendId).stopNativeSubagent?.(session.agentSessionId, toolId)) return true
    }
    const task = this.backgroundTasks.taskForTool(sessionId, toolId)
    return !!task && await this.backendFor(task.backendId).stopBackgroundTask?.(task.threadId, task.taskId) === true
  }

  stopTarget(sessionId: string): string | null {
    return this.sessionSync?.stopTarget(sessionId) ?? this.turns.stoppable(sessionId)?.id ?? null
  }

  stopSession(sessionId: string, actor: Actor, agent?: AgentVia, expectedTurnId?: string): boolean {
    if (expectedTurnId !== undefined && this.stopTarget(sessionId) !== expectedTurnId) return false
    if (this.sessionSync?.stopWarmup(sessionId)) return true
    const children = actor.user && !agent ? this.orchestration?.childrenAtWork(sessionId) ?? [] : []
    const stopped = this.interruptSession(sessionId, actor, agent)
    if (children.length) this.orchestration?.stopChildren(sessionId, children)
    return stopped || this.handoffs.stopPreviousWork(sessionId)
  }

  private interruptSession(sessionId: string, actor: Actor, agent?: AgentVia): boolean {
    if (!this.hasSession(sessionId)) return false
    this.restarts.restartRuns?.remove(sessionId)
    for (const entry of [...(this.scheduler.requestQueue.get(sessionId) ?? [])]) {
      if (entry.run.options.clientPromptId?.startsWith('restart:')) this.scheduler.requestQueue.remove(sessionId, entry.queueId)
    }
    this.scheduler.publishQueue(sessionId)
    const stopped = (): void => {
      if (actor.user || agent) void this.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'stopped' }, undefined, agent)
      this.statuses.endTurn(sessionId, 'interrupted')
    }

    const queuedRunIds = new Set((this.scheduler.requestQueue.get(sessionId) ?? []).flatMap((req) => req.run.runId ? [req.run.runId] : []))
    this.orchestration?.received.targetStopped(sessionId, queuedRunIds)
    this.launcher.failedSetupPrompts.delete(sessionId)
    this.launcher.promptsAwaitingFolder.delete(sessionId)
    const moveController = this.sessionCheckouts.worktreeMoves.get(sessionId)
    moveController?.abort(new Error('Interrupted'))
    this.sessionCheckouts.worktreeMoves.delete(sessionId)

    const session = this.activeSessions.get(sessionId)
    if (session?.agentSessionId) void this.goalHolds.stopped(sessionId, session.backendId, session.agentSessionId)

    const turn = this.turns.stoppable(sessionId)
    const isRepeatedStop = !!turn?.signal.aborted
    if (turn?.stop()) {
      if (isRepeatedStop) return true
      this.sessionEmitter.recordTerminal(sessionId, 'interrupted')
      stopped()
      return true
    }

    if (this.stopWaitingOnReports(sessionId, stopped)) return true

    if (this.activeSessions.get(sessionId)?.status === 'rate_limited') {
      if (actor.user || agent) void this.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'stopped' }, undefined, agent)
      this.rateLimitPark.stopParked(sessionId)
      return true
    }

    return !!moveController
  }

  private stopWaitingOnReports(sessionId: string, stopped: () => void): boolean {
    const waitsOutsideRun = this.statuses.waitsOutsideRun(sessionId)
    if (!this.orchestration?.cancelSentBy(sessionId)) return false
    stopped()
    if (waitsOutsideRun) this.activeSessions.delete(sessionId)
    return true
  }

  sessionIdForCtx(ctx: IpcContext): string | undefined {
    return ctx.session.sessionId || (ctx.session.agentSessionId ? this.sessionOfThread(ctx.session.agentSessionId) : undefined)
  }

  getMetadataFor(id: AgentId): AgentMetadata | undefined {
    return this.backends.get(id)?.metadata
  }

  getBackendIds(): AgentId[] {
    return Array.from(this.backends.keys())
  }

  requestSessionIndexRefresh(): void {
    for (const backend of this.backends.values()) backend.requestSessionIndexRefresh?.()
  }

  backendFor(id: AgentId): AgentBackend {
    const backend = this.backends.get(id)
    if (!backend) throw new Error(`Unknown agent provider: ${id}`)
    return backend
  }

  shutdown(): void {
    this.isShuttingDown = true
    for (const session of this.activeSessions.values()) {
      if (!session.agentSessionId || !this.restarts.restartRuns?.get(session.sessionId)) continue
      try {
        this.handoffs.handoffCarry.settle(session.agentSessionId, 'interrupted', this.turnLog.get(session.sessionId) ?? [], Date.now())
      } catch (error) {
        log.error('restart_carry_save_failed', { sessionId: session.sessionId, error: String(error) })
      }
    }
    this.checkouts.dispose()
    this.launcher.failedSetupPrompts.clear()
    this.launcher.promptsAwaitingFolder.clear()
    log.info('control_plane_shutdown')
    if (this.statuses.runWatchdogTimer) {
      clearInterval(this.statuses.runWatchdogTimer)
      this.statuses.runWatchdogTimer = null
    }
    this.attention.dispose()
    for (const timer of this.rateLimitPark.rateLimitTimers.values()) clearTimeout(timer)
    this.rateLimitPark.rateLimitTimers.clear()
    this.rateLimitPark.rateLimits.clearAll()
    for (const run of this.activeAgentRuns) run.cancel()
    this.activeAgentRuns.clear()
    this.activeUnattendedAgentRuns.clear()

    for (const session of this.activeSessions.values()) {
      if (!session.agentSessionId) continue
      this.backendFor(session.backendId).cancelSession(session.agentSessionId)
    }
    for (const sessionId of this.handoffs.previousWork.keys()) this.handoffs.stopPreviousWork(sessionId)
    this.handoffs.previousWork.clear()
    this.handoffs.previousThreads.clear()
    this.activeSessions.clear()
    this.agentSessionToSession.clear()

    for (const backend of this.backends.values()) {
      for (const handle of backend.getPendingHandles()) {
        handle.abortController.abort()
      }
    }

    this.watchers.watches.clear()
    for (const backend of this.backends.values()) {
      try {
        backend.shutdown?.()
      } catch (err) {
        log.warn('backend_shutdown_failed', { backendId: backend.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  async recordActivity(subject: ActivitySubject & { kind: 'session' }, actor: Actor | null, kind: ActivityKind, at?: number, via?: AgentVia): Promise<Activity> {
    const sessionId = subject.id
    const activity = newActivity({ kind: 'session', id: sessionId }, actor ? attributionOf(actor, via) : { kind: 'system' }, kind, at)
    const turn = this.activeSessions.has(sessionId) ? this.turns.current(sessionId) : undefined
    if (turn && !turn.isSettled) activity.turnId = turn.id
    try {
      await appendActivity(await this.turnOrganization(sessionId) ?? LOCAL_ORGANIZATION_ID, activity)
    } catch (error) {
      log.warn('activity_append_failed', { sessionId, kind: kind.kind, error: String(error) })
    }
    this.publish(sessionId, { type: 'activity', activity })
    return activity
  }

  publish(sessionId: string, event: NormalizedEvent, to?: { only?: string }): void {
    if (!to) this.restarts.recordRestartToolEvent(sessionId, event)
    if (!to) {
      for (const chunk of this.responseText.beforeEvent(sessionId, event)) this.publish(sessionId, chunk)
    }
    if (!to?.only && event.type !== 'tool_progress') this._recordTurnEvent(sessionId, event)
    this.emit('event', sessionId, event, to)
  }

  private _recordTurnEvent(sessionId: string, event: NormalizedEvent): void {
    if (event.type === 'tool_call_update' && event.inputPartial) return
    const storedEvent: NormalizedEvent =
      event.type === 'user_message' && event.imageAttachments?.length && event.imageAttachmentRefs?.length === event.imageAttachments.length
        ? { ...event, imageAttachments: undefined }
        : event
    let turnEvents = this.turnLog.get(sessionId)
    if (!turnEvents) this.turnLog.set(sessionId, turnEvents = [])
    let epoch = this.turnEpochs.get(turnEvents)
    if (!epoch) this.turnEpochs.set(turnEvents, epoch = crypto.randomUUID())
    this.eventCursors.set(event, epoch + '.' + ++this.nextEvent)
    if (storedEvent !== event) this.eventCursors.set(storedEvent, this.eventCursors.get(event)!)
    if (isTurnPrompt(storedEvent)) this.promptTimes.set(storedEvent, Date.now())
    turnEvents.push(storedEvent)
    if (turnEvents.length > TURN_LOG_MAX_EVENTS) {
      const prompt = turnEvents.findLast(isTurnPrompt)
      const dropped = turnEvents.splice(0, turnEvents.length - TURN_LOG_MAX_EVENTS)
      if (prompt && dropped.includes(prompt)) turnEvents.unshift(prompt)
      if (!this.trimmedLogs.has(turnEvents)) {
        this.trimmedLogs.add(turnEvents)
        log.warn('turn_log_truncated', { sessionId, limit: TURN_LOG_MAX_EVENTS })
      }
    }
  }

  emitError(sessionId: string, error: ReturnType<AgentBackend['getEnrichedError']>): void {
    const refusedLogin = isAuthFailureMessage([error.message, ...error.stderrTail.slice(-5)].join('\n'))
    this.emit('error', sessionId, refusedLogin ? { ...error, kind: 'auth' } : error)
  }

  flushPendingSession(sessionId: string, bufferedOnly = false): void {
    for (const event of this.responseText.flush(sessionId, bufferedOnly)) this.publish(sessionId, event)
  }
}
