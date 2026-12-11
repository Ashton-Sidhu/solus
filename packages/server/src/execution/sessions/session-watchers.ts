import { createLogger } from '../../logger'
import { actingPreferences } from '../person-settings'
import { readIssuesOfSession } from '../../data/tasks/task-sessions'
import { asyncQuestionStore } from '../../data/sessions/async-questions'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { settleSetupCard } from '@solus/contracts/setup-card'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { getIndexedSession } from '../../db/session-indexer'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import type { IpcContext, SessionRunInput, RuntimeSessionInfo, WatchSessionInput, WatchSessionResult } from '@solus/contracts/types'
import { sessionActivityStateOf, type SessionActiveTurn, type SessionActivity } from '@solus/contracts/presence'
import { activeTurnFor } from '../../presence/presence-manager'
import type { SessionRuntime } from '../session-runtime'
import { turnReplay } from './turn-replay'

const log = createLogger('SessionRuntime', 'session-watchers.ts')

export class SessionWatchers {
  watches = new Map<string, Set<string>>()

  constructor(private readonly rt: SessionRuntime) {}

  watchSession(input: WatchSessionInput, clientId: string): WatchSessionResult {
    const { sessionId } = input

    this.rt.flushPendingSession(sessionId, true)

    const after = input.afterEvent
    if (after !== undefined && (!input.attachRuntime || this.watches.get(sessionId)?.has(clientId) ||
        !this.rt.activeSessions.has(sessionId) || this.rt.turnLogPosition(sessionId, after) < 0)) return { resumed: false }

    let clients = this.watches.get(sessionId)
    if (!clients) {
      clients = new Set()
      this.watches.set(sessionId, clients)
    }
    if (!clients.has(clientId)) {
      clients.add(clientId)
      this.rt.emit('watchers-changed', sessionId)
    }
    log.info('session_watched', { sessionId, clientId, watchers: clients.size })
    const pendingQuestions = asyncQuestionStore.pendingQuestions(sessionId).map(({ questionId, questions, responseMode }) => ({ questionId, questions, responseMode }))
    const pending = pendingQuestions.length ? { pendingQuestions } : {}
    const setupRuntime = after === undefined ? this.replaySetup(sessionId, clientId) : null
    if (!input.attachRuntime) return pending
    const agentSessionId = this.rt.agentSessionIdFor(sessionId)
    const runtime = setupRuntime ?? (agentSessionId || this.rt.activeSessions.get(sessionId)?.status === 'connecting'
      ? this.attachRuntime(sessionId, agentSessionId ?? null, clientId, undefined, after)
      : null) ?? (after === undefined ? this.backgroundWorkRuntime(sessionId) : null)
    if (after !== undefined && !runtime) this.dropWatch(sessionId, clientId)
    const runningTurnStartedAt = runtime && after === undefined ? this.rt.promptTimeIn(this.rt.turnLog.get(sessionId) ?? []) : undefined
    return {
      runtime, ...pending,
      ...(after !== undefined && { resumed: runtime !== null }),
      ...(runningTurnStartedAt !== undefined && { runningTurnStartedAt }),
    }
  }

  private replaySetup(sessionId: string, clientId: string): RuntimeSessionInfo | null {
    if (this.rt.activeSessions.has(sessionId)) return null
    const events = this.rt.turnLog.get(sessionId) ?? []
    const setup = events.findLast((event) => event.type === 'status_card')
    const isRunStarting = this.rt.launcher.pendingSetupControllers.has(sessionId) || this.rt.activeRunRequests.has(sessionId)
    if (!setup && !isRunStarting) return null
    const isStarting = isRunStarting && (!setup || setup.card.status === 'active')
    if (setup) {
      const lastStatus = events.findLast((event) => event.type === 'status_change')?.status
      const card = setup.card.status === 'active' && !isStarting ? settleSetupCard(setup.card, lastStatus) : setup.card
      this.rt.publish(sessionId, { type: 'status_card', card }, { only: clientId })
    }
    if (!isStarting) return null
    const prompt = events.findLastIndex((event) => event.type === 'user_message' && event.delivery !== 'steer')
    if (prompt >= 0) {
      const started = events.findLastIndex((event, index) => index < prompt && event.type === 'turn_started')
      if (started >= 0) this.rt.publish(sessionId, events[started], { only: clientId })
      for (const event of events.slice(prompt)) if (event.type !== 'status_card') this.rt.publish(sessionId, event, { only: clientId })
    }
    this.rt.publish(sessionId, { type: 'status_change', status: 'connecting', oldStatus: 'connecting' }, { only: clientId })
    return {
      modelConfig: null,
      permissionMode: null,
      status: 'connecting',
      queuedPrompts: this.rt.scheduler.queuedPromptsForSession(sessionId),
      rateLimitInfo: null,
    }
  }

