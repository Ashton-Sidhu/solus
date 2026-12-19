import type { PrChecksState } from '@solus/contracts/checks-types'
import type { PrRequestedReviewer, PullRequest, RepoRef } from '@solus/contracts/providers'
import { githubAutoMergeMethod, type PullRequestAccess } from './pull-request-actions'
import { STACK_MEMBERSHIP_FIELDS, stackMembershipOf, type GqlStackMembership } from './stacks'
import { MERGE_QUEUE_FIELDS, mergeQueueOf, type GithubQueueFields } from './merge-queue'

const IDENTITY_FIELDS = 'number updatedAt headRefOid baseRefOid'
const SUMMARY_FIELDS = `
    url
    title
    author { login avatarUrl }
    state
    createdAt
    isDraft
    labels(first: 100) { nodes { name color } }
    reviewRequests(first: 100) {
      nodes { requestedReviewer { ... on User { login avatarUrl } } }
    }
    assignees(first: 100) { nodes { login } }
    body
    baseRefName
    headRefName
    baseRepository { nameWithOwner defaultBranchRef { name } }
    headRepository { nameWithOwner name owner { login } }
`
const REVIEW_FIELDS = `
    mergeable
    mergeStateStatus
    reviewDecision
    latestReviews(first: 20) { totalCount nodes { isMinimized } }
`
const HEAD_FIELDS = `
    additions
    deletions
    changedFiles
    ${MERGE_QUEUE_FIELDS}
    autoMergeRequest { mergeMethod }
    commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
    ${STACK_MEMBERSHIP_FIELDS}
`

export const NEEDS_REVIEW_FIELDS = `
  fragment NeedsReviewFields on PullRequest {
    ${IDENTITY_FIELDS} ${SUMMARY_FIELDS} ${REVIEW_FIELDS} ${HEAD_FIELDS}
  }
`

export const PARALLEL_ROW_FIELDS = [SUMMARY_FIELDS, REVIEW_FIELDS, HEAD_FIELDS].map((fields) =>
  `fragment NeedsReviewFields on PullRequest { ${IDENTITY_FIELDS} ${fields} }`)

export interface GqlNeedsReviewPullRequest extends GqlStackMembership, GithubQueueFields {
  number: number
  url: string
  title: string
  headRefOid: string
  author: { login: string; avatarUrl: string } | null
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  createdAt: string
  updatedAt: string
  isDraft: boolean
  labels: { nodes: Array<{ name: string; color: string }> }
  additions: number
  deletions: number
  reviewRequests: {
    nodes: Array<{ requestedReviewer: { login?: string; avatarUrl?: string } | null }>
  }
  assignees: { nodes: Array<{ login: string }> }
  body: string
  baseRefName: string
  baseRefOid: string
  headRefName: string
  changedFiles: number
  mergeStateStatus: string | null
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null
  latestReviews: GqlLatestReviews
  baseRepository: { nameWithOwner: string; defaultBranchRef?: { name: string } | null } | null
  headRepository: { nameWithOwner: string; name: string; owner: { login: string } } | null
  autoMergeRequest?: { mergeMethod: string | null } | null
  commits?: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } } | null> }
}

export interface GqlNeedsReviewPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: Array<GqlNeedsReviewPullRequest | null>
}

interface NeedsReviewSearchTerms {
  requestedQuery: string
  assignedQuery: string
}

export function needsReviewSearchTerms(repo: RepoRef, viewer: string): NeedsReviewSearchTerms {
  const scope = `repo:${repo.owner}/${repo.repo} is:pr is:open`
  return {
    requestedQuery: `${scope} review-requested:${viewer}`,
    assignedQuery: `${scope} assignee:${viewer}`,
  }
}

