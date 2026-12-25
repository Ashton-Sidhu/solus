import type { PrCommit, PrMergeMethod, PrReviewer, PullRequest, PullRequestOverview, RepoRef } from '@solus/contracts/providers'
import { z } from 'zod'
import type { GitHubClient } from './octokit'
import {
  branchMergeMethods,
  GITHUB_REPOSITORY_FACTS_FIELDS,
  githubAutoMergeMethod,
  githubPullRequestAccess,
  githubRepositorySettings,
  rememberGithubRepositoryFacts,
  type GithubRepositoryFacts,
} from './pull-request-actions'
import { MERGE_QUEUE_FIELDS, mergeQueueOf, type GithubQueueFields } from './merge-queue'
import { githubDefaultBranchOf, headRepoOf, requestedReviewers, reviewStatusOf, shownReviewCount } from './pull-request-rows'
import { GITHUB_REACTION_FIELDS, toPrReactions, type GqlReactionFields } from './pr-social'




const COMMITS_PER_PAGE = 100

const COMMIT_FIELDS = `
  pageInfo { hasNextPage endCursor }
  nodes { commit { oid message committedDate changedFilesIfAvailable author { name date user { login } } } }
`

const PULL_REQUEST_DETAIL_QUERY = `
  query PullRequestDetail($owner: String!, $repo: String!, $number: Int!) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      ${GITHUB_REPOSITORY_FACTS_FIELDS}
      pullRequest(number: $number) {
        number
        url
        title
        body
        state
        isDraft
        ${GITHUB_REACTION_FIELDS}
        createdAt
        updatedAt
        author { login avatarUrl }
        headRefOid
        baseRefOid
        headRefName
        baseRefName
        additions
        deletions
        changedFiles
        mergeable
        mergeStateStatus
        reviewDecision
        ${MERGE_QUEUE_FIELDS}
        viewerLatestReview { state }
        autoMergeRequest { mergeMethod }
        baseRepository { nameWithOwner defaultBranchRef { name } }
        headRepository { nameWithOwner name owner { login } }
        labels(first: 100) { nodes { name color } }
        assignees(first: 100) { nodes { login } }
        reviewRequests(first: 100) { nodes { requestedReviewer { ... on User { login avatarUrl } } } }
        latestReviews(first: 100) { totalCount nodes { state isMinimized author { login avatarUrl } } }
        latestOpinionatedReviews(first: 100) { pageInfo { hasNextPage } nodes { commit { oid } state isMinimized author { login avatarUrl } } }
        commits(first: ${COMMITS_PER_PAGE}) {
          ${COMMIT_FIELDS}
          totalCount
          nodes { commit { parents(first: 2) { nodes { oid } } } }
        }
        baseRef {
          branchProtectionRule { requiresLinearHistory requiredApprovingReviewCount }
          rules(first: 100) {
            nodes {
              type
              parameters { ... on PullRequestParameters { requiredApprovingReviewCount allowedMergeMethods } }
            }
          }
        }
      }
    }
  }
`

const PULL_REQUEST_COMMITS_QUERY = `
  query PullRequestCommits($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        headRefOid
        commits(first: ${COMMITS_PER_PAGE}, after: $cursor) { ${COMMIT_FIELDS} }
      }
    }
  }
`

interface GqlCommitPage {
  totalCount?: number
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: Array<{
    commit: {
      oid: string
      parents?: { nodes: Array<{ oid: string } | null> }
      message: string
      committedDate: string
      changedFilesIfAvailable?: number | null
      author: { name: string | null; date: string | null; user: { login: string } | null } | null
    }
  } | null>
}

interface GqlReview {
  commit?: { oid: string } | null
  state: string
  isMinimized: boolean
  author: { login: string; avatarUrl?: string } | null
}

