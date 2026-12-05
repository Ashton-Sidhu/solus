import { hostPathSegments, hostPathSeparator } from '@solus/contracts/host-path'
import type { TranscriptItem } from './transcript-model'

type WorktreeOfferItem = Extract<TranscriptItem, { kind: 'worktree_offer' }>

export function shortWorktreePath(path: string): string {
  const parts = hostPathSegments(path)
  const separator = hostPathSeparator(path)
  return parts.length <= 2 ? path : `…${separator}${parts.slice(-2).join(separator)}`
}

export interface WorktreeOfferText {
  eyebrow: string
  title: string
  detail: string
  canDecide: boolean
  failed: boolean
}

export function worktreeOfferText(offer: WorktreeOfferItem): WorktreeOfferText {
  const title = `The agent is working in worktree ${offer.branch || shortWorktreePath(offer.path)}`
  switch (offer.resolution?.decision) {
    case 'switched':
      return { eyebrow: 'Switched to the worktree', title, detail: '', canDecide: false, failed: false }
    case 'kept':
      return { eyebrow: 'Kept the current checkout', title, detail: '', canDecide: false, failed: false }
    case 'failed':
      return { eyebrow: 'Switch failed', title, detail: offer.resolution.error, canDecide: true, failed: true }
    default:
      return { eyebrow: 'Agent worktree', title, detail: 'Switch this session to it?', canDecide: true, failed: false }
  }
}