export function toNeedsReviewPullRequest(
  pr: GqlNeedsReviewPullRequest,
  repo: RepoRef,
  access: PullRequestAccess,
): PullRequest {
  return {
    number: pr.number,
    url: pr.url,
    title: pr.title,
    headSha: pr.headRefOid,
    baseSha: pr.baseRefOid,
    baseRepo: repo,
    headRepo: headRepoOf(
      repo,
      {
        owner: pr.headRepository?.owner.login,
        repo: pr.headRepository?.name,
        fullName: pr.headRepository?.nameWithOwner,
      },
      pr.baseRepository?.nameWithOwner,
    ),
    author: pr.author?.login ?? '',
    authorAvatarUrl: pr.author?.avatarUrl ?? '',
    state: pr.state === 'OPEN' ? 'open' : pr.state === 'MERGED' ? 'merged' : 'closed',
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    draft: pr.isDraft,
    labels: pr.labels.nodes,
    additions: pr.additions,
    deletions: pr.deletions,
    requestedReviewers: requestedReviewers(
      pr.reviewRequests.nodes.map((node) => node.requestedReviewer),
    ),
    assignees: pr.assignees.nodes.map(({ login }) => login),
    body: pr.body,
    baseRef: pr.baseRefName,
    defaultBranch: githubDefaultBranchOf(pr.baseRepository),
    headRef: pr.headRefName,
    changedFiles: pr.changedFiles,
    mergeable: pr.mergeable === 'UNKNOWN' ? null : pr.mergeable === 'MERGEABLE',
    mergeStateStatus: pr.mergeStateStatus?.toLowerCase() ?? null,
    reviewStatus: reviewStatusOf(pr.reviewDecision, shownReviewCount(pr.latestReviews)),
    stack: stackMembershipOf(pr),
    mergeQueue: mergeQueueOf(pr),
    ...autoMergeOfRow(pr),
    ...checksOfRow(pr),
    ...access,
  }
}

function checksOfRow(pr: GqlNeedsReviewPullRequest): Pick<PullRequest, 'checksState'> {
  if (!pr.commits) return {}
  return { checksState: checksStateOf(pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null) }
}

export function checksStateOf(rollupState: string | null): PrChecksState {
  if (rollupState === null) return 'none'
  if (rollupState === 'SUCCESS') return 'passing'
  if (rollupState === 'FAILURE' || rollupState === 'ERROR') return 'failing'
  return 'pending'
}

function autoMergeOfRow(pr: GqlNeedsReviewPullRequest): Pick<PullRequest, 'autoMergeEnabled' | 'autoMergeMethod'> {
  if (pr.autoMergeRequest === undefined) return {}
  const autoMergeMethod = githubAutoMergeMethod(pr.autoMergeRequest?.mergeMethod)
  return autoMergeMethod
    ? { autoMergeEnabled: pr.autoMergeRequest !== null, autoMergeMethod }
    : { autoMergeEnabled: pr.autoMergeRequest !== null }
}

export type PullRequestReviewStatus = NonNullable<PullRequest['reviewStatus']>

export interface GqlLatestReviews {
  totalCount: number
  nodes: Array<{ isMinimized: boolean } | null>
}

export function shownReviewCount(reviews: GqlLatestReviews): number {
  return reviews.totalCount - reviews.nodes.filter((review) => review?.isMinimized).length
}

export function reviewStatusOf(
  decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null,
  reviewCount: number,
): PullRequestReviewStatus {
  if (decision === 'APPROVED') return 'approved'
  if (decision === 'CHANGES_REQUESTED') return 'changes-requested'
  if (decision === 'REVIEW_REQUIRED') return 'review-required'
  return reviewCount === 0 ? 'no-reviews' : 'reviewed'
}

export function headRepoOf(
  base: RepoRef,
  head: { owner?: string; repo?: string; fullName?: string },
  baseFullName: string | undefined,
): PullRequest['headRepo'] {
  return {
    owner: head.owner ?? base.owner,
    repo: head.repo ?? base.repo,
    isFork: !!head.fullName && !!baseFullName && head.fullName !== baseFullName,
  }
}

export function requestedReviewers(
  users: Array<{ login?: string; avatarUrl?: string; avatar_url?: string } | null> | null | undefined,
): PrRequestedReviewer[] {
  return (users ?? []).flatMap((user) => {
    if (!user?.login) return []
    const avatarUrl = user.avatarUrl ?? user.avatar_url
    return [avatarUrl ? { login: user.login, avatarUrl } : { login: user.login }]
  })
}


export function githubDefaultBranchOf(repository: {
  defaultBranchRef?: { name: string } | null
  default_branch?: string
} | null | undefined): string | null {
  return repository?.defaultBranchRef?.name ?? repository?.default_branch ?? null
}
