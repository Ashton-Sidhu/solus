import { resolve } from 'path'
import type { NormalizedEvent } from '@solus/contracts/types'


const WRITE_SLACK_MS = 100

interface Span {
  startedAt: number
  endedAt?: number
}

interface RecordedTurn {
  sessionId: string
  workTree: string
  startedAt: number
  endedAt?: number
  tools: Map<string, Span>
}

export interface ConcurrentTurn {
  startedAt: number
  isOwnToolCallAt(at: number): boolean
  isOtherToolCallAt(at: number): boolean
}

export class TurnActivity {
  private readonly turns: RecordedTurn[] = []
  private readonly openTurns = new Map<string, Map<string, RecordedTurn>>()

  turnStarted(sessionId: string, workTree: string): void {
    this.turnEnded(sessionId, workTree)
    const turn: RecordedTurn = { sessionId, workTree: resolve(workTree), startedAt: Date.now(), tools: new Map() }
    this.turns.push(turn)
    let open = this.openTurns.get(sessionId)
    if (!open) this.openTurns.set(sessionId, open = new Map())
    open.set(turn.workTree, turn)
  }

  turnEnded(sessionId: string, workTree: string): void {
    const open = this.openTurns.get(sessionId)
    const turn = open?.get(resolve(workTree))
    if (!open || !turn) return
    const now = Date.now()
    turn.endedAt = now
    for (const span of turn.tools.values()) span.endedAt ??= now
    open.delete(turn.workTree)
    if (open.size === 0) this.openTurns.delete(sessionId)
    this.forgetUnneededTurns(turn.workTree)
  }

  sessionTurnsEnded(sessionId: string): void {
    for (const workTree of this.openTurns.get(sessionId)?.keys() ?? []) this.turnEnded(sessionId, workTree)
  }

  observe(sessionId: string, event: NormalizedEvent): void {
    const open = this.openTurns.get(sessionId)
    if (!open) return
    if (event.type === 'tool_call') {
      const startedAt = Date.now()
      for (const turn of open.values()) if (!turn.tools.has(event.toolId)) turn.tools.set(event.toolId, { startedAt })
      return
    }
    const endedToolId = event.type === 'tool_result'
      ? event.toolUseId
      : event.type === 'tool_call_complete' && (event.outcome || event.completedAtMs !== undefined)
        ? event.toolId
        : undefined
    if (!endedToolId) return
    const endedAt = Date.now()
    for (const turn of open.values()) {
      const span = turn.tools.get(endedToolId)
      if (span) span.endedAt ??= endedAt
    }
  }

  concurrentTurn(sessionId: string, workTree: string): ConcurrentTurn | null {
    const own = this.openTurns.get(sessionId)?.get(resolve(workTree))
    if (!own) return null
    const now = Date.now()
    const others = this.turns.filter((turn) => turn.sessionId !== sessionId
      && turn.workTree === own.workTree
      && (turn.endedAt ?? now) >= own.startedAt)
    if (others.length === 0) return null
    return {
      startedAt: own.startedAt,
      isOwnToolCallAt: (at) => isInToolCall(own, at, now),
      isOtherToolCallAt: (at) => others.some((turn) => isInToolCall(turn, at, now)),
    }
  }

  private forgetUnneededTurns(workTree: string): void {
    const openStarts: number[] = []
    for (const open of this.openTurns.values()) {
      const turn = open.get(workTree)
      if (turn) openStarts.push(turn.startedAt)
    }
    const earliestOpen = openStarts.length ? Math.min(...openStarts) : Infinity
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const turn = this.turns[i]
      if (turn.workTree === workTree && turn.endedAt !== undefined && turn.endedAt < earliestOpen) this.turns.splice(i, 1)
    }
  }
}

function isInToolCall(turn: RecordedTurn, at: number, now: number): boolean {
  for (const span of turn.tools.values()) {
    if (span.startedAt - WRITE_SLACK_MS <= at && at <= (span.endedAt ?? now) + WRITE_SLACK_MS) return true
  }
  return false
}

export const turnActivity = new TurnActivity()
