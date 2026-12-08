import type { RelaySource } from '@solus/contracts/session-exchange'

export function relayTitle(source: RelaySource): string {
  return source.title || source.sessionId.slice(0, 8)
}
