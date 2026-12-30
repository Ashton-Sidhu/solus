import { activityFor } from '../../data/activity/activity'
import { createLogger } from '../../logger'
import { linkSessionOutput } from '../../data/tasks/task-attachments'
import { asyncQuestionStore } from '../../data/sessions/async-questions'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { clearForeignTaskSnapshot } from '../../data/tasks/foreign-tasks'
import { getIndexedSession, persistIndexedSessionStart } from '../../db/session-indexer'
import { completeSessionHandoff, registerSessionLineage, replaceSessionLineageThread, sessionIdOfThread } from '../../data/sessions/session-lineage'
import { emitSessionDigestChanged } from '../../data/sessions/session-digests'
import type { AgentBackend, RunHandle } from '../agents/agent-backend'
import type { BackendSession, NormalizedEvent, PromptVia, ThreadGoal } from '@solus/contracts/types'
import { encodePathAsFolder, isSessionBusyStatus } from '@solus/contracts/types'
import { failureOfErrorEvent, failureOfRunError } from '../agents/turn-failure'
import { indexLivePlan } from '../../plans/plan-index'
import type { SessionRunRequest, SessionRuntime } from '../session-runtime'
import { eventHasQuestionId } from './input-requests'
import type { PendingStart } from './run-launcher'
import type { BackgroundSessionTitleRequest } from './background-session-title'
import { linkPreparedTask } from './run-task-context'
import { antigravityGoalObjective, offersAdvertisedCommand } from './antigravity-goals'
import type { TrackedTask } from './background-work'
import { isServiceTurnNow } from '../service-runs/service-turns'
import type { TurnOutcome } from './derived-status'
import type { ActivityKind } from '@solus/contracts/activity'
import { turnActivity } from '../../git/turn-activity'
import { measureReplyVisuals } from '../../data/works/reply-visuals'

const log = createLogger('SessionRuntime', 'provider-events.ts')

function exitOutcome(isStopped: boolean, code: number | null, signal: string | null): TurnOutcome {
  if (isStopped) return 'interrupted'
  if (code === 0) return 'completed'
  if (signal === 'SIGINT' || signal === 'SIGKILL') return 'interrupted'
  return code === null ? 'dead' : 'failed'
}

type BackgroundTaskStarted = Extract<NormalizedEvent, { type: 'background_task_started' }>

function trackedTask(event: BackgroundTaskStarted, threadId: string, backend: AgentBackend, sessionId: string): Omit<TrackedTask, 'awaited'> {
  return {
    taskId: event.taskId, threadId, backendId: backend.id, awaitable: !!event.awaitable,
    ...(isServiceTurnNow(sessionId) && { byService: true }),
    personKey: backend.getSessionHandle(threadId)?.personKey,
    ...(event.kind && { kind: event.kind }),
    ...(event.description && { description: event.description }),
    ...(event.lineageTask && { lineageToolUseId: event.toolUseId ?? event.taskId }),
  }
}

export class ProviderEvents {
  private registeredLineageThreads = new Set<string>()
  private indexedThreadStarts = new Map<string, string>()

  private recordingAutoFallbacks = new Set<string>()

  constructor(private readonly rt: SessionRuntime) {}

  private async recordAutoFallback(sessionId: string, providerSessionId: string, fallback: NonNullable<Extract<NormalizedEvent, { type: 'session_init' }>['claudeAutoFallback']>): Promise<void> {
    if (this.recordingAutoFallbacks.has(providerSessionId)) return
    this.recordingAutoFallbacks.add(providerSessionId)
    const subject = { kind: 'session', id: sessionId } as const
    const at = Date.now()
    try {
      const history = await activityFor(ANY_ORGANIZATION, subject, { kind: 'claude_auto_fallback' })
      if (history.some((activity) => activity.kind === 'claude_auto_fallback' && activity.providerSessionId === providerSessionId)) return
      await this.rt.recordActivity(subject, null, { kind: 'claude_auto_fallback', providerSessionId, ...fallback }, at)
    } catch (error) {
      log.warn('claude_auto_fallback_notice_failed', { sessionId, error: String(error) })
    } finally {
      this.recordingAutoFallbacks.delete(providerSessionId)
    }
  }

  endBackgroundWait(sessionId: string): void {
    const session = this.rt.activeSessions.get(sessionId)
    if (session?.status !== 'background' || this.rt.backgroundTasks.holds(sessionId, session.agentSessionId)) return
    if (this.rt.statuses.holdsOutsideRun(sessionId)) return
    this.rt.statuses.refresh(sessionId)
    if (!this.rt.backgroundTasks.ofThread(sessionId, session.agentSessionId).length) this.rt.activeSessions.delete(sessionId)
    this.rt.orchestration?.received.backgroundEnded(sessionId)
  }

