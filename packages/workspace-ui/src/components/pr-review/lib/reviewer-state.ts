import type { PrReviewer } from '@solus/contracts/providers'

export function reviewerStateLabel(state: PrReviewer['state']): string {
  switch (state) {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes'
    case 'COMMENTED':
      return 'commented'
    case 'DISMISSED':
      return 'dismissed'
    default:
      return 'pending'
  }
}

export function reviewerStateColor(state: PrReviewer['state']): string {
  switch (state) {
    case 'APPROVED':
      return 'var(--solus-art-positive)'
    case 'CHANGES_REQUESTED':
      return 'var(--solus-art-negative)'
    default:
      return 'var(--muted-foreground)'
  }
}

export function reviewerRingColor(state: PrReviewer['state']): string {
  return state === null ? 'color-mix(in oklch, var(--foreground) 14%, transparent)' : reviewerStateColor(state)
}

export interface ReviewerRowAction {
  kind: 'remove' | 're-request'
  label: string
}

export function reviewerRowAction(state: PrReviewer['state']): ReviewerRowAction {
  return state === null
    ? { kind: 'remove', label: 'Remove' }
    : { kind: 're-request', label: 'Re-request' }
}
