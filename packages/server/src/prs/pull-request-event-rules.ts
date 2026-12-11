import type { PrChecksSummary } from '@solus/contracts/checks-types'
import type { NotificationFactsOf, NotificationKind } from '@solus/contracts/notifications'
import type { PrConversationItem, PullRequest, ReviewThread } from '@solus/contracts/providers'
import { hostCanMerge, viewerMayMerge } from '@solus/contracts/pull-request-merge'
import type { PullRequestFacts } from '../data/notifications/pull-request-facts'
import { isFailed, isPassing, plainText, remarksAfter } from './pr-watch-rules'

const NEW_PULL_REQUEST_MS = 60 * 60_000

export type PullRequestKind = Extract<NotificationKind, `pr.${string}`>

export type PullRequestStep =
  | { do: 'resolve'; kinds: readonly PullRequestKind[] | 'all' }
  | { do: 'notify'; facts: NotificationFactsOf<PullRequestKind>; occurrence: string; text?: string }

export interface ReadContext {
  viewer: string
  agentWatches: boolean
  needsReviewRead: boolean
  isOwnWrite: boolean
  savedAt: number
  now: number
}

export interface ReadOutcome {
  next: PullRequestFacts | null
  steps: PullRequestStep[]
}

type Involvement = Pick<PullRequestFacts, 'reviewers' | 'assigned' | 'isAuthor'>

export function readPullRequest(held: PullRequestFacts | undefined, row: PullRequest, context: ReadContext): ReadOutcome {
  if (held && row.updatedAt < held.updatedAt) return { next: held, steps: [] }
  const login = context.viewer.toLowerCase()
  const involvement = involvementOf(login, held, row)
  const { reviewers, assigned, isAuthor } = involvement
  const isInvolved = isAuthor || assigned || reviewers.includes(login)
  if (row.state !== 'open') return { next: null, steps: held ? endSteps(row.state, isInvolved && !context.isOwnWrite) : [] }
  if (!held && !isInvolved) return { next: null, steps: [] }

  const before = held ?? firstFacts(row, involvement, context)
  const steps: PullRequestStep[] = []
  const occurrence = `after:${context.savedAt}`
  follow(steps, before.reviewers.includes(login), reviewers.includes(login), { do: 'notify', facts: { kind: 'pr.review_requested' }, occurrence })
  follow(steps, before.assigned, assigned, { do: 'notify', facts: { kind: 'pr.assigned' }, occurrence })
  const next: PullRequestFacts = { ...before, ...involvement, updatedAt: row.updatedAt, headSha: row.headSha }
  if (isAuthor) followOwnPullRequest(steps, before, next, row, context)
  return { next, steps }
}

function involvementOf(login: string, held: PullRequestFacts | undefined, row: PullRequest): Involvement {
  return {
    reviewers: row.requestedReviewers?.map((reviewer) => reviewer.login.toLowerCase()) ?? held?.reviewers ?? [],
    assigned: row.assignees?.some((assignee) => assignee.toLowerCase() === login) ?? held?.assigned ?? false,
    isAuthor: row.author.toLowerCase() === login,
  }
}

function endSteps(state: 'merged' | 'closed', tells: boolean): PullRequestStep[] {
  const resolved: PullRequestStep = { do: 'resolve', kinds: 'all' }
  return tells ? [resolved, { do: 'notify', facts: { kind: `pr.${state}` }, occurrence: state }] : [resolved]
}

function firstFacts(
  row: PullRequest,
  { reviewers, assigned, isAuthor }: Involvement,
  { needsReviewRead, now }: ReadContext,
): PullRequestFacts {
  const unknown = now - Date.parse(row.createdAt) < NEW_PULL_REQUEST_MS ? false : null
  return {
    number: row.number, updatedAt: row.updatedAt, headSha: row.headSha, isAuthor, isListed: false,
    reviewers: needsReviewRead ? [] : reviewers, assigned: needsReviewRead ? false : assigned,
    checksFailed: unknown, conflicting: unknown, ready: unknown, changesRequested: false,
    remarksThrough: unknown === null ? new Date(now).toISOString() : row.createdAt, remarkIdsAtWatermark: [],
  }
}

function followOwnPullRequest(steps: PullRequestStep[], before: PullRequestFacts, next: PullRequestFacts, row: PullRequest, context: ReadContext): void {
  const { agentWatches, savedAt } = context
  if (before.headSha !== row.headSha) {
    const ended: PullRequestKind[] = []
    if (before.checksFailed) ended.push('pr.checks_failed')
    if (before.ready) ended.push('pr.ready_to_merge')
    if (ended.length) steps.push({ do: 'resolve', kinds: ended })
    next.checksFailed = false
    next.ready = false
    next.conflicting ??= false
  }
  const failing = row.checksState === undefined ? null
    : row.checksState === 'failing' ? true
      : row.checksState === 'passing' ? false : next.checksFailed ?? false
  next.checksFailed = follow(steps, next.checksFailed, failing, checksFailedStep(row.headSha, agentWatches))
  next.conflicting = follow(steps, next.conflicting, row.mergeable === null ? null : !row.mergeable, {
    do: 'notify', facts: { kind: 'pr.conflicted', agentWatches }, occurrence: `${row.headSha}:after:${savedAt}`,
  })
  next.ready = follow(steps, next.ready, isReadyToMerge(row), {
    do: 'notify', facts: { kind: 'pr.ready_to_merge', agentWatches }, occurrence: `${row.headSha}:after:${savedAt}`,
  })
  const hasNewRequest = next.reviewers.some((reviewer) => !before.reviewers.includes(reviewer))
  if (next.changesRequested && (row.reviewStatus === 'approved' || hasNewRequest)) {
    steps.push({ do: 'resolve', kinds: ['pr.review_received'] })
    next.changesRequested = false
  }
}

