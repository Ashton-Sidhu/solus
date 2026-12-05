import type { DraftReview, DraftReviewComment, PrReviewVerdict } from '@solus/contracts/providers'
import { OFFLINE_REASON } from '../detail/pull-request-view'


export interface PendingReviewComment extends DraftReviewComment {
  id: string
  headSha: string
}

export interface ReviewDraft {
  summary: string
  comments: PendingReviewComment[]
}

export const EMPTY_REVIEW_DRAFT: ReviewDraft = { summary: '', comments: [] }

const VERDICT_EVENTS = {
  comment: 'COMMENT',
  approve: 'APPROVE',
  'request-changes': 'REQUEST_CHANGES',
} as const satisfies Record<PrReviewVerdict, DraftReview['event']>

export function isReviewDraftEmpty(draft: ReviewDraft): boolean {
  return draft.summary.trim() === '' && draft.comments.length === 0
}

export function currentReviewComments(draft: ReviewDraft, headSha: string): PendingReviewComment[] {
  return draft.comments.filter((comment) => comment.headSha === headSha)
}

export function outdatedReviewComments(draft: ReviewDraft, headSha: string): PendingReviewComment[] {
  return draft.comments.filter((comment) => comment.headSha !== headSha)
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

export function clearSubmittedReview(current: ReviewDraft, submitted: ReviewDraft): ReviewDraft {
  return {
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

export function canSaveReviewComment(input: {
  readonly body: string
  readonly isSaved: boolean
  readonly stale: boolean
  readonly canInlineComment: boolean
  readonly connected: boolean
}): boolean {
  if (input.body.trim().length === 0) return false
  return input.isSaved || (!input.stale && (input.canInlineComment || !input.connected))
}

export function reviewCommentLabel(comment: Pick<DraftReviewComment, 'side' | 'line' | 'startLine'>): string {
  const old = comment.side === 'LEFT' ? 'Old line' : 'Line'
  if (comment.startLine !== undefined && comment.startLine !== comment.line) return `${old}s ${comment.startLine}–${comment.line}`
  return `${old} ${comment.line}`
}

export function canSubmitReview(input: {
  readonly reviewing: boolean
  readonly verdict: PrReviewVerdict | undefined
  readonly body: string
  readonly currentCount: number
  readonly canComment: boolean
}): boolean {
  const hasBody = input.body.trim().length > 0
  if (!input.reviewing) return input.canComment && hasBody
  return input.verdict !== undefined && (input.verdict === 'approve' || hasBody || input.currentCount > 0)
}

export function reviewBlockedReason(input: {
  readonly connected: boolean
  readonly hasPullRequest: boolean
  readonly reviewing: boolean
  readonly verdictCount: number
  readonly canComment: boolean
}): string | null {
  if (!input.connected) return OFFLINE_REASON
  if (!input.hasPullRequest) return null
  if (input.reviewing && input.verdictCount === 0) return 'Your account cannot review this pull request.'
  if (!input.reviewing && !input.canComment) return 'Your account cannot comment on this pull request.'
  return null
}

export function reviewSubmitLabel(busy: boolean, reviewing: boolean, verdict: PrReviewVerdict | undefined): string {
  if (busy) return 'Submitting…'
  if (!reviewing) return 'Post comment'
  if (verdict === 'approve') return 'Approve'
  return verdict === 'request-changes' ? 'Request changes' : 'Submit review'
}
