import { organizationOfSession } from '../../data/sessions/session-records'
import { enforce, hostPolicies } from '../../host/policy/host-policy-store'
import { HandoffCarryStore } from '../../data/sessions/handoff-carry-store'
import { buildHandoff } from '../agents/session-handoff'
import { runInputOnProvider } from '../agents/run-input'
import { getIndexedSession } from '../../db/session-indexer'
import { withAsyncTx } from '../../db'
import { beginSessionHandoff, cancelProvisionalSessionHandoff, resolveSessionLineageById } from '../../data/sessions/session-lineage'
import type { AgentId, BackendSession, SessionProviderSwitchResult, SessionRunInput, SessionStatus } from '@solus/contracts/types'
import { isSessionBusyStatus } from '@solus/contracts/types'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { type Actor } from '../../admission/actor'
import type { ActivityKind } from '@solus/contracts/activity'
import type { SessionRuntime, SessionRunRequest } from '../session-runtime'

export interface PendingSessionHandoff {
  fromProvider: AgentId
  fromSessionId: string
  workspaceMove?: boolean
}

export class ProviderHandoffs {
  private sessionsWithoutPendingHandoff = new Set<string>()
  readonly previousThreads = new Set<string>()
  readonly previousWork = new Map<string, Map<string, BackendSession>>()
  readonly handoffCarry: HandoffCarryStore
  pendingHandoffs = new Map<string, PendingSessionHandoff>()
  readonly handoffBuilder: typeof buildHandoff

  constructor(private readonly rt: SessionRuntime, handoffBuilder: typeof buildHandoff, carryDirectory: string | undefined) {
    this.handoffBuilder = handoffBuilder
    this.handoffCarry = new HandoffCarryStore(carryDirectory)
  }

  *backgroundSessions(sessionId: string): Iterable<BackendSession> {
    const current = this.rt.activeSessions.get(sessionId)
    if (current) yield current
    yield* this.previousWork.get(sessionId)?.values() ?? []
  }

  hasBackgroundWork(sessionId: string): boolean {
    if (this.rt.backgroundTasks.isRunning(sessionId)) return true
    for (const session of this.backgroundSessions(sessionId)) {
      const threadId = session.agentSessionId
      if (threadId && this.rt.backendFor(session.backendId).hasBackgroundTasks?.(threadId)) return true
    }
    return false
  }

  stopPreviousWork(sessionId: string): boolean {
    let stopped = false
    for (const [threadId, session] of this.previousWork.get(sessionId) ?? []) {
      stopped = this.rt.backendFor(session.backendId).cancelSession(threadId) || stopped
    }
    return stopped
  }

  pendingHandoffFor(sessionId: string): PendingSessionHandoff | undefined {
    const inMemory = this.pendingHandoffs.get(sessionId)
    if (inMemory) return inMemory
    if (this.sessionsWithoutPendingHandoff.has(sessionId)) return undefined
    const handoff = resolveSessionLineageById(sessionId)
    const activeMember = handoff?.active
    const previousMember = handoff?.members.at(-2)
    if (activeMember?.providerSessionId !== null || !previousMember?.providerSessionId) {
      this.sessionsWithoutPendingHandoff.add(sessionId)
      return undefined
    }
    const restored = {
      fromProvider: previousMember.provider,
      fromSessionId: previousMember.providerSessionId,
      workspaceMove: activeMember.provider === previousMember.provider,
    }
    this.pendingHandoffs.set(sessionId, restored)
    return restored
  }

  workspaceMoved(sessionId: string): void {
    this.sessionsWithoutPendingHandoff.delete(sessionId)
    this.pendingHandoffs.delete(sessionId)
    const previousThread = this.pendingHandoffFor(sessionId)?.fromSessionId
    if (previousThread) this.previousThreads.add(previousThread)
  }

  async handOffForPrompt(request: SessionRunRequest, actor: Actor, signal: AbortSignal): Promise<void> {
    const { sessionId, input } = request
    if (input.forked) return
    const pending = this.pendingHandoffFor(sessionId)
    if (pending) return this.continueProvisionalHandoff(request, pending, actor, signal)
    const thread = this.threadOf(sessionId, input.agentSessionId)
    if (!thread || thread.provider === input.provider) return
    const { threadId } = thread
    await this.assertHandoffFits(threadId, thread.provider, input, request.options.prompt, this.rt.activeSessions.get(sessionId)?.status)
    await withAsyncTx(async () => {})
    await this.switchSessionProvider(sessionId, input.provider, threadId, actor, { atSend: true, model: input.model || undefined, signal })
  }

