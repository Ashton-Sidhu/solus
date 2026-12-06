import type { AgentId, ThreadGoal, WireNormalizedEvent } from '@solus/contracts/types'

export function readsThreadGoal(provider: AgentId): boolean {
  return provider === 'codex' || provider === 'claude-code' || provider === 'antigravity'
}

export class SessionGoal {
  goal: ThreadGoal | null = null
  private revision = 0

  apply(event: WireNormalizedEvent): boolean {
    if (event.type === 'goal_updated') {
      this.revision += 1
      this.goal = event.goal
      return true
    }
    if (event.type !== 'goal_cleared' || this.goal?.threadId !== event.threadId) return false
    this.revision += 1
    this.goal = null
    return true
  }

  async load(read: () => Promise<ThreadGoal | null>): Promise<boolean> {
    const revision = ++this.revision
    const goal = await read()
    if (revision !== this.revision) return false
    this.goal = goal
    return true
  }

  reset(): void {
    this.revision += 1
    this.goal = null
  }
}
