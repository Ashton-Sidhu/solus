import { cutText } from '@solus/contracts/text-cut'
import { sameUser, type Attribution, type User, type UserId } from '@solus/contracts/user'
import { isAgentNotice, isNoReplyNotice } from './conversation-notices'

export type TurnEnd = {
  kind: 'stopped' | 'failed' | 'no-reply'
  cause: string
  detail: string
  timestamp: number
  by?: User
  byAgent?: Extract<Attribution, { kind: 'agent' }>
}

export interface TurnStopper {
  isYou: boolean
  name: string | null
}

const ERROR_RE = /^Error:\s*/
const DEAD_RE = /^Session (ended unexpectedly|stopped responding)/

function shortCause(text: string): string {
  const first = text.split('\n').map((line) => line.trim()).find(Boolean) ?? ''
  return first.length > 64 ? `${cutText(first, 61)}…` : first
}

export function turnEndFor(message: { content: string; timestamp: number }): TurnEnd | null {
  const content = message.content.trim()
  if (isNoReplyNotice(content)) {
    return { kind: 'no-reply', cause: '', detail: '', timestamp: message.timestamp }
  }
  if (isAgentNotice(content)) {
    const text = content.replace(/^\[/, '').replace(/\]$/, '')
    if (/by user/i.test(text)) return { kind: 'stopped', cause: '', detail: '', timestamp: message.timestamp }
    const cause = text.replace(/^request (interrupted|cancelled|canceled)\s*/i, '').trim() || 'cancelled'
    return { kind: 'stopped', cause, detail: '', timestamp: message.timestamp }
  }
  if (DEAD_RE.test(content)) {
    return {
      kind: 'failed',
      cause: shortCause(content),
      detail: content,
      timestamp: message.timestamp,
    }
  }
  if (ERROR_RE.test(content)) {
    const body = content.replace(ERROR_RE, '')
    return {
      kind: 'failed',
      cause: shortCause(body),
      detail: body.trim(),
      timestamp: message.timestamp,
    }
  }
  return null
}

/** Who stopped a turn. A host without accounts has one person, so a stop that names nobody is theirs. */
export function turnStopper(end: TurnEnd, self: UserId | null): TurnStopper {
  if (end.by) return { isYou: !!self && sameUser(end.by.id, self), name: end.by.displayName }
  if (end.byAgent) return { isYou: false, name: end.byAgent.title ?? 'An agent' }
  return { isYou: !end.cause && !self, name: null }
}