  private threadOf(sessionId: string, knownThreadId: string | null): { threadId: string; provider: AgentId } | null {
    const session = this.rt.activeSessions.get(sessionId)
    if (session?.agentSessionId) return { threadId: session.agentSessionId, provider: session.backendId }
    const lineage = resolveSessionLineageById(sessionId)?.active
    if (lineage?.providerSessionId) return { threadId: lineage.providerSessionId, provider: lineage.provider }
    const provider = knownThreadId ? getIndexedSession(knownThreadId)?.provider : undefined
    return knownThreadId && provider ? { threadId: knownThreadId, provider } : null
  }

  private async continueProvisionalHandoff(request: SessionRunRequest, pending: PendingSessionHandoff, actor: Actor, signal: AbortSignal): Promise<void> {
    const { sessionId, input } = request
    if (pending.workspaceMove || input.provider !== pending.fromProvider) return
    await withAsyncTx(async () => {})
    const restored = await this.switchSessionProvider(sessionId, input.provider, pending.fromSessionId, actor, { atSend: true, signal })
    request.input = { ...input, agentSessionId: restored.restoredSessionId ?? pending.fromSessionId }
    request.target = { kind: 'session', sessionId }
  }

  async assertHandoffFits(threadId: string, sourceProvider: AgentId, target: SessionRunInput, nextPrompt: string, status: SessionStatus | undefined): Promise<void> {
    await this.handoffBuilder(threadId, target.projectPath, {
      loadPage: (id, path, turnLimit, before) => this.rt.history.loadHandoffPage(sourceProvider, id, path, turnLimit, before),
      loadFirstTurn: (id, path) => this.rt.history.loadHandoffFirstTurn(sourceProvider, id, path),
      fromProvider: sourceProvider, targetProvider: target.provider, targetModel: target.model,
      contextWindow: target.contextWindow, nextPrompt: nextPrompt + target.extraInstructions,
      historyTokens: target.executionPreferences?.handoffHistoryTokens ?? DEFAULT_EXECUTION_PREFERENCES.handoffHistoryTokens,
      sourceStatus: this.handoffCarry.get(threadId)?.status ?? status,
    })
  }

