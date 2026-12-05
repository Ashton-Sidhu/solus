import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { NormalizedEvent } from '@solus/contracts/types'


const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const OBSERVED_PATHS_MAX = 32

const writeInputSchema = z.object({
  file_path: z.string().optional(),
  notebook_path: z.string().optional(),
  changes: z.array(z.object({ path: z.string() })).optional(),
})

interface TurnWrites {
  toolIds: Set<string>
  indexes: Set<number>
  paths: Set<string>
}

export class ObservedWrites {
  private readonly sessions = new Map<string, TurnWrites>()

  observe(sessionId: string, event: NormalizedEvent): void {
    if (event.type === 'tool_call') {
      if (!WRITE_TOOLS.has(event.toolName)) {
        this.sessions.get(sessionId)?.indexes.delete(event.index)
        return
      }
      const turn = this.turnOf(sessionId)
      turn.toolIds.add(event.toolId)
      if (event.toolInput) this.read(turn, event.toolInput)
      else turn.indexes.add(event.index)
      return
    }
    if (event.type === 'tool_call_update') {
      const turn = this.sessions.get(sessionId)
      if (turn?.toolIds.has(event.toolId) && event.toolInput && !event.inputPartial) this.read(turn, event.toolInput)
      return
    }
    if (event.type === 'tool_call_complete') {
      const turn = this.sessions.get(sessionId)
      if (turn?.indexes.delete(event.index) && event.toolInput) this.read(turn, event.toolInput)
    }
  }

  take(sessionId: string): string[] {
    const turn = this.sessions.get(sessionId)
    this.sessions.delete(sessionId)
    return turn ? [...turn.paths] : []
  }

  private turnOf(sessionId: string): TurnWrites {
    let turn = this.sessions.get(sessionId)
    if (!turn) {
      turn = { toolIds: new Set(), indexes: new Set(), paths: new Set() }
      this.sessions.set(sessionId, turn)
    }
    return turn
  }

  private read(turn: TurnWrites, toolInput: string): void {
    if (turn.paths.size >= OBSERVED_PATHS_MAX) return
    let input: z.infer<typeof writeInputSchema>
    try {
      const parsed = writeInputSchema.safeParse(JSON.parse(toolInput))
      if (!parsed.success) return
      input = parsed.data
    } catch {
      return
    }
    for (const path of [input.file_path, input.notebook_path, ...(input.changes ?? []).map((change) => change.path)]) {
      if (path && isAbsolute(path) && turn.paths.size < OBSERVED_PATHS_MAX) turn.paths.add(path)
    }
  }
}
