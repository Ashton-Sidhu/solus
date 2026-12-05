import type { TurnRefusal } from '@solus/contracts/organization-scope'

export interface RefusedTurn {
  serverId: string
  sessionId: string
  code: TurnRefusal
  message: string
}

class TurnRefusalStore {
  refused = $state<RefusedTurn | null>(null)

  note(refused: RefusedTurn): void {
    this.refused = refused
  }

  visibleFor(serverId: string | undefined, sessionId: string): boolean {
    const refused = this.refused
    return refused !== null && refused.serverId === serverId && refused.sessionId === sessionId
  }

  dismiss(): void {
    this.refused = null
  }
}

export const turnRefusalStore = new TurnRefusalStore()