interface GqlDetailPullRequest extends GqlReactionFields, GithubQueueFields {
  viewerLatestReview: { state: string } | null
  number: number
  url: string
  title: string
  body: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  createdAt: string
  updatedAt: string
  author: { login: string; avatarUrl: string } | null
  headRefOid: string
  baseRefOid: string
  headRefName: string
  baseRefName: string
  additions: number
  deletions: number
  changedFiles: number
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  mergeStateStatus: string | null
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null
  autoMergeRequest: { mergeMethod: string | null } | null
  baseRepository: { nameWithOwner: string; defaultBranchRef?: { name: string } | null } | null
  headRepository: { nameWithOwner: string; name: string; owner: { login: string } } | null
  labels: { nodes: Array<{ name: string; color: string } | null> }
  assignees: { nodes: Array<{ login: string } | null> }
  reviewRequests: { nodes: Array<{ requestedReviewer: { login?: string; avatarUrl?: string } | null } | null> }
  latestReviews: { totalCount: number; nodes: Array<GqlReview | null> }
  latestOpinionatedReviews: { pageInfo: { hasNextPage: boolean }; nodes: Array<GqlReview | null> }
  commits: GqlCommitPage
  baseRef?: {
    branchProtectionRule: { requiresLinearHistory: boolean; requiredApprovingReviewCount: number | null } | null
    rules: {
      nodes: Array<{
        type: string
        parameters: { requiredApprovingReviewCount?: number; allowedMergeMethods?: string[] } | null
      } | null>
    } | null
  } | null
}

interface PullRequestDetailResponse {
  viewer: { login: string }
  repository: (GithubRepositoryFacts & { pullRequest: GqlDetailPullRequest | null }) | null
}

interface PullRequestCommitsResponse {
  repository: { pullRequest: { headRefOid: string; commits: GqlCommitPage } | null } | null
}

const missingPullRequestSchema = z.object({
  data: z.object({ repository: z.object({ pullRequest: z.null() }) }),
  errors: z.array(z.object({
    type: z.literal('NOT_FOUND'),
    path: z.tuple([z.literal('repository'), z.literal('pullRequest')]),
  })).nonempty(),
})

export interface GithubPullRequestDetail extends PullRequestOverview {
  commitsCursor: string | null
  diffBaseSha?: string
}

// GitHub lists the commits reachable from the head but absent from the base.
// For a complete linear chain the oldest commit's parent is the merge base.
function linearDiffBase(pr: GqlDetailPullRequest): string | undefined {
  const { nodes, pageInfo, totalCount } = pr.commits
  if (pr.state !== 'OPEN' || pageInfo.hasNextPage || !nodes.length || totalCount !== nodes.length) return
  let current = pr.headRefOid
  for (let i = nodes.length - 1; i >= 0; i--) {
    const commit = nodes[i]?.commit
    const parents = commit?.parents?.nodes
    if (commit?.oid !== current || parents?.length !== 1 || !parents[0]) return
    current = parents[0].oid
  }
  return current
}

export async function readGithubPullRequestDetail(
  client: GitHubClient,
  repo: RepoRef,
  number: number,
): Promise<GithubPullRequestDetail> {
  const response = await client.graphql<PullRequestDetailResponse>(PULL_REQUEST_DETAIL_QUERY, {
    owner: repo.owner,
    repo: repo.repo,
    number,
  }).catch((error) => rethrowDetailFailure(error, repo, number))
  const repository = response.repository
  const pr = repository?.pullRequest
  if (!repository || !pr) throw new Error(`Pull request #${number} was not found in ${repo.owner}/${repo.repo}.`)
  rememberGithubRepositoryFacts(client, repo, repository)

  return {
    diffBaseSha: linearDiffBase(pr),
    pullRequest: toDetailPullRequest(pr, repo, response.viewer.login, repository),
    commits: commitsOf(pr.commits),
    reviewers: reviewersOf(pr),
    commitsCursor: pr.commits.pageInfo.hasNextPage ? pr.commits.pageInfo.endCursor : null,
  }
}

function rethrowDetailFailure<Failure>(error: Failure, repo: RepoRef, number: number): never {
  if (missingPullRequestSchema.safeParse(error).success) {
    throw new Error(`Pull request #${number} was not found in ${repo.owner}/${repo.repo}.`)
  }
  throw error
}

