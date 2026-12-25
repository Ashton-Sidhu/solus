import type { PermissionDecision, RateLimitDecisionAction } from '@solus/contracts/types'
import { attributionLabel, sameUser, type Attribution, type User, type UserId } from '@solus/contracts/user'
import { firstName } from '../../users/lib/users'
import { isMac } from '../../../lib/keybindings/match'

export function actorName(by: User | undefined, self: UserId | null): string | null {
  if (!by) return null
  return self && sameUser(by.id, self) ? 'you' : by.displayName
}

export function attributionName(by: Attribution, self: UserId | null): string {
  switch (by.kind) {
    case 'user': return actorName(by.user, self) ?? by.user.displayName
    case 'agent': return by.for ? (self && sameUser(by.for.id, self) ? 'Solus agent' : `${possessive(by.for, self)} agent`) : by.title ?? 'an agent'
    case 'automation': return by.for ? `${possessive(by.for, self)} automation` : by.name ?? 'an automation'
    case 'service':
    case 'upstream':
    case 'system': return attributionLabel(by)
  }
}

function possessive(user: User, self: UserId | null): string {
  return self && sameUser(user.id, self) ? 'your' : `${firstName(user.displayName)}'s`
}

export function otherPerson(by: User | null | undefined, self: UserId | null): User | null {
  if (!by || !self || sameUser(by.id, self)) return null
  return by
}

export function promptWriter(message: { author?: User; suggestedBy?: User }, self: UserId | null): User | null {
  return otherPerson(message.suggestedBy ?? message.author, self)
}

export function needsLabel(turnAuthor: User | null | undefined, self: UserId | null): string {
  const other = otherPerson(turnAuthor, self)
  return other ? `Needs ${firstName(other.displayName)}` : 'Needs you'
}

export function waitingOnLabel(turnAuthor: User | null | undefined, self: UserId | null): string {
  const other = otherPerson(turnAuthor, self)
  return other ? `Waiting on ${firstName(other.displayName)}` : 'Waiting on you'
}

export function callTitle(serverName: string | undefined, turnAuthor: User | null | undefined, self: UserId | null): string {
  const other = otherPerson(turnAuthor, self)
  const call = other ? `${firstName(other.displayName)}'s call` : 'your call'
  return serverName ? `${serverName} needs ${call}` : `Needs ${call}`
}

export function othersTurnLabel(turnAuthor: User | null | undefined, self: UserId | null): string | null {
  const other = otherPerson(turnAuthor, self)
  return other ? `${firstName(other.displayName)}'s turn` : null
}

export function busyPlaceholder(teammate: User | null, hasKeyboard: boolean): string {
  if (teammate) {
    const turn = `${firstName(teammate.displayName)}'s turn`
    return hasKeyboard ? `Enter to queue after ${turn}` : `Send to queue after ${turn}...`
  }
  const queueKey = isMac ? '⌥Enter' : 'Alt+Enter'
  return hasKeyboard ? `Enter to steer now · ${queueKey} to queue next` : 'Send to steer this response...'
}

export function answersTurn(turnAuthor: User | null | undefined, self: UserId | null): boolean {
  return otherPerson(turnAuthor, self) === null
}

export function permissionDecisionNotice(decision: PermissionDecision, subject: string): string {
  if (decision === 'denied') return `denied ${subject}`
  if (decision === 'approved_for_project') return `approved ${subject} for this project`
  if (decision === 'approved_for_session') return `approved ${subject} for this session`
  return `approved ${subject}`
}

export function rateLimitDecisionNotice(action: RateLimitDecisionAction): string {
  if (action === 'send_now') return 'sent the held prompt now'
  if (action === 'stop') return 'stopped and discarded the held prompt'
  return 'queued the prompt until the limit resets'
}

export function heldPromptOwner(author: User | undefined, self: UserId | null): string {
  const name = actorName(author, self)
  if (!name) return 'a'
  return name === 'you' ? 'your' : `${firstName(name)}'s`
}

export function limitTitle(windowLabel: string, turnAuthor: User | null | undefined, self: UserId | null): string {
  const other = otherPerson(turnAuthor, self)
  const limit = `the ${windowLabel || 'usage'} limit`
  return other ? `${firstName(other.displayName)}'s seat reached ${limit}` : `Reached ${limit}`
}
