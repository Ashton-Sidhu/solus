import type { PromptOptions } from '@solus/contracts/types'
import { markPersonTurn, readServiceSession } from '../../data/service-runs/service-run-store'
import { personRunInstructionsOf, serviceInstructionsOf } from './service-instructions'
import { ownerKeyOf, type Actor } from '../../admission/actor'

export interface PromptOrigin {
  sessionId: string
  options: Pick<PromptOptions, 'sender' | 'via'>
  writtenByPerson?: boolean
  actor?: Actor
}

const personTurns = new Set<string>()

export function isServiceTurnNow(sessionId: string): boolean {
  return readServiceSession(sessionId) !== null && !personTurns.has(sessionId)
}

export class ServiceTurns {

  isServiceTurn({ sessionId, options: { sender }, writtenByPerson }: PromptOrigin): boolean {
    if (sender?.kind === 'service') return true
    if (writtenByPerson && !sender) return false
    return readServiceSession(sessionId) !== null
  }

  instructionsOf(origin: PromptOrigin): string | null {
    return this.isServiceTurn(origin) ? serviceInstructionsOf(origin.sessionId) : personRunInstructionsOf(origin.sessionId)
  }

  launched(origin: PromptOrigin): void {
    if (this.isServiceTurn(origin)) personTurns.delete(origin.sessionId)
    else if (readServiceSession(origin.sessionId)) {
      personTurns.add(origin.sessionId)
      const personKey = origin.actor ? ownerKeyOf(origin.actor) : null
      if (personKey) markPersonTurn(origin.sessionId, personKey, Date.now())
    }
  }

  mayJoin(origin: PromptOrigin): boolean {
    return !personTurns.has(origin.sessionId) || !this.isServiceTurn(origin)
  }
}
