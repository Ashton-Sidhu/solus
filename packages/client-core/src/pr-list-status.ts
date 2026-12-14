import type { PullRequest } from '@solus/contracts/providers'
import { hostCanMerge } from '@solus/contracts/pull-request-merge'

export function hasMergeConflicts(pr: {
  state: PullRequest['state']
  mergeable?: boolean | null
  mergeStateStatus?: string | null
}): boolean {
  return pr.state === 'open' && (pr.mergeStateStatus === 'dirty' || pr.mergeable === false)
}

export function isReviewRequestedFrom(pr: PullRequest, viewerLogin: string | null | undefined): boolean {
  const login = viewerLogin?.toLowerCase()
  return !!login && !!pr.requestedReviewers?.some((reviewer) => reviewer.login?.toLowerCase() === login)
}

export function prListStatus(pr: PullRequest, reviewRequested = false) {
  if (pr.state !== 'open') return null
  if (pr.checksState === 'failing') return 'failing'
  if (hasMergeConflicts(pr)) return 'conflict'
  if (pr.reviewStatus === 'changes-requested') return 'changes-requested'
  if (pr.draft) return 'draft'
  if (pr.needsMyReview || reviewRequested || isReviewRequestedFrom(pr, pr.viewer)) return 'your-review'
  if (pr.checksState === 'pending') return 'pending'
  if (pr.reviewStatus === 'review-required') return 'review-required'
  if (pr.mergeQueue?.entry) return 'queued'
  if (pr.mergeStateStatus === 'behind') return 'behind'
  if (pr.mergeStateStatus === 'blocked') return 'blocked'
  if (pr.reviewStatus === 'approved') {
    return pr.checksState === 'passing' && hostCanMerge(pr) ? 'ready' : 'approved'
  }
  return pr.checksState === 'passing' ? 'passing' : null
}