  unwatchSession(sessionId: string, clientId: string): void {
    this.dropWatch(sessionId, clientId)
    if (this.watches.has(sessionId)) return
    const agentSessionId = this.rt.agentSessionIdFor(sessionId)
    if (agentSessionId) this.rt.attention.resolve(agentSessionId, sessionId, 'viewed')
  }

  clientsWatching(sessionId: string): readonly string[] {
    const clients = this.watches.get(sessionId)
    return clients ? [...clients] : []
  }

  sessionsWatchedBy(clientId: string): string[] {
    const sessionIds: string[] = []
    for (const [sessionId, clients] of this.watches) if (clients.has(clientId)) sessionIds.push(sessionId)
    return sessionIds
  }

  activeTurnFor(sessionId: string): SessionActiveTurn | null {
    const run = this.rt.activeRunRequests.get(sessionId)
    return run ? activeTurnFor(run.actor, run.input.provider) : null
  }

  async sessionActivityFor(sessionId: string): Promise<SessionActivity> {
    const providerSessionId = resolveSessionLineageById(sessionId)?.active.providerSessionId
      ?? this.rt.agentSessionIdFor(sessionId)
      ?? sessionId
    const meta = getIndexedSession(providerSessionId)
    return {
      sessionId,
      title: meta?.customTitle || meta?.firstMessage?.replace(/\s+/g, ' ') || meta?.slug || null,
      issueId: (await readIssuesOfSession(ANY_ORGANIZATION, sessionId))[0]?.issueId ?? null,
      state: sessionActivityStateOf(this.rt.activeSessions.get(sessionId)?.status),
      activeTurn: this.activeTurnFor(sessionId),
    }
  }

  private dropWatch(sessionId: string, clientId: string): void {
    const clients = this.watches.get(sessionId)
    if (!clients?.delete(clientId)) return
    this.rt.emit('watchers-changed', sessionId)
    if (clients.size) return
    this.watches.delete(sessionId)
    log.info('session_unwatched', { sessionId, clientId })
  }

  bindRuntimeSession(ctx: IpcContext, clientId: string): RuntimeSessionInfo | null {
    const agentSessionId = ctx.session.agentSessionId
    const restoredQueue = this.rt.scheduler.queuedPromptsForSession(ctx.session.sessionId)
    if (restoredQueue.length && !this.rt.activeSessions.has(ctx.session.sessionId)) {
      return this.backgroundWorkRuntime(ctx.session.sessionId)
        ?? { modelConfig: null, permissionMode: null, status: 'idle', queuedPrompts: restoredQueue, rateLimitInfo: null }
    }
    if (!agentSessionId) return this.backgroundWorkRuntime(ctx.session.sessionId)

    const sessionId = ctx.session.sessionId
    if (!sessionId) return null
    if (!this.watches.get(sessionId)?.has(clientId)) this.watchSession({ sessionId }, clientId)
    return this.attachRuntime(sessionId, agentSessionId, clientId, actingPreferences(ctx.session.organizationId).rateLimitBehavior ?? DEFAULT_EXECUTION_PREFERENCES.rateLimitBehavior)
      ?? this.backgroundWorkRuntime(sessionId)
  }

  private backgroundSnapshot(sessionId: string): Pick<RuntimeSessionInfo, 'backgroundWorkRunning' | 'backgroundTaskIds' | 'backgroundTasks'> {
    const backgroundWorkRunning = this.rt.handoffs.hasBackgroundWork(sessionId)
    return {
      backgroundWorkRunning,
      ...(backgroundWorkRunning && {
        backgroundTaskIds: this.rt.backgroundTasks.tasksOf(sessionId).map((task) => task.taskId),
        backgroundTasks: this.rt.backgroundTasks.list(sessionId),
      }),
    }
  }

