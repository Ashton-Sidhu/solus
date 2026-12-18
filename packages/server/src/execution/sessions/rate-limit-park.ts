import { markTargetDelivery } from '../automations/target-delivery'
import { createLogger } from '../../logger'
import { RateLimitState } from '../rate-limits'
import type { AgentId, NormalizedEvent, IpcContext, RateLimitDecisionAction, SessionRunInput } from '@solus/contracts/types'
import { type Actor } from '../../admission/actor'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionRuntime', 'rate-limit-park.ts')

const CODEX_RATE_LIMIT_SEND_BUFFER_SECONDS = 2 * 60
const MAX_TIMER_MS = 2 ** 31 - 1

export class RateLimitPark {
  rateLimitTimers = new Map<string, ReturnType<typeof setTimeout>>()
  rateLimits = new RateLimitState()

  constructor(private readonly rt: SessionRuntime) {}

  queueHeldRateLimitedPrompts(behavior: SessionRunInput['rateLimitBehavior'], onlySessionId?: string): void {
    if (behavior !== 'queue') return
    for (const [sessionId, run] of this.rt.activeRunRequests) {
      if (onlySessionId && sessionId !== onlySessionId) continue
      if (run.exchangeIds?.length || run.options.promptSource === 'agent' || run.options.promptSource === 'automation') continue
      if (!this.hasUndecidedHeldPrompt(sessionId)) continue
      const event = this.rateLimits.peek(sessionId)
      if (!event) continue
      run.input.rateLimitBehavior = 'queue'
      if (this.queueActiveRateLimitedRequest(sessionId)) {
        this.scheduleRateLimitRelease(sessionId, event.resetsAt)
      }
    }
  }

  resolveRateLimit(ctx: IpcContext, action: RateLimitDecisionAction, actor: Actor): boolean {
    const sessionId = this.rt.sessionIdForCtx(ctx)
    if (!sessionId) return false
    return this.decide(sessionId, action, actor)
  }

  releaseHeld(sessionId: string, actor: Actor): boolean {
    if (this.rt.activeSessions.get(sessionId)?.status !== 'rate_limited') return false
    return this.decide(sessionId, 'send_now', actor)
  }