function toDetailPullRequest(
  pr: GqlDetailPullRequest,
  repo: RepoRef,
  viewer: string,
  repository: GithubRepositoryFacts,
): PullRequest {
  const branch = branchPolicyOf(pr.baseRef)
  const access = githubPullRequestAccess({
    viewer,
    author: pr.author?.login ?? '',
    ...githubRepositorySettings(repository),
    branchMergeMethods: branch.mergeMethods,
  }, repo.host)
  const pullRequest: PullRequest = {
    number: pr.number,
    url: pr.url,
    title: pr.title,
    headSha: pr.headRefOid,
    baseSha: pr.baseRefOid,
    baseRepo: repo,
    headRepo: headRepoOf(
      repo,
      { owner: pr.headRepository?.owner.login, repo: pr.headRepository?.name, fullName: pr.headRepository?.nameWithOwner },
      pr.baseRepository?.nameWithOwner,
    ),
    author: pr.author?.login ?? '',
    authorAvatarUrl: pr.author?.avatarUrl ?? '',
    state: pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : 'open',
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    draft: pr.isDraft,
    labels: pr.labels.nodes.flatMap((label) => label ? [{ name: label.name, color: label.color }] : []),
    additions: pr.additions,
    deletions: pr.deletions,
    requestedReviewers: requestedReviewers(pr.reviewRequests.nodes.map((node) => node?.requestedReviewer ?? null)),
    assignees: pr.assignees.nodes.flatMap((user) => user?.login ? [user.login] : []),
    body: pr.body,
    baseRef: pr.baseRefName,
    defaultBranch: githubDefaultBranchOf(pr.baseRepository),
    headRef: pr.headRefName,
    changedFiles: pr.changedFiles,
    mergeable: pr.mergeable === 'UNKNOWN' ? null : pr.mergeable === 'MERGEABLE',
    mergeStateStatus: pr.mergeStateStatus?.toLowerCase() ?? null,
    requiredApprovingReviewCount: branch.requiredApprovingReviewCount,
    reviewStatus: reviewStatusOf(pr.reviewDecision, shownReviewCount(pr.latestReviews)),
    viewerApproval: viewerApprovalOf(pr, viewer),
    mergeQueue: mergeQueueOf(pr),
    autoMergeEnabled: pr.autoMergeRequest !== null,
    reactions: toPrReactions(pr, viewer),
    ...access,
  }
  const autoMergeMethod = githubAutoMergeMethod(pr.autoMergeRequest?.mergeMethod)
  if (autoMergeMethod) pullRequest.autoMergeMethod = autoMergeMethod
  return pullRequest
}

