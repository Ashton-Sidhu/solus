import type { ListChecksSpec } from '../../ui/list-page/list-page'
import type { PrStatusKey, PrVerdict } from './prs-list-view'

export const PR_STATUS_TONE = {
  open: 'text-(--solus-success)',
  draft: 'text-muted-foreground',
  merged: 'text-(--review)',
  closed: 'text-(--solus-danger)',
} satisfies Record<PrStatusKey, string>

export const PR_CHECKS_TONE = {
  passing: 'text-(--solus-success)',
  pending: 'text-(--solus-warning)',
  failing: 'text-(--solus-danger)',
  none: 'text-muted-foreground',
} satisfies Record<ListChecksSpec['state'], string>

export const PR_VERDICT_TONE = {
  approved: 'text-(--solus-success)',
  'changes-requested': 'text-(--solus-warning)',
} satisfies Record<PrVerdict, string>

export const PR_ADDITIONS_TONE = 'text-(--solus-diff-added-text-vivid)'
export const PR_DELETIONS_TONE = 'text-(--solus-diff-removed-text-vivid)'