  async switchSessionProvider(sessionId: string, newProvider: AgentId, knownAgentSessionId: string | null | undefined, actor: Actor,
    options: { atSend?: boolean; model?: string; signal?: AbortSignal } = {}): Promise<SessionProviderSwitchResult> {
    enforce(hostPolicies().forWork(await organizationOfSession(sessionId)).selectionDenial(newProvider, options.model))
    options.signal?.throwIfAborted()
    if (this.rt.workspaceMoves.has(sessionId)) throw new Error('Wait for the session to move before switching agents.')
    if (!options.atSend && this.rt.turns.stoppable(sessionId)?.phase.phase === 'starting') {
      throw new Error('Wait for the current turn to finish before switching providers.')
    }
    const session = this.rt.activeSessions.get(sessionId)

    const pendingHandoff = this.pendingHandoffFor(sessionId)
    if (pendingHandoff?.workspaceMove) throw new Error('Send a turn in the new folder before switching agents.')
    if (pendingHandoff && newProvider === pendingHandoff.fromProvider) {
      if (this.previousWork.get(sessionId)?.has(pendingHandoff.fromSessionId)) {
        throw new Error('Stop the previous provider’s background work before resuming its session.')
      }
      const fromProvider = session?.backendId ?? newProvider
      cancelProvisionalSessionHandoff(sessionId)
      this.pendingHandoffs.delete(sessionId)
      if (session) {
        session.backendId = newProvider
        session.agentSessionId = pendingHandoff.fromSessionId
      }
      this.previousThreads.delete(pendingHandoff.fromSessionId)
      this.rt.agentSessionToSession.set(pendingHandoff.fromSessionId, sessionId)
      if (!options.atSend) this.rt.statuses.clearTurn(sessionId)
      const result: SessionProviderSwitchResult = {
        fromProvider,
        fromSessionId: pendingHandoff.fromSessionId,
        restoredSessionId: pendingHandoff.fromSessionId,
        handoffFrom: session?.handoffFrom,
      }
      await this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'agent_switched', provider: newProvider, fromProvider })
      return result
    }

    const oldAgentSessionId = session?.agentSessionId ?? knownAgentSessionId
    if (!oldAgentSessionId) throw new Error(`Session ${sessionId} has no provider thread to switch`)

    const indexedSession = getIndexedSession(oldAgentSessionId)
    const fromProvider = session?.backendId ?? indexedSession?.provider
    if (!fromProvider) {
      throw new Error(`Session ${oldAgentSessionId} has no provider information for a handoff`)
    }
    if (fromProvider === newProvider) {
      throw new Error(`Session ${oldAgentSessionId} already uses ${newProvider}`)
    }
    this.rt.backendFor(newProvider)
    const status = session?.status ?? 'idle'
    const isRateLimited = status === 'rate_limited'
    if (isSessionBusyStatus(status) && !isRateLimited) {
      throw new Error(`Session ${oldAgentSessionId} must be idle before switching providers (current status: ${status})`)
    }
    const queuedRequests = this.rt.scheduler.requestQueue.get(sessionId) ?? []
    const hasNonRateLimitedQueue = queuedRequests.some(
      (request) => request.rateLimitSessionId !== sessionId,
    )
    if (!options.atSend && (hasNonRateLimitedQueue || (!isRateLimited && queuedRequests.length > 0))) {
      throw new Error(`Session ${oldAgentSessionId} has queued prompts and cannot switch providers`)
    }

    if (isRateLimited) {
      this.rt.rateLimitPark.clearRateLimitTimer(sessionId)
      this.rt.rateLimitPark.rateLimits.clear(sessionId)
      this.rt.rateLimitPark.rejectRateLimitQueue(sessionId, new Error('Provider switched'))
      this.rt.activeRunRequests.delete(sessionId)
      this.rt.rateLimitPark.broadcastRateLimitResolved(sessionId, 'stop')
      if (!options.atSend) this.rt.statuses.clearTurn(sessionId)
    }

    const handoff = beginSessionHandoff({
      sessionId,
      sourceProvider: fromProvider,
      sourceProviderSessionId: oldAgentSessionId,
      targetProvider: newProvider,
      cwd: session?.runInput?.workingDirectory ?? indexedSession?.cwd ?? '~',
    })
    this.pendingHandoffs.set(sessionId, { fromProvider, fromSessionId: oldAgentSessionId })
    this.previousThreads.add(oldAgentSessionId)
    this.rt.orchestration?.senderTurnEnded(sessionId)
    this.rt.orchestration?.received.backgroundEnded(sessionId)
    const backend = this.rt.backendFor(fromProvider)
    if (session && (this.rt.backgroundTasks.ofThread(sessionId, oldAgentSessionId).length || backend.hasBackgroundTasks?.(oldAgentSessionId)
      || backend.isSessionRunning(oldAgentSessionId))) {
      const previous = this.previousWork.get(sessionId) ?? new Map()
      previous.set(oldAgentSessionId, session)
      this.previousWork.set(sessionId, previous)
    }
    this.rt.emit('session-status', {
      sessionId,
      agentSessionId: oldAgentSessionId,
      status: 'idle',
      at: Date.now(),
    })
    if (session) {
      this.rt.activeSessions.set(sessionId, {
        sessionId, backendId: newProvider, agentSessionId: null,
        status: session.status, pendingInputEvents: [], runInput: session.runInput && runInputOnProvider(session.runInput, newProvider, options.model),
        gitContext: session.gitContext, lastActivityAt: session.lastActivityAt, promptCount: session.promptCount,
      })
      if (!options.atSend) this.rt.statuses.clearTurn(sessionId)
    }
    const switched: Extract<ActivityKind, { kind: 'agent_switched' }> = { kind: 'agent_switched', provider: newProvider, fromProvider }
    if (options.model) switched.model = options.model
    const fromModel = indexedSession?.model ?? session?.runInput?.preferredModel
    if (fromModel) switched.fromModel = fromModel
    await this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, switched, handoff.active.startedAt)

    return {
      fromProvider,
      fromSessionId: oldAgentSessionId,
    }
  }
}
