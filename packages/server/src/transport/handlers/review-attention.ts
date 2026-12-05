import type { PullRequest } from '@solus/contracts/providers'

export function attachReviewAttention(
  pullRequests: PullRequest[],
  viewer: string,
): PullRequest[] {
  const login = viewer.toLowerCase()
  return pullRequests.map((pr) => {
    if (pr.state !== 'open' || pr.author.toLowerCase() === login) return pr
    const requested = pr.requestedReviewers?.some((reviewer) => reviewer.login.toLowerCase() === login)
    const assigned = pr.assignees?.some((assignee) => assignee.toLowerCase() === login)
    if (!requested && !assigned) return pr
    return {
      ...pr,
      needsMyReview: true,
      reviewAttention: requested ? 'requested' : 'assigned',
    }
  })
}
