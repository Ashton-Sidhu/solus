import type { Message } from '@solus/contracts/types'
import { sameUser, type User } from '@solus/contracts/user'
import { hostNoticeKind } from '@solus/client-core/host-notice'
import type { Turn } from './turns'

export interface UserBurst {
  groupedWithNext: boolean
  continuesBurst: boolean
}

export const NO_BURST: UserBurst = { groupedWithNext: false, continuesBurst: false }

function personMessage(turn: Turn | undefined): Message | null {
  const lead = turn?.lead
  if (lead?.kind !== 'user') return null
  if (lead.message.sender || hostNoticeKind(lead.message)) return null
  return lead.message
}

function isBare(turn: Turn): boolean {
  return turn.body.length === 0 && turn.tail.length === 0 && turn.images.length === 0 && turn.end === null
}

function sameAuthor(a: Message, b: Message): boolean {
  return samePerson(a.author, b.author) && samePerson(a.suggestedBy, b.suggestedBy)
}

function samePerson(a: User | undefined, b: User | undefined): boolean {
  if (!a || !b) return !a && !b
  return sameUser(a.id, b.id)
}

function joins(previous: Turn | undefined, next: Turn | undefined): boolean {
  if (!previous || !isBare(previous)) return false
  const before = personMessage(previous)
  const after = personMessage(next)
  return !!before && !!after && sameAuthor(before, after)
}

export function userBurstAt(turns: readonly Turn[], index: number): UserBurst {
  const groupedWithNext = joins(turns[index], turns[index + 1])
  const continuesBurst = joins(turns[index - 1], turns[index])
  return groupedWithNext || continuesBurst ? { groupedWithNext, continuesBurst } : NO_BURST
}
