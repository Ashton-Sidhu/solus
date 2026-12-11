import type { DraftReview, DraftReviewComment, PrReviewVerdict } from '@solus/contracts/providers'


export interface PendingReviewComment extends DraftReviewComment {
  id: string
  headSha: string
  code?: string
}

export interface ReviewDraft {
  summary: string
  comment: string
  comments: PendingReviewComment[]
}

export const EMPTY_REVIEW_DRAFT: ReviewDraft = { summary: '', comment: '', comments: [] }

const VERDICT_EVENTS = {
  comment: 'COMMENT',
  approve: 'APPROVE',
  'request-changes': 'REQUEST_CHANGES',
} as const satisfies Record<PrReviewVerdict, DraftReview['event']>

export function isReviewDraftEmpty(draft: ReviewDraft): boolean {
  return draft.summary.trim() === '' && draft.comment.trim() === '' && draft.comments.length === 0
}

export function currentReviewComments(draft: ReviewDraft, headSha: string): PendingReviewComment[] {
  return draft.comments.filter((comment) => comment.headSha === headSha)
}


export function draftReview(input: { verdict: PrReviewVerdict; body: string; comments: readonly PendingReviewComment[]; headSha: string; baseSha?: string }): DraftReview {
  const review: DraftReview = {
    body: input.body.trim(),
    event: VERDICT_EVENTS[input.verdict],
    commitId: input.headSha,
    comments: input.comments
      .filter((comment) => comment.headSha === input.headSha)
      .map(({ path, line, startLine, side, body }): DraftReviewComment => (
        startLine !== undefined && startLine !== line
          ? { path, line, startLine, side, body: body.trim() }
          : { path, line, side, body: body.trim() })),
  }
  if (input.baseSha) review.baseSha = input.baseSha
  return review
}

export function clearSubmittedReview(current: ReviewDraft, submitted: Pick<ReviewDraft, 'summary' | 'comments'>): ReviewDraft {
  return {
    comment: current.comment,
    summary: current.summary === submitted.summary ? '' : current.summary,
    comments: current.comments.filter((comment) => !submitted.comments.some((sent) =>
      sent.id === comment.id
      && sent.body === comment.body
      && sent.headSha === comment.headSha
      && sent.path === comment.path
      && sent.side === comment.side
      && sent.line === comment.line
      && sent.startLine === comment.startLine)),
  }
}





