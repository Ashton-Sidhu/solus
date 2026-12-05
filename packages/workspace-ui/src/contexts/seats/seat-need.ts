import type { SeatProvider, SeatStatus } from '@solus/contracts/seats'

export function seatNeeded(
  hasSeats: boolean | undefined,
  seats: readonly SeatStatus[] | undefined,
  provider: SeatProvider,
): boolean {
  if (hasSeats !== true || !seats) return false
  return seats.find((seat) => seat.provider === provider)?.state !== 'connected'
}
