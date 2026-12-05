import type { AgentId } from '@solus/contracts/types'
import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { seatFor, type Actor } from '../../admission/actor'
import { seatKey } from '../seats/seat-manager'
import type { RateLimitState } from '../rate-limits'
import type { UsageLimitsStore } from '../../usage/usage-store'

export interface ProviderSpent {
  resetsAt: number | null
}

export function seatOf(readers: Pick<ProviderUsageReaders, 'actorOf'>, sessionId: string | undefined): Seat {
  const actor = sessionId ? readers.actorOf(sessionId) : undefined
  return actor ? seatFor(actor) : HOST_LOGIN_SEAT
}

export interface ProviderUsageReaders {
  usage: Pick<UsageLimitsStore, 'spentUntil'>
  held: Pick<RateLimitState, 'held'>
  providerOf(sessionId: string): AgentId | undefined
  actorOf(sessionId: string): Actor | undefined
}

export function providerSpent(readers: ProviderUsageReaders, provider: AgentId, seat: Seat, now = Date.now()): ProviderSpent | null {
  const key = seatKey(seat)
  const signs: ProviderSpent[] = readers.held.held(now / 1000)
    .filter(({ sessionId }) => readers.providerOf(sessionId) === provider && seatKey(seatOf(readers, sessionId)) === key)
    .map(({ event }) => ({ resetsAt: event.resetsAt }))
  const quota = key === seatKey(HOST_LOGIN_SEAT) ? readers.usage.spentUntil(provider, now) : null
  if (quota) signs.push(quota)
  if (signs.length === 0) return null
  const resets = signs.flatMap((sign) => (sign.resetsAt === null ? [] : [sign.resetsAt]))
  return { resetsAt: resets.length > 0 ? Math.max(...resets) : null }
}
