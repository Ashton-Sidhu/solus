

export type SessionSettledBy = 'person' | 'pull-request' | 'issue' | 'idle'

export interface SessionState {
  autoSettleDisabledAt?: number | undefined
  settledAt: number | null
  settledBy: SessionSettledBy | null
}

export interface SessionView {
  pinOrderKey?: string | undefined
  activeOrderKey?: string | undefined
  viewedAt?: number | undefined
  settledAt: number | null
  archivedAt: number | null
  snoozedUntil: number | null
  snoozeNote: string | null
}

export const UNSETTLED_SESSION_STATE: SessionState = { settledAt: null, settledBy: null }

export const EMPTY_SESSION_VIEW: SessionView = { settledAt: null, archivedAt: null, snoozedUntil: null, snoozeNote: null }

export const SESSION_LIST_IDLE_MS = 30 * 24 * 60 * 60_000

export interface SessionChanged {
  state?: SessionState
  view?: SessionView
}

export interface SessionChange {
  autoSettle?: boolean | undefined
  pinOrderKey?: string | undefined
  activeOrderKey?: string | undefined
  settled?: boolean
  archived?: boolean
  snoozedUntil?: number | null
  snoozeNote?: string
}

export function settleFor(state: SessionState | null | undefined, view: SessionView | null | undefined): SessionState {
  if (view?.settledAt != null) return { settledAt: view.settledAt, settledBy: 'person' }
  return state?.settledAt != null ? state : UNSETTLED_SESSION_STATE
}
