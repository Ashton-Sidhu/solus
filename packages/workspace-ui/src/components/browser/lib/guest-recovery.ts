
export const GUEST_RECOVERY_WINDOW_MS = 30_000
export const GUEST_RECOVERY_MAX_ATTEMPTS = 3
export const GUEST_RECOVERY_BASE_DELAY_MS = 250

export interface GuestRecoveryState {
  attempts: number
  windowStartedAt: number | null
}

export interface GuestRecoveryPlan {
  delayMs: number
  state: GuestRecoveryState
}

export const NO_GUEST_CRASHES: GuestRecoveryState = { attempts: 0, windowStartedAt: null }

export function planGuestRecovery(state: GuestRecoveryState, now: number): GuestRecoveryPlan | null {
  const startsNewWindow = state.windowStartedAt === null
    || now - state.windowStartedAt >= GUEST_RECOVERY_WINDOW_MS
  const attempts = startsNewWindow ? 0 : state.attempts
  if (attempts >= GUEST_RECOVERY_MAX_ATTEMPTS) return null
  return {
    delayMs: GUEST_RECOVERY_BASE_DELAY_MS * 2 ** attempts,
    state: {
      attempts: attempts + 1,
      windowStartedAt: startsNewWindow ? now : state.windowStartedAt,
    },
  }
}
