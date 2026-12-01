import type { RelaySource } from '@solus/contracts/session-exchange'

const NEEDS_PERSON: ReadonlySet<RelaySource['state']> = new Set(['question', 'plan', 'permission', 'rate_limited'])

/** Whether a session's update waits on the person, so its card's question can show. */
export function relayNeedsPerson(source: RelaySource): boolean {
  return NEEDS_PERSON.has(source.state)
}

/** A session's name on the message rail: its card's title, else the start of its id. */
export function relayTitle(source: RelaySource): string {
  return source.title || source.sessionId.slice(0, 8)
}
