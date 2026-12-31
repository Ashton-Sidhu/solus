import { cutText } from '@solus/contracts/text-cut'
import { createLogger } from '../../logger'
import { attentionActionForStatus } from '../../attention/attention-service'
import { finishedSummary } from '../../attention/finished-summary'
import type { SessionAttentionEvent } from '../../attention/session-attention'
import type { AttentionKind } from '@solus/contracts/attention-types'
import { asyncQuestionStore } from '../../data/sessions/async-questions'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { indexedParentSessionId } from '../../data/sessions/session-delegations'
import { setSessionRecordStatus } from '../../data/sessions/session-records'
import { clearForeignTaskSnapshot } from '../../data/tasks/foreign-tasks'
import { getIndexedSession } from '../../db/session-indexer'
import type { BackendSession, SessionStatus, NormalizedEvent, SessionRecordStatus, ThreadGoal } from '@solus/contracts/types'
import { isSessionBusyStatus, sessionRecordStatusOf } from '@solus/contracts/types'
import type { HostEventMap } from '@solus/contracts/host-events'
import type { SessionRuntime } from '../session-runtime'
import { permissionAsk, questionAsk, requestText, type PermissionRequestEvent, type QuestionRequestEvent } from './pending-input'
import { deriveSessionStatus, type SessionFacts, type TurnOutcome } from './derived-status'
import type { Turn } from './turns'

const log = createLogger('SessionRuntime', 'session-statuses.ts')

function pendingQuestionFact(sessionId: string): { hasPendingQuestion?: true } {
  return asyncQuestionStore.hasPending(sessionId) ? { hasPendingQuestion: true } : {}
}

type WaitFacts = Pick<HostEventMap['session.statusChanged'], 'hasPendingQuestion' | 'needsUserAction' | 'awaitingApproval' | 'delegatedRequest'>

function newestPendingRequest(events: NormalizedEvent[]): PermissionRequestEvent | QuestionRequestEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.type === 'permission_request' || e.type === 'question_request') return e
  }
  return undefined
}

function projectKeyOf(session: BackendSession | undefined): string | undefined {
  return session?.gitContext?.repoRoot ?? session?.runInput?.projectPath ?? session?.runInput?.workingDirectory
}

function requestAttention(sessionId: string, event: PermissionRequestEvent | QuestionRequestEvent): SessionAttentionEvent {
  const facts: SessionAttentionEvent['facts'] = event.type === 'permission_request'
    ? { kind: 'session.approval_requested', request: permissionAsk(event) }
    : { kind: 'session.question_asked', request: questionAsk(event) }
  return { sessionId, eventId: `${facts.kind}:${event.questionId}`, facts, requestId: event.questionId, text: requestText(event) }
}

const RUN_WATCHDOG_INTERVAL_MS = 30_000

const RUN_WATCHDOG_MISSES = 2

const RUNNING_QUIET_MS = 60 * 60_000

