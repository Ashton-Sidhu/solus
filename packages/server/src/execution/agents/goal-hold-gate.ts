import type { ThreadGoal } from '@solus/contracts/types'

/** What a provider with its own goal loop asks before that loop starts another turn. */
export interface GoalHoldGate {
  /** Null lets the loop continue. */
  pauseAfterTurn(sessionId: string, goal: ThreadGoal): Promise<{ waitsForPullRequest: boolean } | null>
  hold(goal: ThreadGoal, waitsForPullRequest: boolean): void
  isHeld(threadId: string): boolean
  release(threadId: string): void
}
