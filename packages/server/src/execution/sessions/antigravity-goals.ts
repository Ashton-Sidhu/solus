import type { PromptOptions, ThreadGoal } from '@solus/contracts/types'
import type { AgentBackend } from '../agents/agent-backend'
import type { TurnSeat } from '../seats/seat-manager'

export const ANTIGRAVITY_GOAL_CHANGE = 'Antigravity starts a goal with /goal <objective> and ends it with that turn. It cannot pause, resume, edit, or clear a goal.'

const GOAL_COMMAND = /^\/goal(?:\s+([\s\S]*))?$/u
const GOAL_CONTROLS = new Set(['', 'edit', 'clear', 'pause', 'resume'])

export function antigravityGoalObjective(options: Pick<PromptOptions, 'prompt' | 'imageAttachments' | 'imageAttachmentRefs'>): string | null {
  if (options.imageAttachments?.length || options.imageAttachmentRefs?.length) return null
  const match = GOAL_COMMAND.exec(options.prompt.trim())
  const objective = match?.[1]?.trim() ?? ''
  return match && !GOAL_CONTROLS.has(objective.toLowerCase()) ? objective : null
}

export async function offersAdvertisedCommand(backend: AgentBackend, name: string, cwd: string, seat: TurnSeat | undefined): Promise<boolean> {
  const commands = await backend.listPluginCommands(cwd, undefined, seat)
  return (commands.builtin ?? []).some((command) => command.name.trim().replace(/^\//, '').toLowerCase() === name)
}

export class AntigravityGoals {
  private readonly goals = new Map<string, ThreadGoal>()
  private readonly turns = new Map<string, symbol>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  get(threadId: string): ThreadGoal | null {
    const goal = this.goals.get(threadId)
    return goal ? { ...goal } : null
  }

  beginTurn(threadId: string, objective: string | null, offersGoal: () => Promise<boolean>, publish: (goal: ThreadGoal) => void): void {
    this.goals.delete(threadId)
    if (!objective) {
      this.turns.delete(threadId)
      return
    }
    const turn = Symbol(threadId)
    this.turns.set(threadId, turn)
    void offersGoal().catch(() => false).then((offered) => {
      if (!offered || this.turns.get(threadId) !== turn) return
      const at = this.now()
      const goal: ThreadGoal = { threadId, objective, status: 'active', createdAt: at, updatedAt: at }
      this.goals.set(threadId, goal)
      publish({ ...goal })
    })
  }

  endTurn(threadId: string): boolean {
    this.turns.delete(threadId)
    return this.goals.delete(threadId)
  }
}
