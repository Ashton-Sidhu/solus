import type { RecordPublication, SessionStatus } from './types'

export type SessionSettledBy = 'person' | 'pull-request' | 'issue' | 'idle'

export interface SessionState {
  autoSettleDisabledAt?: number | undefined
  settledAt: number | null
  settledBy: SessionSettledBy | null
}

export type SessionReadAction =
  | { kind: 'select' | 'expand' | 'unread' }
  | { kind: 'visible' | 'hidden' | 'dismiss' | 'toggle'; turnId: string }

export interface SessionReadState {
  unread: 'finished' | 'failed' | 'marked' | null
  turnId: string | null
  revision: number
}

export function canToggleSessionRead(status: SessionStatus | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'dead'
}

export interface SessionView {
  readState?: SessionReadState | undefined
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

export interface SessionTreeCompletion {
  completed: { sessionId: string; view: SessionView }[]
  remote: { sessionId: string; runnerHostId: string; organizationId: string; publication: RecordPublication }[]
}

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

export function withLatestSessionRead(view: SessionView, previous: SessionView | null | undefined): SessionView {
  if (!previous?.readState || (view.readState && view.readState.revision >= previous.readState.revision)) return view
  return { ...view, readState: previous.readState, viewedAt: previous.viewedAt }
}

export function settleFor(state: SessionState | null | undefined, view: SessionView | null | undefined): SessionState {
  if (view?.settledAt != null) return { settledAt: view.settledAt, settledBy: 'person' }
  return state?.settledAt != null ? state : UNSETTLED_SESSION_STATE
}
