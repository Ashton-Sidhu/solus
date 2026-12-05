import type { PrCommentActivityItem, PrConversationItem, ReviewThread } from '@solus/contracts/providers'


export interface ReviewThreadGroups {
  byReview: Map<string, ReviewThread[]>
  standalone: ReviewThread[]
}

export function groupThreadsByReview(
  conversation: readonly PrConversationItem[],
  threads: readonly ReviewThread[],
): ReviewThreadGroups {
  const reviewIds = new Set<string>()
  for (const item of conversation) if (item.kind === 'review') reviewIds.add(item.id)
  const byReview = new Map<string, ReviewThread[]>()
  const standalone: ReviewThread[] = []
  for (const thread of threads) {
    const reviewId = thread.comments[0]?.reviewId
    if (!reviewId || !reviewIds.has(reviewId)) {
      standalone.push(thread)
      continue
    }
    const group = byReview.get(reviewId)
    if (group) group.push(thread)
    else byReview.set(reviewId, [thread])
  }
  return { byReview, standalone }
}

export function reviewIsEvent(review: PrCommentActivityItem, threads: readonly ReviewThread[]): boolean {
  if (review.kind !== 'review') return true
  if (review.reviewState && review.reviewState !== 'COMMENTED') return true
  if (threads.length > 0) return true
  return review.body.replace(/<!--[\s\S]*?-->/g, '').trim().length > 0
}
