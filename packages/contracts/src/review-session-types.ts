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
}

export interface ReviewSessionState {
  entries: ReviewSessionEntry[]
  cursor: number
  pending: PendingDisposition[]
}
