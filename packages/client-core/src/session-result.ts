import type { SessionStatus } from '@solus/contracts/types'

export type SessionResult = 'finished' | 'failed' | 'unread'

export function pendingSessionResult(status: SessionStatus, unread: boolean): SessionResult | null {
  if (!unread) return null
  if (status === 'failed' || status === 'dead') return 'failed'
  if (status === 'completed') return 'finished'
  return status === 'idle' ? 'unread' : null
}

const READ_DELAY_MS = 1000

export function scheduleSessionRead(result: SessionResult | null, read: () => void): (() => void) | undefined {
  if (!result || result === 'failed') return
  const timer = setTimeout(read, READ_DELAY_MS)
  return () => clearTimeout(timer)
}
