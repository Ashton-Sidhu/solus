import { sameUser, type User } from '@solus/contracts/user'
import { hostNoticeKind } from '@solus/client-core/host-notice'
import type { Turn, TurnMessage } from './conversation-turns'

export interface UserBurst {
  groupedWithNext: boolean
  continuesBurst: boolean
}

export const NO_BURST: UserBurst = { groupedWithNext: false, continuesBurst: false }

export function personMessage(turn: Turn<TurnMessage> | undefined): TurnMessage | null {
  const lead = turn?.lead
  if (lead?.kind !== 'user') return null
  if (lead.message.sender || hostNoticeKind(lead.message)) return null
  return lead.message
}

function isBare(turn: Turn<TurnMessage>): boolean {
  return turn.body.length === 0 && turn.tail.length === 0 && turn.images.length === 0 && turn.end === null
}

function sameAuthor(a: TurnMessage, b: TurnMessage): boolean {
  return samePerson(a.author, b.author) && samePerson(a.suggestedBy, b.suggestedBy)
}

function samePerson(a: User | undefined, b: User | undefined): boolean {
  if (!a || !b) return !a && !b
  return sameUser(a.id, b.id)
}

export function joinsUserBurst(previous: Turn<TurnMessage> | undefined, next: Turn<TurnMessage> | undefined): boolean {
  if (!previous || !isBare(previous)) return false
  const before = personMessage(previous)
  const after = personMessage(next)
  return !!before && !!after && sameAuthor(before, after)
}

export function userBurstAt(turns: readonly Turn<TurnMessage>[], index: number): UserBurst {
  const groupedWithNext = joinsUserBurst(turns[index], turns[index + 1])
  const continuesBurst = joinsUserBurst(turns[index - 1], turns[index])
  return groupedWithNext || continuesBurst ? { groupedWithNext, continuesBurst } : NO_BURST
}
