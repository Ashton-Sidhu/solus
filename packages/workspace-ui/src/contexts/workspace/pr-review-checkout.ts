import { worktreeProjectRoot, type GitCheckout, type PrReviewContext } from '@solus/contracts/types'

export function prReviewGitCheckout(
  review: Pick<PrReviewContext, 'branch' | 'baseRef' | 'worktreePath'>,
): GitCheckout {
  return {
    repoRoot: worktreeProjectRoot(review.worktreePath),
    branch: review.branch,
    targetBranch: review.baseRef,
    worktreePath: review.worktreePath,
  }
}