  private async defineCodexGoal(sessionId: string, threadId: string, objective: string, run: SessionRunRequest | undefined): Promise<void> {
    try {
      await this.rt.history.setThreadGoal('codex', { threadId, objective, status: 'active' }, { actor: run?.actor, permissionMode: run?.input.permissionMode })
    } catch (error) {
      log.warn('first_goal_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private beginAntigravityGoal(backend: AgentBackend, sessionId: string, threadId: string, initializedRun: SessionRunRequest | undefined): void {
    const run = this.rt.activeRunRequests.get(sessionId) ?? initializedRun
    if (backend.id !== 'antigravity' || !run) return
    this.rt.antigravityGoals.beginTurn(
      threadId,
      antigravityGoalObjective(run.options),
      async () => offersAdvertisedCommand(backend, 'goal', run.input.workingDirectory, (await this.rt.seatForTurn(run.actor, backend.id)) ?? undefined),
      (goal) => this.rt.publish(sessionId, { type: 'goal_updated', goal }),
    )
  }

  private runWorks(sessionId: string, backend: AgentBackend, handle: RunHandle | undefined, newTurnId?: string): boolean {
    const current = this.rt.turns.current(sessionId)
    const turn = (handle && this.rt.turns.ofRun(handle)) ?? current
    if (turn && turn !== current) return false
    if (turn?.outcome === 'interrupted') return false
    if (turn && !turn.isSettled) {
      turn.markRunning()
      return true
    }
    const opened = this.rt.turns.begin(sessionId, { id: newTurnId, phase: 'running' })
    if (handle) this.rt.launcher.stopsWithTurn(opened, sessionId, backend, handle)
    return true
  }

  private previousSession(threadId: string): BackendSession | undefined {
    const sessionId = this.rt.agentSessionToSession.get(threadId)
    return sessionId ? this.rt.handoffs.previousWork.get(sessionId)?.get(threadId) : undefined
  }

  private releasePreviousWork(sessionId: string, threadId: string, backend: AgentBackend, ended = false): void {
    if (backend.hasBackgroundTasks?.(threadId)) return
    const taskIds = this.rt.backgroundTasks.ofThread(sessionId, threadId)
    if (!ended && (taskIds.length || backend.isSessionRunning(threadId))) return
    const work = this.rt.handoffs.previousWork.get(sessionId)
    work?.delete(threadId)
    if (!work?.size) this.rt.handoffs.previousWork.delete(sessionId)
    for (const taskId of taskIds) this.rt.backgroundTasks.settle(sessionId, taskId, 'killed', 'host')
  }

  private previousEvent(threadId: string, backend: AgentBackend, event: NormalizedEvent): void {
    const session = this.previousSession(threadId)
    if (!session) return
    if (event.type === 'background_task_started') {
      this.rt.backgroundTasks.start(session.sessionId, trackedTask(event, threadId, backend, session.sessionId))
      this.rt.publish(session.sessionId, event)
    } else if (event.type === 'background_task_settled') {
      if (this.rt.backgroundTasks.settle(session.sessionId, event.taskId, event.status, 'provider')) this.rt.publish(session.sessionId, event)
      this.releasePreviousWork(session.sessionId, threadId, backend)
    } else if (event.type === 'task_complete') {
      const handle = backend.getSessionHandle(threadId)
      if (handle) handle.resultText = event.result
    } else if (event.type === 'permission_request' || event.type === 'question_request' || event.type === 'plan') {
      backend.permissions.clearPendingForSession(threadId)
    }
  }

  private previousRunEnded(threadId: string | null, backend: AgentBackend): boolean {
    if (!threadId || !this.rt.handoffs.previousThreads.has(threadId)) return false
    backend.permissions.clearPendingForSession(threadId)
    const session = this.previousSession(threadId)
    if (session) this.releasePreviousWork(session.sessionId, threadId, backend, true)
    return true
  }

  forgetBackgroundTask(sessionId: string, task: TrackedTask, status: 'failed' | 'killed'): void {
    if (!this.rt.backgroundTasks.settle(sessionId, task.taskId, status, 'host')) return
    const backend = this.rt.backendFor(task.backendId)
    if (this.rt.handoffs.previousThreads.has(task.threadId)) {
      this.releasePreviousWork(sessionId, task.threadId, backend)
      return
    }
    this.afterTaskSettled(sessionId, backend.getSessionHandle(task.threadId), true)
  }

  private afterTaskSettled(sessionId: string, eventHandle: RunHandle | undefined, endsWait: boolean): void {
    if (eventHandle) return
    if (endsWait) this.endBackgroundWait(sessionId)
    const session = this.rt.activeSessions.get(sessionId)
    if (session && !this.rt.backgroundTasks.ofThread(sessionId, session.agentSessionId).length
      && !isSessionBusyStatus(session.status) && session.status !== 'background') {
      this.rt.activeSessions.delete(sessionId)
    }
    if (endsWait) this.rt.scheduler.processQueueForSession(sessionId)
  }

  wire(backend: AgentBackend): void {
    backend.on('session-index-updated', (event) => {
      this.rt.emit('session-index-updated', event)
    })
    backend.on('normalized', (agentSessionId: string | null, event: NormalizedEvent) => {
      if (!agentSessionId) return
      const eventHandle = backend.getSessionHandle(agentSessionId)
      if (eventHandle?.persistence === 'ephemeral') return

      if (event.type === 'usage_limits') {
        this.rt.usageLimits.applyWindows(backend.id, event.windows)
        return
      }

      if (this.rt.handoffs.previousThreads.has(agentSessionId)) {
        this.previousEvent(agentSessionId, backend, event)
        return
      }

      let initializedGoal: ThreadGoal | null = null


      if (event.type === 'session_init') {
        backend.permissions.setCurrentSessionId?.(event.sessionId)
        const initHandle = backend.getSessionHandle(event.sessionId)
        const pendingStart = initHandle ? this.rt.launcher.pendingStarts.get(initHandle) : undefined
        const firstDispatchRun = pendingStart?.run.input.agentSessionId && !pendingStart.run.input.forked
          ? undefined
          : pendingStart?.run
        const initSessionId = initHandle?.sessionId
          ?? pendingStart?.run.sessionId
          ?? this.rt.agentSessionToSession.get(event.sessionId)
        if (!initSessionId) {
          log.warn('session_init_without_session', { agentSessionId: event.sessionId, provider: backend.id })
          return
        }
        const alreadyRegistered = this.registeredLineageThreads.has(event.sessionId)
          && this.rt.agentSessionToSession.get(event.sessionId) === initSessionId
        if (!alreadyRegistered) {
          const registered = registerSessionLineage({
            sessionId: initSessionId,
            provider: backend.id,
            providerSessionId: event.sessionId,
            cwd: pendingStart?.run.input.workingDirectory
              ?? this.rt.activeSessions.get(initSessionId)?.runInput?.workingDirectory
              ?? getIndexedSession(event.sessionId)?.cwd
              ?? '~',
          })
          if (registered.sessionId !== initSessionId) {
            log.warn('session_init_id_already_registered', {
              sessionId: registered.sessionId,
              proposedSessionId: initSessionId,
              agentSessionId: event.sessionId,
              provider: backend.id,
            })
          }
          const sourceRun = pendingStart?.run ?? this.rt.activeRunRequests.get(initSessionId)
          if (sourceRun?.input.forked && sourceRun.input.agentSessionId
            && registered.active.providerSessionId === sourceRun.input.agentSessionId) {
            replaceSessionLineageThread({
              sessionId: initSessionId, provider: backend.id,
              sourceThreadId: sourceRun.input.agentSessionId,
              providerSessionId: event.sessionId, cwd: sourceRun.input.workingDirectory,
            })
          }
          this.registeredLineageThreads.add(event.sessionId)
        }
        this.rt.agentSessionToSession.set(event.sessionId, initSessionId)
        const pendingHandoff = this.rt.handoffs.pendingHandoffs.get(initSessionId)
        let didCompleteHandoff = false
        if (pendingHandoff) {
          const handoffCwd = pendingStart?.run.input.workingDirectory
            ?? this.rt.activeSessions.get(initSessionId)?.runInput?.workingDirectory
            ?? getIndexedSession(event.sessionId)?.cwd
            ?? '~'
          try {
            completeSessionHandoff(initSessionId, backend.id, event.sessionId, handoffCwd)
            this.rt.handoffs.pendingHandoffs.delete(initSessionId)
            didCompleteHandoff = true
          } catch (error) {
            log.error('session_handoff_binding_failed', {
              sessionId: initSessionId,
              agentSessionId: event.sessionId,
              provider: backend.id,
              error: error instanceof Error ? error.message : String(error),
            })
          }
        }
        let initializedRun = pendingStart?.run
        if (initHandle) {
          if (pendingStart) {
            this.rt.launcher.pendingStarts.delete(initHandle)
            initializedRun = {
              ...pendingStart.run,
              target: { kind: 'session', sessionId: initSessionId },
              input: {
                ...pendingStart.run.input,
                agentSessionId: event.sessionId,
                forked: false,
              },
            }
            this.rt.activeRunRequests.set(initSessionId, initializedRun)
            const startedRun = this.rt.runExchanges(initializedRun)
            if (startedRun) this.rt.orchestration?.received.sessionStarted(startedRun, initializedRun.input.workingDirectory)
            const started: Parameters<PendingStart['resolve']>[0] = { agentSessionId: event.sessionId }
            if (pendingStart.run.options.issueId) started.taskId = pendingStart.run.options.issueId
            pendingStart.resolve(started)
          }
        }
        const existingSession = this.rt.activeSessions.get(initSessionId)
        const runReqInput = this.rt.activeRunRequests.get(initSessionId)?.input ?? initializedRun?.input
        const restartRun = this.rt.restarts.restartRuns?.get(initSessionId)
        if (restartRun && !this.rt.isShuttingDown) {
          this.rt.restarts.restartRuns?.save({ ...restartRun, input: { ...restartRun.input, agentSessionId: event.sessionId }, state: 'running' })
        }
        const indexedStart = runReqInput ? `${runReqInput.model}\u0000${runReqInput.reasoningEffort}` : null
        if (runReqInput && indexedStart && this.indexedThreadStarts.get(event.sessionId) !== indexedStart) {
          this.indexedThreadStarts.set(event.sessionId, indexedStart)
          this.rt.statuses.recordStatusWritten.set(initSessionId, 'running')
          const forkSource = firstDispatchRun?.input.forked ? firstDispatchRun.input.agentSessionId : null
          persistIndexedSessionStart(
            event.sessionId,
            backend.id,
            runReqInput.workingDirectory,
            encodePathAsFolder(runReqInput.workingDirectory),
            runReqInput.model,
            runReqInput.reasoningEffort,
            firstDispatchRun?.options.displayPrompt ?? firstDispatchRun?.options.prompt ?? null,
            runReqInput.gitContext?.branch ?? null,
            firstDispatchRun?.place && { ...firstDispatchRun.place, messageId: firstDispatchRun.delegation?.messageId, createdAt: firstDispatchRun.delegation?.createdAt },
            firstDispatchRun?.startedBy,
            didCompleteHandoff || forkSource ? () => {
              if (didCompleteHandoff) this.rt.emit('session-provider-changed', { sessionId: initSessionId })
              if (!forkSource) return
              const sourceId = sessionIdOfThread(forkSource)
              if (sourceId !== initSessionId) void emitSessionDigestChanged(sourceId).catch((error) => {
                log.warn('fork_lineage_notify_failed', { sessionId: initSessionId, error: String(error) })
              })
            } : undefined,
            this.rt.sessionFolders.recordFields(initSessionId),
          )
        }
        if (existingSession) {
          existingSession.backendId = backend.id
          existingSession.agentSessionId = event.sessionId
          existingSession.lastActivityAt = Date.now()
          existingSession.runInput ??= runReqInput
          existingSession.gitContext ??= runReqInput?.gitContext ?? undefined
          if ((existingSession.status === 'connecting' || !isSessionBusyStatus(existingSession.status))
            && this.runWorks(initSessionId, backend, initHandle)) {
            this.rt.statuses.refresh(initSessionId)
          }
        } else if (this.runWorks(initSessionId, backend, initHandle, initializedRun?.options.clientPromptId)) {
          this.rt.activeSessions.set(initSessionId, {
            sessionId: initSessionId,
            agentSessionId: event.sessionId,
            backendId: backend.id,
            status: 'running',
            pendingInputEvents: [],
            lastActivityAt: Date.now(),
            runInput: runReqInput,
            gitContext: runReqInput?.gitContext ?? undefined,
          })
          this.rt.emit('session-status', { sessionId: initSessionId, agentSessionId: event.sessionId, status: 'running', at: Date.now() })
        }
        if (backend.id === 'claude-code' && event.claudeAutoFallback) {
          void this.recordAutoFallback(initSessionId, event.sessionId, event.claudeAutoFallback)
        }
        const goalObjective = initializedRun?.options.goalObjective
        if (backend.id === 'claude-code' && goalObjective) {
          initializedGoal = this.rt.claudeGoals.get(event.sessionId)
            ?? this.rt.claudeGoals.create({ threadId: event.sessionId, objective: goalObjective })
        }
        if (backend.id === 'codex' && goalObjective) void this.defineCodexGoal(initSessionId, event.sessionId, goalObjective, initializedRun)
        this.beginAntigravityGoal(backend, initSessionId, event.sessionId, initializedRun)
        if (firstDispatchRun?.options.issueId) {
          void linkPreparedTask(firstDispatchRun, initSessionId)
        }
        if (firstDispatchRun && !firstDispatchRun.input.forked && !pendingHandoff) {
          const naming: BackgroundSessionTitleRequest = {
            sessionId: initSessionId,
            isNewSession: true,
            prompt: firstDispatchRun.options.displayPrompt ?? firstDispatchRun.options.prompt,
            cwd: firstDispatchRun.input.workingDirectory,
            preferences: firstDispatchRun.input.executionPreferences,
            images: { imageAttachments: firstDispatchRun.options.imageAttachments, imageAttachmentRefs: firstDispatchRun.options.imageAttachmentRefs },
          }
          if (firstDispatchRun.title) naming.title = firstDispatchRun.title
          if (firstDispatchRun.actor) naming.actor = firstDispatchRun.actor
          this.rt.emit('session-started', naming)
        }
        this.rt.statuses.notifyActiveWork()
      }

      const sessionId = this.rt.agentSessionToSession.get(agentSessionId)
      if (sessionId && event.type !== 'rate_limit') {
        turnActivity.observe(sessionId, event)
        this.rt.sessionFolders.observe(sessionId, event)
        this.rt.sessionEmitter.onEvent(sessionId, event)
        this.rt.runFollowers.observe(sessionId, event)
      }
      if (sessionId && event.type === 'background_task_started') {
        this.rt.backgroundTasks.start(sessionId, trackedTask(event, agentSessionId, backend, sessionId))
        log.info('task_started', { taskId: event.taskId, sessionId, inFlight: this.rt.backgroundTasks.tasksOf(sessionId).length, awaitable: !!event.awaitable })
      }
      if (sessionId && event.type === 'background_task_settled') {
        this.rt.backgroundTasks.settle(sessionId, event.taskId, event.status, 'provider')
        log.info('task_settled', { taskId: event.taskId, status: event.status, sessionId, inFlight: this.rt.backgroundTasks.tasksOf(sessionId).length })
      }
      const session = sessionId ? this.rt.activeSessions.get(sessionId) : undefined
      if (session) {
        session.lastActivityAt = Date.now()
        const runTurn = (eventHandle && this.rt.turns.ofRun(eventHandle)) ?? this.rt.turns.current(session.sessionId)

        if (event.type === 'error' && event.kind === 'auth') {
          this.rt.expireSeatForTurn(this.rt.activeRunRequests.get(session.sessionId)?.actor, backend.id, event.message)
        }

        if (runTurn && event.type === 'error' && event.isError) runTurn.failure = failureOfErrorEvent(event)
        else if (runTurn?.failure && (event.type === 'text_chunk' || event.type === 'assistant_message' || event.type === 'tool_call') && !event.parentToolUseId) {
          runTurn.failure = null
        }

        if (event.type === 'session_changed_files_updated') {
          this.rt.reportToActiveRun(session.sessionId, (run) => this.rt.orchestration?.received.runEvent(run, event))
        } else if (event.type === 'question_request' && event.responseMode === 'message') {
          if (!asyncQuestionStore.saveQuestion(session.sessionId, agentSessionId, event)) return
          this.rt.statuses.questionsChanged(agentSessionId, session.sessionId)
          const question = event
          this.rt.reportToActiveRun(session.sessionId, (run) => this.rt.orchestration?.received.questionAsked(run, question))
        } else if (event.type === 'permission_request' || event.type === 'question_request') {
          session.hasPendingInput = true
          session.pendingInputEvents.push(event)
          this.rt.inputRequests.questionIdToSession.set(event.questionId, session.sessionId)
          this.rt.statuses.refresh(session.sessionId)
          this.rt.reportToActiveRun(session.sessionId, (run) => this.rt.orchestration?.received.inputRequested(run, event))
        } else if (event.type === 'plan') {
          const cwd = session.runInput?.workingDirectory ?? getIndexedSession(agentSessionId)?.cwd ?? '~'
          if (event.planToolUseId && event.planContent.trim()) {
            const planToolUseId = event.planToolUseId
            void indexLivePlan({
              provider: backend.id,
              sessionId: session.sessionId,
              threadId: agentSessionId,
              planToolUseId,
              projectPath: encodePathAsFolder(cwd),
              cwd,
              timestamp: Date.now(),
              planFilePath: event.planFilePath || undefined,
              content: event.planContent,
            }).catch((error) => {
              log.warn('plan_index_live_failed', { agentSessionId, planToolUseId, error: String(error) })
            })
          }
          if (event.planToolUseId) {
            void linkSessionOutput(ANY_ORGANIZATION, session.sessionId, {
              kind: 'plan',
              targetScope: session.sessionId,
              targetKey: event.planToolUseId,
            }).catch((error) => {
              log.warn('task_plan_link_failed', {
                sessionId: session.sessionId,
                planToolUseId: event.planToolUseId,
                error: error instanceof Error ? error.message : String(error),
              })
            })
          }
          session.hasPendingInput = true
          session.pendingInputEvents.push(event)
          this.rt.inputRequests.questionIdToSession.set(event.questionId, session.sessionId)
          const status = this.rt.statuses.pendingInputStatus(session)
          this.rt.statuses.refresh(session.sessionId)
          this.rt.reportToActiveRun(session.sessionId, (run) => {
            this.rt.orchestration?.received.runEvent(run, event)
            if (status === 'awaiting_input' || status === 'awaiting_plan') this.rt.orchestration?.received.inputRequested(run, event)
          })
        } else if (event.type === 'permission_resolved') {
          this.rt.inputRequests.nameDecision(event)
          session.pendingInputEvents = session.pendingInputEvents.filter(
            (pendingEvent) => !eventHasQuestionId(pendingEvent, event.questionId),
          )
          this.rt.inputRequests.questionIdToSession.delete(event.questionId)
          session.hasPendingInput = session.pendingInputEvents.length > 0
          this.rt.statuses.refresh(session.sessionId)
        }

        if (event.type === 'work_created' || event.type === 'artifact_created') {
          this.rt.reportToActiveRun(session.sessionId, (run) => this.rt.orchestration?.received.runEvent(run, event))
        }

        if (event.type === 'background_task_started' && !isSessionBusyStatus(session.status)
          && this.runWorks(session.sessionId, backend, eventHandle)) {
          this.rt.statuses.refresh(session.sessionId)
        }

        if (event.type === 'background_task_settled') {
          this.afterTaskSettled(session.sessionId, eventHandle, event.status === 'stopped' || event.status === 'killed')
        }

        if (event.type === 'task_complete') {
          const handle = backend.getSessionHandle(agentSessionId)
          if (handle) handle.resultText = event.result
        }

        const endsCurrentTurn = !runTurn || (runTurn === this.rt.turns.current(session.sessionId) && runTurn.outcome !== 'interrupted')
        if (event.type === 'task_complete' && endsCurrentTurn) {
          const endedTurn = runTurn ?? this.rt.turns.begin(session.sessionId, { phase: 'running' })
          void this.rt.sessionFolders.attachObserved(session.sessionId)
          this.rt.activeRunRequests.delete(session.sessionId)
          const isAwaitingReplies = this.rt.statuses.holdsOutsideRun(session.sessionId)
          const inFlight = this.rt.backgroundTasks.ofThread(session.sessionId, session.agentSessionId).length
          if (isAwaitingReplies || inFlight) {
            const holds = isAwaitingReplies || this.rt.backgroundTasks.holds(session.sessionId, session.agentSessionId)
            log.info('turn_complete_tasks_in_flight', { sessionId: session.sessionId, inFlight, isAwaitingReplies, holds })
            this.rt.statuses.endTurn(session.sessionId, 'completed', endedTurn)
            this.rt.scheduler.processQueueForSession(session.sessionId)
          } else if (this.rt.scheduler.hasReadyQueuedRequest(session.sessionId)) {
            log.info('turn_complete_queue_takes_over', { sessionId: session.sessionId })
            endedTurn.handOverToQueue(true)
            this.rt.statuses.queueTurnSettlement(session.sessionId, 'completed', endedTurn)
          } else {
            this.rt.statuses.endTurn(session.sessionId, 'completed', endedTurn)
          }
        }

        if (event.type === 'rate_limit') {
          const rateLimitEvent = this.rt.rateLimitPark.rateLimits.record(session.sessionId, this.rt.rateLimitPark.prepareRateLimit(backend.id, event))
          if (!rateLimitEvent) return
          event = rateLimitEvent
        }

        if (event.type === 'rate_limit' && event.status !== 'allowed' && !event.isUsingOverage
          && runTurn?.signal.aborted) {
          this.rt.rateLimitPark.rateLimits.clear(session.sessionId)
          return
        }

        if (event.type === 'rate_limit' && event.status !== 'allowed' && !event.isUsingOverage) {
          const run = this.rt.activeRunRequests.get(session.sessionId)
          const deferCurrentRun = event.deferCurrentRun === true && !!run
          this.rt.rateLimitPark.scheduleRateLimitRelease(session.sessionId, event.resetsAt)
          if (deferCurrentRun) {
            return
          }

          this.rt.sessionEmitter.acceptRateLimit(session.sessionId, event.rateLimitType)
          if (run?.input.rateLimitBehavior === 'queue') {
            this.rt.rateLimitPark.queueActiveRateLimitedRequest(session.sessionId)
          }
          this.rt.statuses.park(session.sessionId, runTurn)
          const parked = run ? this.rt.runExchanges(run) : null
          if (parked) this.rt.orchestration?.received.runRateLimited(parked, { resetsAt: event.resetsAt === null ? undefined : event.resetsAt * 1000, limitType: event.rateLimitType })
        }
      }

      if (!session && event.type === 'rate_limit') {
        if (!sessionId) return
        const rateLimitEvent = this.rt.rateLimitPark.rateLimits.record(sessionId, this.rt.rateLimitPark.prepareRateLimit(backend.id, event))
        if (!rateLimitEvent) return
        event = rateLimitEvent
      }

      if (!sessionId) return
      this.rt.inputRequests.stampTurnAuthor(sessionId, event)
      this.rt.activity.observe(sessionId, event)


      if (event.type === 'browser_snapshot_captured' || event.type === 'browser_recording_captured') {
        const kind: ActivityKind = event.type === 'browser_snapshot_captured'
          ? { kind: 'browser_captured', snapshot: event.snapshot }
          : { kind: 'browser_recorded', recording: event.recording }
        const actor = this.rt.activeRunRequests.get(sessionId)?.actor ?? null
        void this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, kind, undefined, { sessionId, provider: backend.id })
        return
      }

      if (event.type === 'text_chunk') {
        const streamingMode = this.rt.activeRunRequests.get(sessionId)?.input.executionPreferences?.responseStreamingMode
          ?? DEFAULT_EXECUTION_PREFERENCES.responseStreamingMode
        for (const delivered of this.rt.responseText.append(sessionId, event, streamingMode, Date.now())) {
          this.rt.publish(sessionId, delivered)
        }
        return
      }

      if (backend.id === 'claude-code' && event.type === 'task_complete') {
        const goal = this.rt.claudeGoals.recordCompletedTurn(agentSessionId, event.usage, event.durationMs)
        if (goal) this.rt.publish(sessionId, { type: 'goal_updated', goal: this.rt.goalHolds.shown(goal) })
      }
      if (backend.id === 'claude-code' && event.type === 'usage' && event.partialTurn) {
        const goal = this.rt.claudeGoals.recordCompletedTurn(agentSessionId, event.partialTurn.usage, event.partialTurn.durationMs ?? 0)
        if (goal) this.rt.publish(sessionId, { type: 'goal_updated', goal })
      }

      if (event.type === 'assistant_message' && event.text && !event.parentToolUseId) measureReplyVisuals(event.text)
      this.rt.publish(sessionId, event.type === 'goal_updated' ? { ...event, goal: this.rt.goalHolds.shown(event.goal) } : event)
      if (initializedGoal) this.rt.publish(sessionId, { type: 'goal_updated', goal: initializedGoal })
    })

    backend.on('exit', (agentSessionId: string | null, code: number | null, signal: string | null, run?: RunHandle) => {
      if (this.previousRunEnded(agentSessionId ?? run?.agentSessionId ?? null, backend)) return
      if (agentSessionId) this.rt.inputRequests.expirePendingInput(backend, agentSessionId)

      const exitedRuns = run ? [run] : agentSessionId ? [] : backend.getPendingHandles()
      const namedSessionId = agentSessionId ? this.rt.agentSessionToSession.get(agentSessionId) : undefined
      const settledSessionIds = namedSessionId
        ? [namedSessionId]
        : [...new Set(
            exitedRuns
              .map((handle) => handle.sessionId)
              .filter((id): id is string => !!id),
          )]

      for (const handle of exitedRuns) {
        const pending = this.rt.launcher.pendingStarts.get(handle)
        if (pending) {
          this.rt.launcher.pendingStarts.delete(handle)
          pending.reject(new Error(`Run exited before session_init`))
        }
      }

      for (const sessionId of settledSessionIds) {
        const current = this.rt.turns.current(sessionId)
        const exitTurn = (run && this.rt.turns.ofRun(run)) ?? current
        if (exitTurn && exitTurn !== current) {
          this.rt.statuses.queueTurnSettlement(sessionId, exitOutcome(exitTurn.signal.aborted, code, signal), exitTurn)
          this.rt.scheduler.processQueueForSession(sessionId)
          continue
        }
        this.rt.flushPendingSession(sessionId)
        this.rt.missingRunCounts.delete(sessionId)

        const rateLimitEvent = this.rt.rateLimitPark.currentRateLimitEvent(sessionId)
        const hasPendingRateLimit = rateLimitEvent != null
        const exitWasRateLimited = hasPendingRateLimit && rateLimitEvent.deferCurrentRun !== true
        const outcome = exitOutcome(!!exitTurn?.signal.aborted, code, signal)
        const exited = this.rt.activeSessions.get(sessionId)
        const hasBackgroundWork = !!agentSessionId && !!backend.hasBackgroundTasks?.(agentSessionId)
        if (!hasBackgroundWork) {
          const exitedThreadId = agentSessionId ?? run?.agentSessionId ?? exited?.agentSessionId
          for (const taskId of this.rt.backgroundTasks.ofThread(sessionId, exitedThreadId)) {
            this.rt.backgroundTasks.settle(sessionId, taskId, 'killed', 'host')
          }
        }
        this.rt.sessionEmitter.recordTerminal(
          sessionId,
          exitWasRateLimited || outcome === 'completed' ? 'ok' : outcome === 'interrupted' ? 'interrupted' : 'error',
        )

        const turn = exitTurn ?? this.rt.turns.begin(sessionId, { phase: 'running' })
        if (exitWasRateLimited) turn.park()
        else turn.settle(outcome)
        turn.handOverToQueue(false)
        const newStatus = this.rt.statuses.derive(sessionId)

        if (agentSessionId) {
          try { this.rt.handoffs.handoffCarry.settle(agentSessionId, newStatus, this.rt.turnLog.get(sessionId) ?? [], Date.now()) }
          catch (error) { log.error('handoff_carry_save_failed', { sessionId, error: String(error) }) }
        }
        this.rt.turnLog.delete(sessionId)
        const queueWillTakeOver = (newStatus === 'interrupted' || newStatus === 'completed') && this.rt.scheduler.hasReadyQueuedRequest(sessionId)
        if (!queueWillTakeOver) this.rt.statuses.refresh(sessionId)
        else if (exited) {
          if (newStatus === 'completed') turn.handOverToQueue(true)
          this.rt.statuses.queueTurnSettlement(sessionId, newStatus === 'completed' ? 'completed' : 'interrupted', turn)
        }
        if (newStatus === 'background' && !hasBackgroundWork) this.rt.restarts.restartRuns?.remove(sessionId)

        if (!hasPendingRateLimit) {
          if (newStatus !== 'background' && !hasBackgroundWork) this.rt.activeSessions.delete(sessionId)
          this.rt.activeRunRequests.delete(sessionId)
        }

        if (!exitWasRateLimited && (outcome === 'failed' || outcome === 'dead')) {
          this.rt.emitError(sessionId, backend.getEnrichedError(agentSessionId, code))
        }

        this.rt.scheduler.processQueueForSession(sessionId)
      }
    })

    backend.on('background-task-completed', (agentSessionId: string, prompt: string, via: PromptVia | undefined) => {
      if (this.rt.handoffs.previousThreads.has(agentSessionId)) return
      const sessionId = this.rt.sessionOfThread(agentSessionId)
      if (!sessionId) return
      const exchangeIds = this.rt.orchestration?.received.backgroundExchangeIds(sessionId)
      void this.rt.dispatch.promptSession(sessionId, prompt, 'queue', { via, exchangeIds }).then(() => {
        this.rt.scheduler.processQueueForSession(sessionId)
      }).catch((error) => {
        log.warn('background_task_wake_failed', { agentSessionId, error: error instanceof Error ? error.message : String(error) })
        const sessionId = this.rt.agentSessionToSession.get(agentSessionId)
        if (sessionId && !this.rt.handoffs.previousThreads.has(agentSessionId)) this.endBackgroundWait(sessionId)
      })
    })

    backend.on('thread-handed-off', (agentSessionId: string, model: string | null) => {
      if (this.rt.handoffs.previousThreads.has(agentSessionId)) return
      const sessionId = this.rt.sessionOfThread(agentSessionId)
      const actor = sessionId ? this.rt.activeRunRequests.get(sessionId)?.actor : undefined
      if (!sessionId || !actor) return
      const handedOff: Extract<ActivityKind, { kind: 'agent_switched' }> = { kind: 'agent_switched', provider: backend.id, fromProvider: backend.id }
      if (model) handedOff.model = model
      void this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, handedOff)
    })

    backend.on('background-work-ended', (agentSessionId: string) => {
      if (this.rt.handoffs.previousThreads.has(agentSessionId)) {
        const session = this.previousSession(agentSessionId)
        if (session) this.releasePreviousWork(session.sessionId, agentSessionId, backend)
        return
      }
      const sessionId = this.rt.agentSessionToSession.get(agentSessionId)
      if (!sessionId) return
      this.endBackgroundWait(sessionId)
      this.rt.scheduler.processQueueForSession(sessionId)
    })

    backend.on('error', (agentSessionId: string | null, err: Error, run?: RunHandle) => {
      if (this.previousRunEnded(agentSessionId ?? run?.agentSessionId ?? null, backend)) return
      if (agentSessionId) this.rt.inputRequests.expirePendingInput(backend, agentSessionId)

      const failedRuns = run ? [run] : agentSessionId ? [] : backend.getPendingHandles()
      const namedSessionId = agentSessionId ? this.rt.agentSessionToSession.get(agentSessionId) : undefined
      const failedSessionIds = namedSessionId
        ? [namedSessionId]
        : [...new Set(
            failedRuns
              .map((handle) => handle.sessionId)
              .filter((id): id is string => !!id),
          )]

      for (const handle of failedRuns) {
        const pending = this.rt.launcher.pendingStarts.get(handle)
        if (pending) {
          this.rt.launcher.pendingStarts.delete(handle)
          pending.reject(err)
        }
      }

      for (const sessionId of failedSessionIds) {
        const current = this.rt.turns.current(sessionId)
        const failedTurn = (run && this.rt.turns.ofRun(run)) ?? current
        const outcome = failedTurn?.signal.aborted ? 'interrupted' : 'dead'
        if (failedTurn) failedTurn.failure ??= failureOfRunError(err)
        if (failedTurn && failedTurn !== current) {
          this.rt.statuses.queueTurnSettlement(sessionId, outcome, failedTurn)
          continue
        }
        this.rt.sessionEmitter.recordTerminal(sessionId, 'error')
        const rateLimitEvent = this.rt.rateLimitPark.currentRateLimitEvent(sessionId)
        this.rt.missingRunCounts.delete(sessionId)

        if (rateLimitEvent) {
          this.rt.statuses.park(sessionId, failedTurn)
          this.rt.publish(sessionId, rateLimitEvent)
          continue
        }

        this.rt.statuses.endTurn(sessionId, outcome, failedTurn)
        this.rt.activeSessions.delete(sessionId)
        this.rt.activeRunRequests.delete(sessionId)
        clearForeignTaskSnapshot(sessionId)

        const enriched = backend.getEnrichedError(agentSessionId, null)
        enriched.message = err.message
        this.rt.emitError(sessionId, enriched)
      }
    })
  }
}
