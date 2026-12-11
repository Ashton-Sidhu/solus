import type { PrGuidesStore } from '../../../contexts/prs/pr-guides.store.svelte'
import { toasts } from '../../../lib/toasts'
import type { PrTarget } from './pr-cross-project'

export function queueReviewGuides(
  guides: PrGuidesStore,
  target: PrTarget,
  numbers: number[],
): void {
  if (numbers.length === 0) return
  toasts.info(
    numbers.length === 1
      ? `Started generating the review guide for PR #${numbers[0]}`
      : `Started generating ${numbers.length} review guides`,
  )
  void guides
    .request(target.api, target.serverId, target.ctx, numbers)
    .catch((error) => {
      toasts.error("Couldn't queue review guides", {
        description: error instanceof Error ? error.message : String(error),
      })
    })
}
