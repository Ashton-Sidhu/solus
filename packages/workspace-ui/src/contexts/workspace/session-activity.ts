import type { Session } from '@solus/contracts/types'


const TURN_START_SCAN_DEPTH = 200

export function turnStartedAt(session: Session): number {
  if (session.currentTurnStartedAt) return session.currentTurnStartedAt
  const messages = session.messages
  const floor = Math.max(0, messages.length - TURN_START_SCAN_DEPTH)
  for (let i = messages.length - 1; i >= floor; i--) {
    const message = messages[i]
    if (message.role === 'user' && message.timestamp) return message.timestamp
  }
  return 0
}

export function lastActivityAt(session: Session): number {
  return session.messages.at(-1)?.timestamp ?? 0
}

export function firstActivityAt(session: Session): number {
  if (session.startedAt) return session.startedAt
  const messages = session.messages
  for (let i = 0; ; i++) {
    const message = messages[i]
    if (!message) return Number.MAX_SAFE_INTEGER
    if (message.timestamp) return message.timestamp
  }
}

export function withLazyActivity<Row extends object>(
  row: Row,
  read: () => number,
): Row & { readonly lastActivityAt: number } {
  return Object.defineProperty(row, 'lastActivityAt', { get: read, enumerable: true, configurable: true }) as Row & {
    readonly lastActivityAt: number
  }
}
