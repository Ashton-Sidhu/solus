import type { Activity, WorktreeOfferResolution } from '@solus/contracts/activity'
import type { Message } from '@solus/contracts/types'
import { hostPathSegments, hostPathSeparator } from '@solus/contracts/host-path'


export type WorktreeOffer = Extract<Activity, { kind: 'worktree_offered' }>
type WorktreeOfferDecided = Extract<Activity, { kind: 'worktree_offer_decided' }>

export function applyWorktreeOfferResolution(
  messages: readonly Message[],
  offerId: string,
  resolution: WorktreeOfferResolution,
): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const activity = messages[index].activity
    if (activity?.kind !== 'worktree_offered' || activity.id !== offerId) continue
    activity.resolution = resolution
    return true
  }
  return false
}

export function foldWorktreeOfferDecision(messages: readonly Message[], decided: WorktreeOfferDecided): void {
  applyWorktreeOfferResolution(messages, decided.offerId, decided.resolution)
}

export function shortWorktreePath(path: string): string {
  const parts = hostPathSegments(path)
  const separator = hostPathSeparator(path)
  return parts.length <= 2 ? path : `…${separator}${parts.slice(-2).join(separator)}`
}

export interface WorktreeOfferView {
  title: string
  type: string
  target: string
  detail: string
  canDecide: boolean
  failed: boolean
}

export function worktreeOfferView(offer: WorktreeOffer): WorktreeOfferView {
  const base = {
    title: 'The agent is working in another worktree',
    target: offer.branch || shortWorktreePath(offer.path),
  }
  switch (offer.resolution?.decision) {
    case 'switched':
      return { ...base, type: 'switched', detail: '', canDecide: false, failed: false }
    case 'kept':
      return { ...base, type: 'kept current', detail: '', canDecide: false, failed: false }
    case 'failed':
      return { ...base, type: 'failed', detail: `The switch failed: ${offer.resolution.error}`, canDecide: true, failed: true }
    default:
      return { ...base, type: 'worktree', detail: '', canDecide: true, failed: false }
  }
}