export class SessionStatuses {
  recordStatusWritten = new Map<string, SessionRecordStatus>()
  private hadActiveWork = false
  private readonly approvalWaits = new Set<string>()
  private readonly userActionAttention = new Set<string>()
  runWatchdogTimer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly rt: SessionRuntime) {
    this.runWatchdogTimer = setInterval(() => this.checkActiveRuns(), RUN_WATCHDOG_INTERVAL_MS)
    this.runWatchdogTimer.unref?.()
  }

  isSessionBusy(sessionId: string): boolean {
    const status = this.rt.activeSessions.get(sessionId)?.status
    return status !== undefined && isSessionBusyStatus(status)
  }

  isStoppingProviderRun(sessionId: string): boolean {
    const session = this.rt.activeSessions.get(sessionId)
    return session?.status === 'interrupted' && !!session.agentSessionId
      && this.rt.backendFor(session.backendId).isSessionRunning(session.agentSessionId)
  }

  holdsOutsideRun(sessionId: string): boolean {
    return !!this.rt.orchestration?.isWaitingForAgents(sessionId) || !!this.rt.mcpTaskHolds?.(sessionId)
  }

  waitsOutsideRun(sessionId: string): boolean {
    return this.rt.activeSessions.get(sessionId)?.status === 'background' && this.holdsOutsideRun(sessionId)
  }

  liveSessionStatus(sessionId: string): SessionStatus | null {
    if (this.rt.rateLimitPark.currentRateLimitEvent(sessionId)) return 'rate_limited'
    return this.rt.activeSessions.get(sessionId)?.status ?? null
  }

  liveActivityStatus(sessionId: string): SessionStatus | null {
    const status = this.liveSessionStatus(sessionId)
    return status === 'awaiting_input' && this.approvalWaits.has(sessionId) ? 'awaiting_plan' : status
  }

  hasActiveWork(): boolean {
    if (this.rt.activeUnattendedAgentRuns.size > 0) return true
    for (const session of this.rt.activeSessions.values()) {
      if (session.status === 'connecting' || session.status === 'running' || session.status === 'background') return true
    }
    return false
  }

  hasRunningTurn(now: number): boolean {
    for (const session of this.rt.activeSessions.values()) {
      const runs = session.status === 'connecting' || session.status === 'running' || session.status === 'background'
      if (runs && now - session.lastActivityAt <= RUNNING_QUIET_MS) return true
    }
    return false
  }

  hasWorkToKeepAwake(): boolean {
    if (this.hasActiveWork() || this.rt.hasWorkForUpdate()) return true
    for (const session of this.rt.activeSessions.values()) {
      if (session.status === 'awaiting_input' || session.status === 'awaiting_plan') return true
    }
    return false
  }

  notifyActiveWork(): void {
    const active = this.hasActiveWork()
    if (active === this.hadActiveWork) return
    this.hadActiveWork = active
    this.rt.emit('active-work-changed', active)
  }

  checkActiveRuns(): void {
    for (const [sessionId, session] of this.rt.activeSessions) {
      const backend = this.rt.backendFor(session.backendId)
      const agentSessionId = session.agentSessionId
      const alive = !!agentSessionId && backend.isSessionRunning(agentSessionId)
      const hasPendingRun = !alive && backend.getPendingHandles().some((handle) => handle.sessionId === sessionId)
      const hasBackgroundWork = !!agentSessionId && !!backend.hasBackgroundTasks?.(agentSessionId)
      if (alive || hasPendingRun || this.waitsOutsideRun(sessionId) || (hasBackgroundWork && !isSessionBusyStatus(session.status))) {
        this.rt.missingRunCounts.delete(sessionId)
        continue
      }
      if (this.rt.rateLimitPark.rateLimits.hasActive(sessionId)) {
        this.rt.missingRunCounts.delete(sessionId)
        continue
      }
      if (!isSessionBusyStatus(session.status) && !this.rt.watchers.watches.get(sessionId)?.size) {
        this.rt.missingRunCounts.delete(sessionId)
        continue
      }

      const misses = (this.rt.missingRunCounts.get(sessionId) ?? 0) + 1
      this.rt.missingRunCounts.set(sessionId, misses)

      const tracking = backend.runTrackingSnapshot?.()
        ?? { activeRunSessionIds: [], pendingRunSessionIds: [], finishedRunSessionIds: [] }
      const facts = {
        sessionId,
        agentSessionId,
        backendId: session.backendId,
        status: session.status,
        misses,
        watcherCount: this.rt.watchers.watches.get(sessionId)?.size ?? 0,
        msSinceActivity: Date.now() - session.lastActivityAt,
        knownFinished: !!agentSessionId && tracking.finishedRunSessionIds.includes(agentSessionId),
        activeRunSessionIds: tracking.activeRunSessionIds,
        pendingRunSessionIds: tracking.pendingRunSessionIds,
        finishedRunSessionIds: tracking.finishedRunSessionIds,
      }
      if (misses < RUN_WATCHDOG_MISSES) {
        log.warn('active_session_run_missing', facts)
        continue
      }

      log.warn('active_session_not_running', facts)
      this.markSessionDead(sessionId)
    }

    this.notifyActiveWork()
  }

  private markSessionDead(sessionId: string): void {
    const session = this.rt.activeSessions.get(sessionId)
    const agentSessionId = session?.agentSessionId
    if (session && agentSessionId) this.rt.inputRequests.expirePendingInput(this.rt.backendFor(session.backendId), agentSessionId)
    this.rt.flushPendingSession(sessionId)
    this.rt.rateLimitPark.currentRateLimitEvent(sessionId)
    if (session) {
      session.hasPendingInput = false
      session.pendingInputEvents = []
    }

    this.rt.publish(sessionId, {
      type: 'session_dead',
      exitCode: null,
      signal: null,
      stderrTail: [],
    })
    this.endTurn(sessionId, 'dead')
    this.rt.activeSessions.delete(sessionId)
    this.rt.missingRunCounts.delete(sessionId)
    clearForeignTaskSnapshot(sessionId)
    if (agentSessionId) this.rt.attention.resolve(agentSessionId, sessionId)
    this.rt.scheduler.processQueueForSession(sessionId)
  }

  pendingInputStatus(session: { hasPendingInput?: boolean; pendingInputEvents: NormalizedEvent[] }): SessionStatus {
    if (!session.hasPendingInput) return 'running'
    const hasPlan = session.pendingInputEvents.some((e) => e.type === 'plan')
    const hasOtherInput = session.pendingInputEvents.some(
      (e) => e.type === 'permission_request' || e.type === 'question_request',
    )
    return hasPlan && !hasOtherInput ? 'awaiting_plan' : 'awaiting_input'
  }

  syncAttention(agentSessionId: string, sessionId: string, newStatus: SessionStatus): void {
    const session = this.rt.activeSessions.get(sessionId)
    const pendingEvent = session ? newestPendingRequest(session.pendingInputEvents) : undefined
    const pending = pendingEvent?.type === 'question_request'
      ? 'question'
      : pendingEvent?.type === 'permission_request'
        ? 'permission'
        : null

    const hadUserAction = this.userActionAttention.delete(sessionId)
    if (!pending && (newStatus === 'running' || newStatus === 'completed' || newStatus === 'background' || newStatus === 'idle')) {
      const projectKey = projectKeyOf(session)
      const asyncQuestion = asyncQuestionStore.pendingQuestions(sessionId).at(-1)
      if (asyncQuestion) {
        this.rt.attention.set({
          sessionId: agentSessionId,
          kind: 'question',
          summary: this.attentionSummary('question', asyncQuestion),
          projectKey,
          event: requestAttention(sessionId, asyncQuestion),
        })
        return
      }
      if (this.setUserActionAttention(agentSessionId, sessionId, projectKey)) return
    }

    const action = attentionActionForStatus(newStatus, pending)
    if (action.type === 'ignore') {
      if (hadUserAction) this.rt.attention.resolve(agentSessionId, sessionId)
      else this.rt.attention.requestsChanged(sessionId)
      return
    }
    if (action.type === 'resolve') {
      this.rt.attention.resolve(agentSessionId, sessionId)
      return
    }
    if (action.kind === 'plan_ready') {
      this.planAttention(sessionId, session?.pendingInputEvents ?? [])
      return
    }

    const projectKey = projectKeyOf(session)
    if (action.kind === 'finished') {
      this.rt.attention.confirmFinished({
        sessionId: agentSessionId,
        summary: finishedSummary(getIndexedSession(agentSessionId), projectKey),
        projectKey,
        silent: indexedParentSessionId(agentSessionId) ? true : undefined,
        event: this.turnAttention(sessionId, 'session.finished'),
      })
      return
    }
    this.rt.attention.set({
      sessionId: agentSessionId,
      kind: action.kind,
      summary: this.attentionSummary(action.kind, pendingEvent),
      projectKey,
      event: pendingEvent && action.kind !== 'failed' ? requestAttention(sessionId, pendingEvent) : this.turnAttention(sessionId, 'session.failed'),
    })
  }

  private turnAttention(sessionId: string, kind: 'session.finished' | 'session.failed'): SessionAttentionEvent {
    return { sessionId, eventId: `${kind}:${sessionId}:${this.rt.turns.current(sessionId)?.id ?? crypto.randomUUID()}`, facts: { kind } }
  }

  private planAttention(sessionId: string, events: readonly NormalizedEvent[]): void {
    const plan = events.findLast((event) => event.type === 'plan')
    if (!plan) return
    this.rt.attention.planReady({
      sessionId, eventId: `session.plan_ready:${plan.questionId}`, requestId: plan.questionId,
      facts: { kind: 'session.plan_ready', holdsRun: plan.options.length > 0 },
    })
  }

  private setUserActionAttention(agentSessionId: string, sessionId: string, projectKey: string | undefined): boolean {
    const task = this.rt.backgroundTasks.userAction(sessionId)
    if (!task) return false
    const description = task.description?.trim()
    this.userActionAttention.add(sessionId)
    this.rt.attention.set({
      sessionId: agentSessionId,
      kind: 'question',
      summary: description ? `Action needed: ${description.length > 120 ? `${cutText(description, 117)}…` : description}` : 'Action needed',
      projectKey,
      event: {
        sessionId, eventId: `session.question_asked:${task.taskId}:${task.needsUserActionAt ?? 0}`, requestId: task.taskId,
        facts: { kind: 'session.question_asked', request: { kind: 'question' } }, text: description || 'Action needed',
      },
    })
    return true
  }

  questionsChanged(agentSessionId: string, sessionId: string): void {
    const status = this.rt.activeSessions.get(sessionId)?.status ?? 'completed'
    this.syncAttention(agentSessionId, sessionId, status)
    this.rt.emit('session-question', { sessionId, agentSessionId, status, at: Date.now(), ...this.waitFacts(sessionId) })
  }

  userActionChanged(sessionId: string): void {
    const session = this.rt.activeSessions.get(sessionId)
    if (session?.agentSessionId) this.syncAttention(session.agentSessionId, sessionId, session.status)
    this.delegatedRequestChanged(sessionId)
  }

  delegatedRequestChanged(sessionId: string): void {
    const session = this.rt.activeSessions.get(sessionId)
    const status = session?.status ?? 'completed'
    this.rt.emit('session-question', { sessionId, agentSessionId: session?.agentSessionId ?? null, status, at: Date.now(), ...this.waitFacts(sessionId) })
  }

  private waitFacts(sessionId: string): WaitFacts {
    const facts: WaitFacts = pendingQuestionFact(sessionId)
    if (this.rt.backgroundTasks.userAction(sessionId)) facts.needsUserAction = true
    if (this.approvalWaits.has(sessionId)) facts.awaitingApproval = true
    const delegatedRequest = this.rt.orchestration?.delegatedRequestOf(sessionId)
    if (delegatedRequest) facts.delegatedRequest = delegatedRequest
    return facts
  }

  private attentionSummary(kind: Exclude<AttentionKind, 'finished'>, event?: NormalizedEvent): string {
    switch (kind) {
      case 'needs_approval':
        return event?.type === 'permission_request'
          ? `Approval needed: ${event.toolName}`
          : 'Approval needed'
      case 'question': {
        const q = event?.type === 'question_request' ? event.questions[0]?.question : undefined
        return q ? `Question: ${q.length > 120 ? `${cutText(q, 117)}…` : q}` : 'Waiting on your answer'
      }
      case 'failed':
        return 'Run failed'
    }
  }

  private facts(sessionId: string): SessionFacts {
    const session = this.rt.activeSessions.get(sessionId)
    const turn = this.rt.turns.current(sessionId)
    const input = session ? this.pendingInputStatus(session) : null
    return {
      turn: turn?.phase ?? { phase: 'none' },
      pendingInput: input === 'awaiting_input' || input === 'awaiting_plan' ? input : null,
      rateLimitParked: !!turn?.isParked,
      backgroundWorkHolds: !!session && this.rt.backgroundTasks.holds(sessionId, session.agentSessionId),
      holdsOutsideRun: this.holdsOutsideRun(sessionId),
      queueTakesOver: !!turn?.isTakenOverByQueue,
    }
  }

  derive(sessionId: string): SessionStatus {
    return deriveSessionStatus(this.facts(sessionId))
  }

  refresh(sessionId: string, startsTurn = false): void {
    this.applyStatus(sessionId, this.derive(sessionId), startsTurn)
    this.notifyActiveWork()
  }

  endTurn(sessionId: string, outcome: TurnOutcome, turn?: Turn): void {
    ;(turn ?? this.rt.turns.current(sessionId) ?? this.rt.turns.begin(sessionId, { phase: 'running' })).settle(outcome)
    this.refresh(sessionId)
  }

  park(sessionId: string, turn?: Turn): void {
    ;(turn ?? this.rt.turns.current(sessionId) ?? this.rt.turns.begin(sessionId, { phase: 'running' })).park()
    this.refresh(sessionId)
  }

  clearTurn(sessionId: string): void {
    this.rt.turns.clear(sessionId)
    this.refresh(sessionId)
  }

  queueTurnSettlement(
    sessionId: string,
    outcome: TurnOutcome,
    turn: Turn = this.rt.turns.current(sessionId) ?? this.rt.turns.begin(sessionId, { phase: 'running' }),
  ): void {
    turn.settle(outcome)
    if (!turn.claimSettlement()) return
    const turnId = turn.id
    const settledAt = Date.now()
    queueMicrotask(() => {
      log.info('turn_settled', { sessionId, turnId, outcome, settledAt })
      const settled: Extract<NormalizedEvent, { type: 'turn_settled' }> = { type: 'turn_settled', turnId, outcome, settledAt }
      if (turn.failure && outcome !== 'interrupted') settled.failure = turn.failure
      else if (outcome === 'failed' || outcome === 'dead') settled.failure = { class: 'run_error' }
      this.rt.publish(sessionId, settled)
      this.rt.activity.observe(sessionId, settled)
    })
  }

  private writeSessionRecordStatus(sessionId: string, status: SessionRecordStatus): void {
    if (this.recordStatusWritten.get(sessionId) === status) return
    this.recordStatusWritten.set(sessionId, status)
    void setSessionRecordStatus(ANY_ORGANIZATION, sessionId, status).catch((error) => {
      this.recordStatusWritten.delete(sessionId)
      log.warn('session_record_status_failed', { sessionId, error: String(error) })
    })
  }

  private applyStatus(sessionId: string, newStatus: SessionStatus, startsTurn: boolean): void {
    if (!this.rt.isShuttingDown && (newStatus === 'completed' || newStatus === 'failed' || newStatus === 'interrupted' || newStatus === 'dead' || newStatus === 'rate_limited')) {
      this.rt.restarts.restartRuns?.remove(sessionId)
    } else if (newStatus === 'background') {
      const restartRun = this.rt.restarts.restartRuns?.get(sessionId)
      if (restartRun) this.rt.restarts.restartRuns?.save({ ...restartRun, state: 'background' })
    } else if (newStatus === 'awaiting_input' || newStatus === 'awaiting_plan') {
      const restartRun = this.rt.restarts.restartRuns?.get(sessionId)
      if (restartRun && restartRun.state !== 'awaiting_input') this.rt.restarts.restartRuns?.save({ ...restartRun, state: 'awaiting_input' })
    } else if (newStatus === 'running') {
      const restartRun = this.rt.restarts.restartRuns?.get(sessionId)
      if (restartRun?.state === 'awaiting_input') this.rt.restarts.restartRuns?.save({ ...restartRun, state: 'running' })
    }
    const session = this.rt.activeSessions.get(sessionId)
    const agentSessionId = session?.agentSessionId ?? null
    if (agentSessionId) this.syncAttention(agentSessionId, sessionId, newStatus)

    const oldStatus = session?.status ?? 'idle'
    const isAwaitingApproval = newStatus === 'awaiting_input' && newestPendingRequest(session?.pendingInputEvents ?? [])?.type === 'permission_request'
    const hasApprovalChanged = isAwaitingApproval !== this.approvalWaits.has(sessionId)
    if (isAwaitingApproval) this.approvalWaits.add(sessionId)
    else this.approvalWaits.delete(sessionId)
    if (oldStatus === newStatus) {
      if (startsTurn) this.rt.emit('session-status', { sessionId, agentSessionId, status: newStatus, at: Date.now(), ...this.waitFacts(sessionId) })
      else if (hasApprovalChanged) this.rt.emit('session-question', { sessionId, agentSessionId, status: newStatus, at: Date.now(), ...this.waitFacts(sessionId) })
      return
    }

    let goalUpdate: ThreadGoal | null = null
    if (session) {
      session.status = newStatus
      if (session.backendId === 'claude-code' && agentSessionId) {
        if (newStatus === 'completed') void this.rt.goalHolds.endClaudeTurn(sessionId, agentSessionId)
        else {
          goalUpdate = this.rt.claudeGoals.applySessionStatus(agentSessionId, newStatus)
          if (goalUpdate?.status === 'active') this.rt.goalHolds.release(agentSessionId)
        }
      }
    }
    this.rt.emit('session-status', { sessionId, agentSessionId, status: newStatus, at: Date.now(), ...this.waitFacts(sessionId) })

    if (session && newStatus === 'interrupted' && session.pendingInputEvents.length > 0) {
      const hasPendingPlans = session.pendingInputEvents.some((e) => e.type === 'plan')
      if (hasPendingPlans) {
        session.pendingInputEvents = session.pendingInputEvents.filter((e) => e.type !== 'plan')
        session.hasPendingInput = session.pendingInputEvents.length > 0
      }
    }

    log.info('session_status_changed', { sessionId, agentSessionId, oldStatus, newStatus })
    if (agentSessionId) this.writeSessionRecordStatus(sessionId, sessionRecordStatusOf(newStatus))
    this.rt.publish(sessionId, { type: 'status_change', status: newStatus, oldStatus })
    if (
      (session || (newStatus === 'failed' && this.rt.turns.current(sessionId)?.outcome === 'failed')) &&
      (newStatus === 'completed' || newStatus === 'failed' || newStatus === 'interrupted' || newStatus === 'dead')
    ) {
      this.queueTurnSettlement(sessionId, newStatus)
    }
    if (goalUpdate) this.rt.publish(sessionId, { type: 'goal_updated', goal: goalUpdate })
    this.endAntigravityGoal(sessionId, session, newStatus)
  }

  private endAntigravityGoal(sessionId: string, session: BackendSession | undefined, status: SessionStatus): void {
    const threadId = session?.agentSessionId
    if (session?.backendId !== 'antigravity' || !threadId || isSessionBusyStatus(status)) return
    if (this.rt.antigravityGoals.endTurn(threadId)) this.rt.publish(sessionId, { type: 'goal_cleared', threadId })
  }
}
