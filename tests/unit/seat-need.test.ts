import { describe, expect, test } from 'bun:test'
import type { SeatStatus } from '@solus/contracts/seats'
import { seatNeeded } from '@solus/workspace-ui/contexts/seats/seat-need'

// A member of an organization runs each turn on their own seat. A draft or an
// open shared session says so before the send, never only after a refusal.

function seat(provider: SeatStatus['provider'], state: SeatStatus['state']): SeatStatus {
  return { provider, state, usageCapable: true }
}

describe('seat state before send (S7)', () => {
  test('a member with no seat for the chosen agent needs one', () => {
    expect(seatNeeded(true, [seat('claude-code', 'none'), seat('codex', 'connected')], 'claude-code')).toBe(true)
    expect(seatNeeded(true, [seat('claude-code', 'expired')], 'claude-code')).toBe(true)
    expect(seatNeeded(true, [], 'codex')).toBe(true)
  })

  test('a connected seat for the chosen agent needs nothing', () => {
    expect(seatNeeded(true, [seat('claude-code', 'none'), seat('codex', 'connected')], 'codex')).toBe(false)
  })

  test('a host that does not give this client seats never asks', () => {
    // WHY: the owner's turns run on the host login, and a personal host has no
    // seats at all; a "Connect" there would be a false alarm.
    expect(seatNeeded(false, [seat('claude-code', 'none')], 'claude-code')).toBe(false)
    expect(seatNeeded(undefined, undefined, 'claude-code')).toBe(false)
  })

  test('before the host lists the seats, the notice does not guess', () => {
    expect(seatNeeded(true, undefined, 'claude-code')).toBe(false)
  })
})