  private backgroundWorkRuntime(sessionId: string): RuntimeSessionInfo | null {
    if (!this.rt.handoffs.previousWork.has(sessionId) && !this.rt.backgroundTasks.isRunning(sessionId)) return null
    const background = this.backgroundSnapshot(sessionId)
    if (!background.backgroundWorkRunning) return null
    return {
      modelConfig: null,
      permissionMode: null,
      status: this.rt.statuses.derive(sessionId),
      queuedPrompts: this.rt.scheduler.queuedPromptsForSession(sessionId),
      rateLimitInfo: null,
      ...background,
    }
  }

  private attachRuntime(sessionId: string, agentSessionId: string | null, clientId: string, rateLimitBehavior?: SessionRunInput['rateLimitBehavior'], afterEvent?: string): RuntimeSessionInfo | null {
    const session = this.rt.activeSessions.get(sessionId)
    if (!session) return null

    if (rateLimitBehavior) this.rt.rateLimitPark.queueHeldRateLimitedPrompts(rateLimitBehavior, sessionId)

    const backend = this.rt.backendFor(session.backendId)
    const pendingRateLimitEvent = this.rt.rateLimitPark.currentRateLimitEvent(sessionId)
    const rateLimitInfo = pendingRateLimitEvent?.type === 'rate_limit'
      ? (pendingRateLimitEvent.info ?? null)
      : null
    const hasQueuedRateLimitRequest = (this.rt.scheduler.requestQueue.get(sessionId) ?? []).some(
      (request) => request.rateLimitSessionId === sessionId,
    )
    const isRuntimeRunning = agentSessionId !== null && backend.isSessionRunning(agentSessionId)
    const turn = this.rt.turns.stoppable(sessionId)
    const isStarting = turn && !turn.signal.aborted
      && (session.status === 'connecting' || session.status === 'running')
    if (!isStarting && !isRuntimeRunning && !(agentSessionId && backend.hasBackgroundTasks?.(agentSessionId)) && !pendingRateLimitEvent && !hasQueuedRateLimitRequest
      && !this.rt.statuses.waitsOutsideRun(sessionId)) {
      this.rt.activeSessions.delete(sessionId)
      return null
    }

    if (!pendingRateLimitEvent) this.rt.scheduler.processQueueForSession(sessionId)

    this.rt.flushPendingSession(sessionId, true)
    const events = this.rt.turnLog.get(sessionId) ?? []
    const position = afterEvent === undefined ? -1 : this.rt.turnLogPosition(sessionId, afterEvent)
    if (afterEvent !== undefined && position < 0) return null
    const replayed = new Set(events)
    for (const event of turnReplay(events.slice(position + 1))) this.rt.publish(sessionId, event, { only: clientId })

    for (const event of session.pendingInputEvents) {
      if (replayed.has(event)) continue
      this.rt.publish(sessionId, event, { only: clientId })
    }
    this.rt.publish(sessionId, { type: 'pending_input_sync', pendingInputEvents: [...session.pendingInputEvents] }, { only: clientId })

    this.rt.statuses.refresh(sessionId)
    const background = this.backgroundSnapshot(sessionId)
    const status = pendingRateLimitEvent
      ? 'rate_limited'
      : isRuntimeRunning && session.status === 'completed' && !this.rt.backgroundTasks.ofThread(sessionId, session.agentSessionId).length
        ? 'running'
        : session.status

    if (pendingRateLimitEvent && !replayed.has(pendingRateLimitEvent)) {
      this.rt.publish(sessionId, pendingRateLimitEvent, { only: clientId })
    }

    const input = session.runInput
    if (!input) {
      log.warn('session_attached_no_run_input', { sessionId, agentSessionId })
    } else {
      log.info('session_attached', { sessionId, agentSessionId })
    }
    return {
      modelConfig: input
        ? { modelId: input.preferredModel, reasoningEffort: input.reasoningEffort, contextWindow: input.contextWindow, fastMode: input.fastMode }
        : null,
      permissionMode: input?.permissionMode ?? null,
      status,
      queuedPrompts: this.rt.scheduler.queuedPromptsForSession(sessionId),
      rateLimitInfo,
      handoffFrom: session.handoffFrom,
      ...background,
    }
  }

  handleClientExpired(clientId: string): void {
    for (const sessionId of Array.from(this.watches.keys())) {
      this.dropWatch(sessionId, clientId)
    }
  }
}