  private decide(sessionId: string, action: RateLimitDecisionAction, actor: Actor): boolean {
    const decided = (): void => {
      if (actor.user) void this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'rate_limit_decided', action })
    }

    if (action === 'wait') {
      const event = this.currentRateLimitEvent(sessionId)
      if (event?.type !== 'rate_limit') return false
      this.queueActiveRateLimitedRequest(sessionId)
      this.scheduleRateLimitRelease(sessionId, event.resetsAt)
      decided()
      return true
    }

    if (action === 'stop') {
      this.stopParked(sessionId)
      decided()
      return true
    }

    this.queueActiveRateLimitedRequest(sessionId)
    this.releaseRateLimitQueue(sessionId, action)
    decided()
    return true
  }

  stopParked(sessionId: string): void {
    this.rt.sessionEmitter.resolveRateLimit(sessionId)
    this.clearRateLimitTimer(sessionId)
    this.rateLimits.clear(sessionId)
    this.rt.statuses.clearTurn(sessionId)
    this.rt.cancelRunExchanges(this.rt.activeRunRequests.get(sessionId))
    this.rejectRateLimitQueue(sessionId, new Error('Rate-limited prompts stopped'))
    this.broadcastRateLimitResolved(sessionId, 'stop')
    this.dropParkedSession(sessionId)
  }

  currentRateLimitEvent(sessionId: string | null | undefined): Extract<NormalizedEvent, { type: 'rate_limit' }> | null {
    if (!sessionId) return null
    const parked = this.rateLimits.peek(sessionId)
    if (parked && this.hasUndecidedHeldPrompt(sessionId)) return parked
    const event = this.rateLimits.current(sessionId, Date.now() / 1000)
    if (!event && parked) {
      this.releaseRateLimitQueue(sessionId, 'wait')
      return null
    }

    return event
  }

  private hasUndecidedHeldPrompt(sessionId: string): boolean {
    if (this.rt.activeSessions.get(sessionId)?.status !== 'rate_limited') return false
    if (!this.rt.activeRunRequests.has(sessionId)) return false
    return !(this.rt.scheduler.requestQueue.get(sessionId) ?? []).some((req) => req.rateLimitSessionId === sessionId)
  }

  prepareRateLimit(agentId: AgentId, event: Extract<NormalizedEvent, { type: 'rate_limit' }>): Extract<NormalizedEvent, { type: 'rate_limit' }> {
    const reset = event.resetsAt ?? this.rt.usageLimits.resetsAtFor(agentId, event.windowDurationMins)
    const resetsAt = reset === null ? null : reset + (agentId === 'codex' ? CODEX_RATE_LIMIT_SEND_BUFFER_SECONDS : 0)
    return resetsAt === event.resetsAt ? event : { ...event, resetsAt }
  }

  scheduleRateLimitRelease(sessionId: string, resetsAt: number | null): void {
    this.clearRateLimitTimer(sessionId)
    if (resetsAt === null) return
    const delay = Math.max(resetsAt * 1000 - Date.now(), 0)
    const timer = setTimeout(() => {
      if (delay > MAX_TIMER_MS) return this.scheduleRateLimitRelease(sessionId, resetsAt)
      if (this.hasUndecidedHeldPrompt(sessionId)) return
      this.releaseRateLimitQueue(sessionId, 'wait')
    }, Math.min(delay, MAX_TIMER_MS))
    timer.unref?.()
    this.rateLimitTimers.set(sessionId, timer)
  }

  clearRateLimitTimer(sessionId: string): void {
    const timer = this.rateLimitTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      this.rateLimitTimers.delete(sessionId)
    }
  }

  cleanupRateLimitTimerIfUnused(sessionId: string): void {
    const queue = this.rt.scheduler.requestQueue.get(sessionId) ?? []
    if (queue.some((r) => r.rateLimitSessionId === sessionId)) return
    this.clearRateLimitTimer(sessionId)
    this.rateLimits.clear(sessionId)
    if (this.rt.activeSessions.get(sessionId)?.status !== 'rate_limited') return
    this.rt.sessionEmitter.resolveRateLimit(sessionId)
    this.rt.statuses.clearTurn(sessionId)
    this.broadcastRateLimitResolved(sessionId, 'stop')
    this.dropParkedSession(sessionId)
  }

  queueActiveRateLimitedRequest(sessionId: string): boolean {
    const event = this.currentRateLimitEvent(sessionId)
    if (event?.type !== 'rate_limit') return false

    const queue = this.rt.scheduler.requestQueue.get(sessionId) ?? []
    if (queue.some((r) => r.rateLimitSessionId === sessionId)) return false

    const run = this.rt.activeRunRequests.get(sessionId)
    if (!run) return false

    try {
      if (run.automationId && run.servedQueueId) {
        const entry = this.rt.scheduler.requestQueue.parkAutomation(sessionId, run.servedQueueId, event.resetsAt ?? undefined, event.rateLimitType)
        if (!entry) return false
        markTargetDelivery(entry.run, true)
        this.rt.scheduler.publishQueue(sessionId)
      } else this.rt.scheduler.enqueueRequest({
        ...run,
        target: { kind: 'session', sessionId },
      }, {
        sessionId,
        reason: 'rate_limit',
        rateLimitSessionId: sessionId,
        releaseAt: event.resetsAt ?? undefined,
        rateLimitType: event.rateLimitType,
        position: 'first',
      })
    } catch (err) {
      log.error('rate_limit_queue_failed', { sessionId, error: String(err) })
      return false
    }
    this.rt.activeRunRequests.delete(sessionId)
    return true
  }

  private releaseRateLimitQueue(sessionId: string, action: RateLimitDecisionAction): void {
    this.rt.sessionEmitter.resolveRateLimit(sessionId)
    this.clearRateLimitTimer(sessionId)
    this.rateLimits.clear(sessionId)

    for (const req of this.rt.scheduler.requestQueue.get(sessionId) ?? []) {
      if (req.rateLimitSessionId !== sessionId) continue
      req.releaseAt = undefined
    }

    const hasQueued = (this.rt.scheduler.requestQueue.get(sessionId) ?? []).some((req) => req.rateLimitSessionId === sessionId)
    const session = this.rt.activeSessions.get(sessionId)
    if (hasQueued || session?.status !== 'running') {
      this.rt.statuses.clearTurn(sessionId)
    }
    this.broadcastRateLimitResolved(sessionId, action)
    if (!hasQueued) this.dropParkedSession(sessionId)
    this.rt.scheduler.processQueueForSession(sessionId)
  }

  private dropParkedSession(sessionId: string): void {
    const session = this.rt.activeSessions.get(sessionId)
    if (session?.status !== 'idle') return
    const agentSessionId = session.agentSessionId
    if (agentSessionId && this.rt.backendFor(session.backendId).isSessionRunning(agentSessionId)) return
    this.rt.activeSessions.delete(sessionId)
    this.rt.activeRunRequests.delete(sessionId)
    this.rt.missingRunCounts.delete(sessionId)
  }

  rejectRateLimitQueue(sessionId: string, reason: Error): void {
    const queue = this.rt.scheduler.requestQueue.get(sessionId)
    if (!queue) return
    for (let i = queue.length - 1; i >= 0; i--) {
      const req = queue[i]
      if (req.rateLimitSessionId !== sessionId) continue
      this.rt.scheduler.requestQueue.remove(sessionId, req.queueId)
      this.rt.cancelRunExchanges(req.run)
      req.reject(reason)
      this.rt.publish(req.sessionId, { type: 'prompt_dequeued', queueId: req.queueId })
    }
    this.rt.scheduler.requestQueue.save(sessionId)
  }

  broadcastRateLimitResolved(sessionId: string, action: RateLimitDecisionAction): void {
    const agentSessionId = this.rt.agentSessionIdFor(sessionId)
    if (!agentSessionId) return
    this.rt.publish(sessionId, {
      type: 'rate_limit_resolved',
      sessionId: agentSessionId,
      action,
    })
  }
}
