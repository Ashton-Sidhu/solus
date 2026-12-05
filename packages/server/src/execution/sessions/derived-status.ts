import type { SessionStatus } from '@solus/contracts/types'


export type TurnOutcome = 'completed' | 'failed' | 'interrupted' | 'dead'

export type TurnPhase =
  | { phase: 'none' }
  | { phase: 'starting' }
  | { phase: 'running' }
  | { phase: 'settled'; outcome: TurnOutcome }

export interface SessionFacts {
  turn: TurnPhase
  pendingInput: 'awaiting_input' | 'awaiting_plan' | null
  rateLimitParked: boolean
  backgroundWorkHolds: boolean
  holdsOutsideRun: boolean
  queueTakesOver: boolean
}

export function deriveSessionStatus(facts: SessionFacts): SessionStatus {
  if (facts.rateLimitParked) return 'rate_limited'
  const turn = facts.turn
  const isStopped = turn.phase === 'settled' && turn.outcome === 'interrupted'
  if (facts.pendingInput && !isStopped) return facts.pendingInput
  switch (turn.phase) {
    case 'none': return 'idle'
    case 'starting': return 'connecting'
    case 'running': return 'running'
    case 'settled':
      if (facts.queueTakesOver) return 'running'
      if (turn.outcome === 'completed' && (facts.backgroundWorkHolds || facts.holdsOutsideRun)) return 'background'
      if (turn.outcome === 'failed' && facts.backgroundWorkHolds) return 'background'
      return turn.outcome
  }
}
