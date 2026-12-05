import type { RelaySource } from '@solus/contracts/session-exchange'

const NEEDS_PERSON: ReadonlySet<RelaySource['state']> = new Set(['question', 'plan', 'permission', 'rate_limited'])

export function relayNeedsPerson(source: RelaySource): boolean {
  return NEEDS_PERSON.has(source.state)
}

export function relayTitle(source: RelaySource): string {
  return source.title || source.sessionId.slice(0, 8)
}