export async function readGithubPullRequestCommits(
  client: GitHubClient,
  repo: RepoRef,
  number: number,
  cursor: string,
  expectedHead: string,
): Promise<PrCommit[]> {
  const commits: PrCommit[] = []
  let after: string | null = cursor
  const seen = new Set<string>()
  while (after) {
    if (seen.has(after)) throw new Error('GitHub repeated the pull request commit cursor.')
    seen.add(after)
    const response: PullRequestCommitsResponse = await client.graphql<PullRequestCommitsResponse>(
      PULL_REQUEST_COMMITS_QUERY,
      { owner: repo.owner, repo: repo.repo, number, cursor: after },
    )
    const pullRequest = response.repository?.pullRequest
    if (pullRequest?.headRefOid !== expectedHead) {
      throw new Error('This pull request changed. Refresh it to load its commits.')
    }
    const page = pullRequest.commits
    commits.push(...commitsOf(page))
    if (page.pageInfo.hasNextPage && !page.pageInfo.endCursor) {
      throw new Error('GitHub did not return the next pull request commit cursor.')
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
  }
  return commits
}

function commitsOf(page: GqlCommitPage): PrCommit[] {
  return page.nodes.flatMap((node) => node
    ? [{
        sha: node.commit.oid,
        message: node.commit.message.split('\n', 1)[0],
        author: node.commit.author?.user?.login ?? node.commit.author?.name ?? '',
        committedAt: node.commit.author?.date ?? node.commit.committedDate,
        ...(node.commit.changedFilesIfAvailable != null && { changedFiles: node.commit.changedFilesIfAvailable }),
      }]
    : [])
}

const REVIEWER_STATES = new Map<string, NonNullable<PrReviewer['state']>>([
  ['APPROVED', 'APPROVED'],
  ['CHANGES_REQUESTED', 'CHANGES_REQUESTED'],
  ['COMMENTED', 'COMMENTED'],
  ['DISMISSED', 'DISMISSED'],
])

function viewerApprovalOf(pr: GqlDetailPullRequest, viewer: string): PullRequest['viewerApproval'] {
  const opinions = pr.latestOpinionatedReviews
  if (pr.viewerLatestReview?.state === 'PENDING' || opinions.pageInfo?.hasNextPage !== false ||
    pr.latestReviews.totalCount > pr.latestReviews.nodes.length) return null
  if (pr.viewerLatestReview?.state === 'DISMISSED') return 'available'
  const review = opinions.nodes.find((row) => row?.author?.login.toLowerCase() === viewer.toLowerCase())
  return review?.state === 'APPROVED' && !review.isMinimized && review.commit?.oid === pr.headRefOid
    ? 'approved' : 'available'
}

function reviewersOf(pr: GqlDetailPullRequest): PrReviewer[] {
  const reviewers = new Map<string, PrReviewer>()
  const opinionated = new Map<string, GqlReview>()
  for (const review of pr.latestOpinionatedReviews.nodes) {
    if (review?.author?.login && !review.isMinimized) opinionated.set(review.author.login, review)
  }
  for (const latest of pr.latestReviews.nodes) {
    const login = latest?.author?.login
    if (!login) continue
    const review = opinionated.get(login) ?? (latest?.isMinimized ? null : latest)
    if (!review) continue
    if (review.state === 'PENDING') continue
    reviewers.set(login, reviewerOf(login, review.author?.avatarUrl, REVIEWER_STATES.get(review.state) ?? 'COMMENTED'))
  }
  for (const requested of requestedReviewers(pr.reviewRequests.nodes.map((node) => node?.requestedReviewer ?? null))) {
    if (!reviewers.has(requested.login)) reviewers.set(requested.login, reviewerOf(requested.login, requested.avatarUrl, null))
  }
  return [...reviewers.values()]
}

function reviewerOf(login: string, avatarUrl: string | undefined, state: PrReviewer['state']): PrReviewer {
  return avatarUrl ? { login, avatarUrl, state } : { login, state }
}

export interface GithubBranchRule {
  type: string
  parameters?: { required_approving_review_count?: number; allowed_merge_methods?: string[] }
}

interface BranchPolicy {
  mergeMethods: PrMergeMethod[] | null
  requiredApprovingReviewCount: number | null
}

function branchPolicyOf(baseRef: GqlDetailPullRequest['baseRef']): BranchPolicy {
  if (!baseRef) return { mergeMethods: null, requiredApprovingReviewCount: null }
  const rules = (baseRef.rules?.nodes ?? []).flatMap((rule): GithubBranchRule[] => rule
    ? [{
        type: rule.type.toLowerCase(),
        parameters: {
          required_approving_review_count: rule.parameters?.requiredApprovingReviewCount,
          allowed_merge_methods: rule.parameters?.allowedMergeMethods,
        },
      }]
    : [])
  const protection = baseRef.branchProtectionRule
  return {
    mergeMethods: branchMergeMethods(rules, protection?.requiresLinearHistory ?? false),
    requiredApprovingReviewCount: requiredApprovalCount(rules, protection?.requiredApprovingReviewCount ?? null),
  }
}

export function requiredApprovalCount(
  rules: GithubBranchRule[],
  branchProtectionCount: number | null = null,
): number {
  return rules.reduce(
    (required, rule) =>
      rule.type === 'pull_request'
        ? Math.max(required, rule.parameters?.required_approving_review_count ?? 0)
        : required,
    branchProtectionCount ?? 0,
  )
}
