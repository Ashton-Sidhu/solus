
import { z } from 'zod'
import type { User } from './user'
import type { WorkType } from './types'

export const workReviewDecisionSchema = z.enum(['approved', 'changes_requested', 'commented'])
export type WorkReviewDecision = z.infer<typeof workReviewDecisionSchema>

export type WorkReviewState = 'draft' | 'in_review' | 'changes_requested' | 'approved'

export interface WorkReviewer {
  reviewerId: string
  displayName: string
  colorIndex: number
  requestedBy: User | null
  requestedAt: string | null
  requestMessage: string | null
  requestedRevisionId: number | null
  decision: WorkReviewDecision | null
  decisionSummary: string | null
  decidedAt: string | null
  decidedRevisionId: number | null
  isStale: boolean
  isAwaiting: boolean
}

export interface WorkReview {
  workId: string
  state: WorkReviewState
  reviewers: WorkReviewer[]
}

export const workReviewRequestSchema = z.object({
  reviewers: z.array(z.object({ userId: z.string().min(1), displayName: z.string().min(1).max(200) })).min(1).max(50),
  message: z.string().max(2000).optional(),
  expectedContentVersion: z.number().int().min(0),
  requestId: z.string().min(1).max(128).optional(),
})
export type WorkReviewRequest = z.infer<typeof workReviewRequestSchema>

export const workReviewTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('revision'), revisionId: z.number().int().min(1) }),
  z.object({ kind: z.literal('current'), contentVersion: z.number().int().min(0) }),
])
export type WorkReviewTarget = z.infer<typeof workReviewTargetSchema>

export const workReviewDecideSchema = z.object({
  target: workReviewTargetSchema,
  decision: workReviewDecisionSchema,
  summary: z.string().max(4000).optional(),
})
export type WorkReviewDecide = z.infer<typeof workReviewDecideSchema>

export interface WorkReviewInboxItem {
  workId: string
  title: string
  type: WorkType
  requestedBy: User | null
  requestedAt: string
  requestMessage: string | null
  requestedRevisionId: number | null
  lastDecidedRevisionId: number | null
}

export type WorkReviewerSummary = Pick<WorkReviewer, 'reviewerId' | 'displayName' | 'colorIndex' | 'requestedAt' | 'decision' | 'decidedAt' | 'isStale' | 'isAwaiting'>

export interface WorkReviewStateEntry {
  workId: string
  state: WorkReviewState
  reviewers: WorkReviewerSummary[]
}

export interface WorkReviewsChanged {
  workId: string
  change: 'requested' | 'decided' | 'removed'
  reviewerIds: string[]
  by: User | null
}

export function deriveWorkReviewState(reviewers: readonly Pick<WorkReviewer, 'decision' | 'isStale'>[]): WorkReviewState {
  if (reviewers.length === 0) return 'draft'
  const current = reviewers.filter((reviewer) => !reviewer.isStale)
  if (current.some((reviewer) => reviewer.decision === 'changes_requested')) return 'changes_requested'
  if (current.some((reviewer) => reviewer.decision === 'approved')) return 'approved'
  return 'in_review'
}
