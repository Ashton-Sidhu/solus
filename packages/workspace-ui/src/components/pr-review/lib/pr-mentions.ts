import type { PrReviewer, PrReviewerCandidate, PullRequest, ReviewThread } from '@solus/contracts/providers'
import { isMentionableLogin, type CodeHostAccount } from '../../mentions/lib/code-host-mentions'

export interface PrMentionSources {
  author: string
  authorAvatarUrl?: string
  reviewers: readonly PrReviewer[]
  threads: readonly ReviewThread[]
  candidates: readonly PrReviewerCandidate[]
}

export function prMentionAccounts(sources: PrMentionSources): CodeHostAccount[] {
  const threadAuthors = sources.threads
    .flatMap((thread) => thread.comments)
    .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt))
    .map((comment) => ({ login: comment.author, avatarUrl: comment.authorAvatarUrl }))
  const ordered: CodeHostAccount[] = [
    { login: sources.author, avatarUrl: sources.authorAvatarUrl || undefined },
    ...sources.reviewers.map((reviewer) => ({ login: reviewer.login, avatarUrl: reviewer.avatarUrl })),
    ...threadAuthors,
    ...sources.candidates.flatMap((candidate) =>
      candidate.kind === 'user' ? [{ login: candidate.login, avatarUrl: candidate.avatarUrl }] : []),
  ]
  const seen = new Set<string>()
  return ordered.filter((account) => {
    const key = account.login.toLowerCase()
    if (!isMentionableLogin(account.login) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export interface PrMentionStore {
  reviewers?: PrReviewer[]
  reviewerCandidates?: PrReviewerCandidate[]
  capabilities: Pick<PullRequest['capabilities'], 'reviewerCandidates'>
  loadReviewers(): Promise<PrReviewer[]>
  loadReviewerCandidates(): Promise<PrReviewerCandidate[]>
}

export function warmPrMentions(pullRequest: PrMentionStore): void {
  if (!pullRequest.reviewers) void pullRequest.loadReviewers().catch(() => {})
  if (!pullRequest.reviewerCandidates && pullRequest.capabilities.reviewerCandidates) {
    void pullRequest.loadReviewerCandidates().catch(() => {})
  }
}
