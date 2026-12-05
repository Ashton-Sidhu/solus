import type { SessionStatus } from '@solus/contracts/types'

export type TurnPhase = 'Working' | 'Needs approval' | 'Needs your input' | 'Done' | 'Failed' | 'Stopped'

export function turnPhaseFor(status: SessionStatus, awaitingApproval: boolean): TurnPhase | null {
  switch (status) {
    case 'running':
      return 'Working'
    case 'awaiting_plan':
      return 'Needs approval'
    case 'awaiting_input':
      return awaitingApproval ? 'Needs approval' : 'Needs your input'
    case 'completed':
    case 'background':
      return 'Done'
    case 'failed':
    case 'dead':
      return 'Failed'
    case 'interrupted':
      return 'Stopped'
    default:
      return null
  }
}

export class TurnAnnouncer {
  private conversationId: string | null = null
  private phase: TurnPhase | null = null
  text = ''

  observe(conversationId: string, phase: TurnPhase | null): TurnPhase | null {
    if (conversationId !== this.conversationId) {
      this.conversationId = conversationId
      this.phase = phase
      this.text = ''
      return null
    }
    if (phase === null || phase === this.phase) return null
    const isBaseline = this.phase === null
    this.phase = phase
    if (isBaseline) return null
    this.text = phase
    return phase
  }
}