function checksFailedStep(headSha: string, agentWatches: boolean, text?: string): PullRequestStep & { do: 'notify' } {
  return { do: 'notify', facts: { kind: 'pr.checks_failed', agentWatches }, occurrence: headSha, text }
}

function follow<Held extends boolean | null>(steps: PullRequestStep[], held: Held, seen: boolean | null, news: PullRequestStep & { do: 'notify' }): Held | boolean {
  if (seen === null) return held
  if (seen && held === false) steps.push(news)
  if (!seen && held) steps.push({ do: 'resolve', kinds: [news.facts.kind] })
  return seen
}

function isReadyToMerge(row: PullRequest): boolean | null {
  if (row.draft || row.mergeable === false || row.autoMergeEnabled) return false
  if (row.reviewStatus === 'changes-requested' || row.reviewStatus === 'review-required') return false
  if (row.mergeStateStatus === null || row.mergeStateStatus === 'unknown') return null
  return hostCanMerge(row) && viewerMayMerge(row)
}

export function leaveNeedsReview(held: PullRequestFacts, viewer: string): ReadOutcome {
  const login = viewer.toLowerCase()
  const kinds: PullRequestKind[] = []
  if (held.reviewers.includes(login)) kinds.push('pr.review_requested')
  if (held.assigned) kinds.push('pr.assigned')
  return {
    next: { ...held, isListed: false, assigned: false, reviewers: held.reviewers.filter((reviewer) => reviewer !== login) },
    steps: kinds.length ? [{ do: 'resolve', kinds }] : [],
  }
}

export function readChecks(held: PullRequestFacts, summary: PrChecksSummary, { agentWatches }: ReadContext): ReadOutcome {
  if (!held.isAuthor || summary.headSha !== held.headSha) return { next: held, steps: [] }
  const checks = [...summary.required, ...summary.optional]
  const failed = checks.filter(isFailed)
  const hasPassed = checks.length > 0 && checks.every(isPassing)
  const steps: PullRequestStep[] = []
  const checksFailed = follow(
    steps, held.checksFailed, failed.length ? true : hasPassed ? false : held.checksFailed ?? false,
    checksFailedStep(held.headSha, agentWatches, failed.map(({ name }) => name).join(', ')),
  )
  return { next: { ...held, checksFailed }, steps }
}

interface AuthorRemark {
  id: string
  author: string
  at: string
  body: string
  decision: 'approved' | 'changes_requested' | 'commented' | null
}

const REVIEW_DECISIONS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', COMMENTED: 'commented' } as const

export function readRemarks(held: PullRequestFacts, conversation: readonly PrConversationItem[], threads: readonly ReviewThread[], context: ReadContext): ReadOutcome {
  if (!held.isAuthor) return { next: held, steps: [] }
  const { fresh, watermark } = remarksAfter(held, authorRemarks(conversation, threads), context.viewer)
  const steps: PullRequestStep[] = []
  let changesRequested = held.changesRequested
  const settleChanges = () => {
    if (changesRequested) steps.push({ do: 'resolve', kinds: ['pr.review_received'] })
    changesRequested = false
  }
  for (const { id, author, body, decision } of fresh) {
    if (decision === 'approved') settleChanges()
    const name = author || 'Someone'
    steps.push({
      do: 'notify', occurrence: id, text: plainText(body),
      facts: decision ? { kind: 'pr.review_received', decision, author: name, agentWatches: context.agentWatches } : { kind: 'pr.commented', author: name },
    })
    if (decision !== 'changes_requested') continue
    changesRequested = true
    if (held.reviewers.includes(author.toLowerCase())) settleChanges()
  }
  if (!conversation.some((item) => item.kind === 'review' && item.reviewState === 'CHANGES_REQUESTED')) settleChanges()
  return { next: { ...held, ...watermark, changesRequested }, steps }
}

function authorRemarks(conversation: readonly PrConversationItem[], threads: readonly ReviewThread[]): AuthorRemark[] {
  const inThreads = threads.flatMap((thread) => thread.comments)
  return conversation.flatMap((item): AuthorRemark[] => {
    if (item.kind === 'label') return []
    const { id, author, body, createdAt: at } = item
    if (item.kind === 'comment') return [{ id, author, at, body, decision: null }]
    const state = item.reviewState
    if (state !== 'APPROVED' && state !== 'CHANGES_REQUESTED' && state !== 'COMMENTED') return []
    const comments = inThreads.filter((comment) => comment.reviewId === id)
    const isOneComment = state === 'COMMENTED' && !body.trim() && comments.length === 1
    return [{ id, author, at, body: body.trim() ? body : comments[0]?.body ?? '', decision: isOneComment ? null : REVIEW_DECISIONS[state] }]
  })
}
