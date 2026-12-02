import type { SeatProvider, SeatStatus } from '@solus/contracts/seats'
import type { AgentMetadata } from '@solus/contracts/types'
import type { CloudAgentSeat } from '@solus/client-core/cloud-account'

/**
 * Whether a draft must connect a seat before its first send (docs/projects.md,
 * "Chats"; decision S7): only on a host that gives this client seats of
 * its own (an organization member), once the host has listed them, and only
 * when the chosen agent's seat is not connected. Unknown is not "needed": a
 * notice must never claim a seat is missing before the host said so.
 */
export function seatNeeded(
  hasSeats: boolean | undefined,
  seats: readonly SeatStatus[] | undefined,
  provider: SeatProvider,
): boolean {
  if (hasSeats !== true || !seats) return false
  return seats.find((seat) => seat.provider === provider)?.state !== 'connected'
}

/**
 * Whether the account has connected an agent that its cloud machine still says
 * the person must connect (`AgentMetadata.needsConnection`). The account's login
 * reaches the machine's seat folder by a sync, and the machine reads it at its
 * next answer: one more read lets the picker and the default agent see it.
 */
export function cloudSeatsAhead(agents: readonly AgentMetadata[], seats: readonly CloudAgentSeat[]): boolean {
  return agents.some((agent) => agent.needsConnection === true && seats.some((seat) => seat.provider === agent.id && seat.connected))
}
