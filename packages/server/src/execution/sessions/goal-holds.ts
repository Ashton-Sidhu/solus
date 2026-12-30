import { isSessionBusyStatus, type AgentId, type PermissionMode, type ThreadGoal } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { GoalHoldStore } from '../../data/sessions/goal-hold-store'
import { readPullRequestWatches } from '../../data/sessions/pull-request-watches'
import { activeThreadOf } from '../../data/sessions/session-lineage'
import { createLogger } from '../../logger'
import type { GoalHoldGate } from '../agents/goal-hold-gate'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionRuntime', 'goal-holds.ts')

const CONTINUE_PROMPT = 'Continue working toward the goal.'

/**
 * Pauses a goal while its session waits for a watched pull request or for its next run. The next turn
 * of the session makes the goal active again: the turn that brings the news, or a message from a person.
 */
export class GoalHolds implements GoalHoldGate {
  private readonly held = new GoalHoldStore()

  constructor(private readonly rt: Pick<SessionRuntime, 'claudeGoals' | 'publish' | 'statuses' | 'scheduler' | 'dispatch' | 'isShuttingDown' | 'sessionOfThread' | 'backendFor'>) {}

  async pauseAfterTurn(sessionId: string, goal: ThreadGoal): Promise<{ waitsForPullRequest: boolean } | null> {
    // An older watch still wakes the session, but this goal did not ask for it.
    const since = goal.createdAt ?? 0
    const watches = await readPullRequestWatches([sessionId])
    if (watches.some((watch) => watch.startedAt >= since)) return { waitsForPullRequest: true }
    return this.rt.isShuttingDown || this.rt.scheduler.hasReadyQueuedRequest(sessionId) ? { waitsForPullRequest: false } : null
  }

  hold(goal: ThreadGoal, waitsForPullRequest: boolean): void {
    this.held.set({ ...goal, status: 'paused', waitsForPullRequest })
    log.info('goal_held', { threadId: goal.threadId, waitsForPullRequest })
  }

  isHeld(threadId: string): boolean {
    return this.held.get(threadId) !== null
  }

  release(threadId: string): void {
    if (!this.isHeld(threadId)) return
    this.held.delete(threadId)
    log.info('goal_hold_released', { threadId })
  }

  shown(goal: ThreadGoal): ThreadGoal {
    return goal.status === 'paused' && this.held.get(goal.threadId)?.waitsForPullRequest ? { ...goal, waitsForPullRequest: true } : goal
  }

  /** Keeps a held goal current after a change that leaves it paused, such as a new objective. */
  changed(goal: ThreadGoal): ThreadGoal {
    const shown = this.shown(goal)
    if (goal.status !== 'paused') this.release(goal.threadId)
    else if (this.isHeld(goal.threadId)) this.held.set(shown)
    return shown
  }

  /** Continues a held goal that no run will pick up. A run that is starting makes the goal active itself. */
  async continueHeld(goal: ThreadGoal, origin: { actor?: Actor; permissionMode?: PermissionMode }): Promise<ThreadGoal> {
    const sessionId = this.rt.sessionOfThread(goal.threadId)
    if (!sessionId) throw new Error('Send a message to continue this goal.')
    if (!this.isBusy(sessionId)) await this.rt.dispatch.promptSession(sessionId, CONTINUE_PROMPT, 'queue', origin)
    return { ...goal, status: 'active' }
  }

  /** Stop ends the goal loop too. The goal then waits for the person, not for the next turn. */
  async stopped(sessionId: string, provider: AgentId, threadId: string): Promise<void> {
    if (provider !== 'codex') return
    this.release(threadId)
    const backend = this.rt.backendFor(provider)
    try {
      const goal = await backend.getThreadGoal?.(threadId)
      if (goal?.status !== 'active' && goal?.status !== 'paused') return
      const paused = goal.status === 'paused' ? goal : await backend.setThreadGoal?.({ threadId, status: 'paused' })
      if (paused) this.rt.publish(sessionId, { type: 'goal_updated', goal: paused })
    } catch (error) {
      log.warn('goal_stop_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** Claude has no goal loop: its goal is complete when a turn ends and the session waits for nothing. */
  async endClaudeTurn(sessionId: string, threadId: string): Promise<void> {
    const goal = this.rt.claudeGoals.get(threadId)
    const pause = goal?.status === 'active' ? await this.pauseAfterTurn(sessionId, goal).catch((error) => {
      log.warn('goal_hold_check_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
      return null
    }) : null
    if (this.isBusy(sessionId)) return
    const waiting = goal && pause?.waitsForPullRequest
    if (waiting) this.hold(goal, true)
    this.publishClaude(sessionId, threadId, waiting ? 'interrupted' : 'completed')
  }

  /** A watch can end without news, as when a person unlinks the pull request. The goal must not say that it still waits. */
  async watchesChanged(sessionId: string): Promise<void> {
    const threadId = activeThreadOf(sessionId)
    if (!threadId || !this.isHeld(threadId)) return
    const isWatching = (await readPullRequestWatches([sessionId])).length > 0
    const goal = this.held.get(threadId)
    if (!goal || this.isBusy(sessionId)) return
    if (!isWatching && this.rt.claudeGoals.get(threadId)) {
      this.release(threadId)
      this.publishClaude(sessionId, threadId, 'completed')
      return
    }
    if (goal.waitsForPullRequest === isWatching) return
    const updated = { ...goal, waitsForPullRequest: isWatching }
    this.held.set(updated)
    this.rt.publish(sessionId, { type: 'goal_updated', goal: updated })
  }

  private publishClaude(sessionId: string, threadId: string, status: 'completed' | 'interrupted'): void {
    const goal = this.rt.claudeGoals.applySessionStatus(threadId, status)
    if (goal) this.rt.publish(sessionId, { type: 'goal_updated', goal: this.shown(goal) })
  }

  private isBusy(sessionId: string): boolean {
    const status = this.rt.statuses.liveSessionStatus(sessionId)
    return status !== null && (status === 'background' || isSessionBusyStatus(status))
  }
}
