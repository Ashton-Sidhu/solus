export type ReviewOutcome =
  | 'approved'
  | 'changes_requested'
  | 'commented'
  | 'deferred'
  | 'skipped'

export interface PendingDisposition {
  prNumber: number
  outcome: ReviewOutcome
  body?: string
  heldAt: number
}

export interface ReviewSessionEntry {
  prNumber: number
  outcome: ReviewOutcome | null
  openedAt: number | null
  dwellMs: number
}

export interface ReviewSessionState {
  entries: ReviewSessionEntry[]
  cursor: number
  pending: PendingDisposition[]
  startedAt: number
  endedAt: number | null
}
