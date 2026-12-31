import { readAgentLinkedPullRequests, readAgentPullRequestSummary, readAgentPullRequestConversation, readAgentPullRequestList, readAgentPullRequestsForHead, readAgentReviewThreadComments } from './agent-pull-requests'
import type { AgentPullRequestConversationInput, AgentPullRequestFilePage, AgentPullRequestListInput } from '../types'
import type { CheckItem } from '@solus/contracts/checks-types'
import { readActionsCheckLog, rerunActionsChecks } from './check-runs'
import { githubCredentials } from './credentials'
import { isGithubNotFound, type GitHubClient } from './octokit'
import { runGithubRequest } from './request'
import { githubRateLimitOf } from './rate-limit'
import { resolveUploadTarget, uploadGithubAsset } from './asset-upload'
import { deleteGithubPullRequestArtifact, listGithubPullRequestArtifacts, publishGithubPullRequestArtifact, readGithubPullRequestArtifact } from './pull-request-artifacts'
import type { ChangedFileStat, MergeMethod } from '@solus/contracts/types'
import type { PrPageRequest, PriorityNumbers, Provider, PullRequestArtifact, PullRequestArtifactDetail, PullRequestArtifactDraft, PullRequestWatchFingerprint, ReviewProvider } from '../types'
import { decodeWatchFingerprints, fingerprintRows } from './watch-fingerprints'
import { readListStats } from './pull-request-stats'
import { pullRequestsByNumber } from './pull-requests-by-number'
import { readPullRequestsByHead } from './pull-requests-by-head'
import type { PullRequestHead } from '@solus/contracts/repository-key'
import { ConditionalChecks } from './conditional-checks'
import type {
  DraftReview,
  PrDiffFileContents,
  PrDiffFileContentsRequest,
  PrDiffRequest,
  PrDiffSlice,
  PrReviewer,
  PrReviewerCandidate,
  PrFilter, PrListPage, PrListRevision,
  PullRequest,
  PullRequestUpdate,
  RepoRef,
  ReviewComment,
  ReviewThread,
  PrConversationItem,
  PrFilterChoice,
  PrLabel,
  PrRevertResult,
  PrStack,
  PrStackMergeRequest,
  PrStateAction,
  PrPendingWorkflowRun,
  PrViewedFileChange,
  PrViewedFiles,
  ProviderRepository,
  ProviderViewer,
} from '@solus/contracts/providers'
import { createLogger } from '../../logger'
import {
  GithubStackMergeRefusal,
  mergeGithubPullRequestStack,
  readPullRequestStack,
  type GithubStackMerge,
} from './stacks'
import { approveGithubWorkflowRuns, listGithubPendingWorkflowRuns } from './workflow-approvals'
import {
  githubDefaultBranchOf,
  headRepoOf,
  NEEDS_REVIEW_FIELDS,
  needsReviewSearchTerms,
  requestedReviewers,
  toNeedsReviewPullRequest,
  type GqlNeedsReviewPage,
} from './pull-request-rows'
import { readGithubConversation } from './pull-request-conversation'
import { readGithubViewedFiles, writeGithubViewedFiles } from './viewed-files'
import { canonicalRepoRef } from './canonical-repo'
import { readGithubPullRequestCommits, readGithubPullRequestDetail } from './pull-request-detail'
import { GITHUB_REACTION_FIELDS, toPrReactions, type GqlReactionFields } from './pr-social'
import { readGithubPullRequestDiff, withheldGithubDiffPatch } from './pull-request-diff'
import { listedFiles, patchFiles, type GithubDiffFile } from './pull-request-files'
import { canReadOpenInbox, readOpenInbox, readPriorityNumbers, readPullRequestPages } from './pull-request-search'
import { checkRows, normalizeChecksResponse, uniquePrNumbers } from './checks'
import type { NumberedPrChecksSummary } from '@solus/contracts/checks-rpc-types'
import {
  AUTO_MERGE_REFUSAL_HINT,
  disableGithubAutoMerge,
  enableGithubAutoMerge,
  setGithubMergeQueue,
  githubAutoMergeMethod,
  githubPullRequestAccessFor,
  viewerProfile,
  hasRepositoryViewer,
  githubWriteRefusal,
  listGithubReviewerCandidates,
  mergeAgentPullRequest,
  revertGithubPullRequest,
  updateGithubPullRequestBranch,
  updateGithubPullRequestLifecycle,
  type PrAutoMergeUpdate,
  type PullRequestAccess,
} from './pull-request-actions'
import { z } from 'zod'

const log = createLogger('main', 'github-provider')

const GITHUB_FILE_STATUS = new Map<string, ChangedFileStat['status']>([
  ['ADDED', 'A'],
  ['DELETED', 'D'],
  ['RENAMED', 'R'],
])

const PULL_REQUEST_FILE_STATS_QUERY = `
  query PrFileStats($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        files(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { path additions deletions changeType }
        }
      }
    }
  }
`

interface PullRequestFileStatsResponse {
  repository: {
    pullRequest: {
      files: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null }
        nodes: Array<{ path: string; additions: number; deletions: number; changeType: string } | null> | null
      } | null
    } | null
  } | null
}

function diffPath(path: string): string {
  return /[\s"\\]/.test(path) ? JSON.stringify(path) : path
}

const COMMIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/i

type UnifiedGithubPatch = Omit<PrDiffSlice, 'nextCursor' | 'withheldFilesReadable'>

export function githubFilesToUnifiedPatch(files: GithubDiffFile[]): UnifiedGithubPatch {
  let truncated = false
  const omittedFileStats: NonNullable<PrDiffSlice['omittedFileStats']>[number][] = []
  const patches = files.map((file) => {
    const oldPath = file.previous_filename ?? file.filename
    const oldLabel = file.status === 'added' ? '/dev/null' : `a/${oldPath}`
    const newLabel = file.status === 'removed' ? '/dev/null' : `b/${file.filename}`
    const lines = [`diff --git ${diffPath(`a/${oldPath}`)} ${diffPath(`b/${file.filename}`)}`]
    if (file.status === 'added') lines.push('new file mode 100644')
    if (file.status === 'removed') lines.push('deleted file mode 100644')
    if (file.status === 'renamed') {
      lines.push(`similarity index ${file.patch || file.changes ? 0 : 100}%`)
      lines.push(`rename from ${oldPath}`, `rename to ${file.filename}`)
    }
    lines.push(`--- ${diffPath(oldLabel)}`, `+++ ${diffPath(newLabel)}`)
    if (file.patch) lines.push(file.patch)
    else {
      const { additions = 0, deletions = 0 } = file
      if (additions + deletions > 0) omittedFileStats.push({ path: file.filename, additions, deletions })
      if (file.status !== 'renamed' || file.changes || additions + deletions > 0) {
        truncated = true
        lines.push(`Binary files ${diffPath(oldLabel)} and ${diffPath(newLabel)} differ`)
      }
    }
    return lines.join('\n')
  })
  return { patch: patches.join('\n'), truncated, ...(omittedFileStats.length && { omittedFileStats }) }
}

export function githubComparedHeadSha(comparison: {
  commits: Array<{ sha: string }>
  merge_base_commit: { sha: string }
}): string {
  return comparison.commits[comparison.commits.length - 1]?.sha ?? comparison.merge_base_commit.sha
}



const THREAD_COMMENT_FIELDS = `id author { login avatarUrl } body createdAt lastEditedAt isMinimized diffHunk pullRequestReview { id } ${GITHUB_REACTION_FIELDS}`



const THREAD_COMMENTS_PER_PAGE = 10

const REVIEW_THREADS_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            isResolved
            isOutdated
            path
            line
            diffSide
            comments(first: ${THREAD_COMMENTS_PER_PAGE}) {
              pageInfo { hasNextPage endCursor }
              nodes { ${THREAD_COMMENT_FIELDS} }
            }
          }
        }
      }
    }
  }
`

const REVIEW_THREAD_COMMENTS_QUERY = `
  query($threadId: ID!, $cursor: String) {
    node(id: $threadId) {
      ... on PullRequestReviewThread {
        comments(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { ${THREAD_COMMENT_FIELDS} }
        }
      }
    }
  }
`

const REPLY_MUTATION = `
  mutation($threadId: ID!, $body: String!) {
    addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
      comment { id author { login avatarUrl } body createdAt ${GITHUB_REACTION_FIELDS} }
    }
  }
`

const RESOLVE_MUTATION = `
  mutation($threadId: ID!) {
    resolveReviewThread(input: { threadId: $threadId }) { thread { id } }
  }
`

const UNRESOLVE_MUTATION = `
  mutation($threadId: ID!) {
    unresolveReviewThread(input: { threadId: $threadId }) { thread { id } }
  }
`

const DELETE_ISSUE_COMMENT_MUTATION = `
  mutation($commentId: ID!) {
    deleteIssueComment(input: { id: $commentId }) { clientMutationId }
  }
`

const NEEDS_REVIEW_QUERY = `
  query(
    $requestedQuery: String!
    $assignedQuery: String!
    $requestedCursor: String
    $assignedCursor: String
    $includeRequested: Boolean!
    $includeAssigned: Boolean!
  ) {
    requested: search(
      query: $requestedQuery
      type: ISSUE
      first: 100
      after: $requestedCursor
    ) @include(if: $includeRequested) {
      pageInfo { hasNextPage endCursor }
      nodes { ...NeedsReviewFields }
    }
    assigned: search(
      query: $assignedQuery
      type: ISSUE
      first: 100
      after: $assignedCursor
    ) @include(if: $includeAssigned) {
      pageInfo { hasNextPage endCursor }
      nodes { ...NeedsReviewFields }
    }
  }
  ${NEEDS_REVIEW_FIELDS}
`

interface GqlComment extends GqlReactionFields {
  id: string
  author: { login: string; avatarUrl: string } | null
  body: string
  createdAt: string
  lastEditedAt?: string | null
  isMinimized?: boolean
  diffHunk?: string
  pullRequestReview?: { id: string } | null
}

interface GqlThread {
  id: string
  isResolved: boolean
  isOutdated: boolean
  path: string
  line: number | null
  diffSide: 'LEFT' | 'RIGHT'
  comments: GqlThreadComments
}

interface GqlThreadComments {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: GqlComment[]
}

interface ReviewThreadCommentsResponse {
  node: { comments: GqlThreadComments } | null
}

interface ReviewThreadsResponse {
  viewer: { login: string }
  repository: {
    pullRequest: {
      reviewThreads: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null }
        nodes: GqlThread[]
      }
    }
  }
}

interface NeedsReviewSearchResponse {
  requested?: GqlNeedsReviewPage
  assigned?: GqlNeedsReviewPage
}

const githubApiErrorSchema = z.object({
  status: z.number().optional(),
  response: z
    .object({
      data: z
        .object({
          message: z.string().optional(),
          errors: z
            .array(
              z.object({
                message: z.string().optional(),
                resource: z.string().optional(),
                field: z.string().optional(),
                code: z.string().optional(),
              }),
            )
            .optional(),
        })
        .optional(),
    })
    .optional(),
})

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed || null
}

export function githubApiErrorMessage<T>(err: T, fallback: string): string {
  const parsed = githubApiErrorSchema.safeParse(err)
  const status = parsed.success ? parsed.data.status : undefined
  const responseData = parsed.success ? parsed.data.response?.data : undefined
  const bodyMessage = nonEmpty(responseData?.message)
  const details = responseData?.errors
    ? responseData.errors
        .map((detail) => {
          const message = nonEmpty(detail.message)
          if (message) return message

          const field = nonEmpty(detail.field)
          const code = nonEmpty(detail.code)
          const resource = nonEmpty(detail.resource)
          return [resource, field, code].filter(Boolean).join(' ')
        })
        .filter(Boolean)
    : []

  const parts = [bodyMessage, ...details].filter(Boolean)
  if (parts.length > 0) return `${fallback}${status ? ` (${status})` : ''}: ${parts.join('; ')}`

  const message = err instanceof Error ? err.message : String(err)
  return message ? `${fallback}: ${message}` : fallback
}


interface RestPull {
  node_id?: string
  number: number
  html_url: string
  title: string
  user: { login: string; avatar_url?: string } | null
  state: string
  merged_at: string | null
  created_at: string
  updated_at: string
  draft?: boolean
  labels?: Array<{ name: string; color: string }> | null
  additions?: number
  deletions?: number
  requested_reviewers?: Array<{ login: string; avatar_url?: string } | null> | null
  assignees?: Array<{ login: string } | null> | null
  body?: string | null
  changed_files?: number
  mergeable?: boolean | null
  mergeable_state?: string | null
  auto_merge?: { merge_method?: string | null } | null
  base: { ref: string; sha: string; repo?: { full_name?: string; default_branch?: string } | null }
  head: { ref: string; sha: string; repo?: { full_name?: string; name?: string; owner?: { login?: string } } | null }
}

function logins(users: Array<{ login?: string } | null> | null | undefined): string[] {
  return (users ?? []).flatMap((user) => user?.login ? [user.login] : [])
}

function toPullRequest(
  pr: RestPull,
  repo: RepoRef,
  access: PullRequestAccess,
): PullRequest {
  return {
    number: pr.number,
    url: pr.html_url,
    title: pr.title,
    headSha: pr.head.sha,
    baseSha: pr.base.sha,
    baseRepo: repo,
    headRepo: headRepoOf(
      repo,
      { owner: pr.head.repo?.owner?.login, repo: pr.head.repo?.name, fullName: pr.head.repo?.full_name },
      pr.base.repo?.full_name,
    ),
    author: pr.user?.login ?? '',
    authorAvatarUrl: pr.user?.avatar_url ?? '',
    state: pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
    createdAt: pr.created_at,
    updatedAt: pr.updated_at,
    draft: pr.draft ?? false,
    labels: (pr.labels ?? []).map((l) => ({ name: l.name, color: l.color })),
    additions: pr.additions ?? 0,
    deletions: pr.deletions ?? 0,
    requestedReviewers: requestedReviewers(pr.requested_reviewers),
    assignees: logins(pr.assignees),
    body: pr.body ?? '',
    baseRef: pr.base.ref,
    defaultBranch: githubDefaultBranchOf(pr.base.repo),
    headRef: pr.head.ref,
    changedFiles: pr.changed_files ?? null,
    mergeable: pr.mergeable ?? null,
    mergeStateStatus: pr.mergeable_state ?? null,
    ...autoMergeOf(pr),
    ...access,
  }
}

function autoMergeOf(pr: RestPull): Pick<PullRequest, 'autoMergeEnabled' | 'autoMergeMethod'> {
  const autoMerge: Pick<PullRequest, 'autoMergeEnabled' | 'autoMergeMethod'> = {}
  if (pr.auto_merge === undefined) return autoMerge
  autoMerge.autoMergeEnabled = pr.auto_merge !== null
  const autoMergeMethod = githubAutoMergeMethod(pr.auto_merge?.merge_method)
  if (autoMergeMethod) autoMerge.autoMergeMethod = autoMergeMethod
  return autoMerge
}

function toComment(c: GqlComment, viewer: string | null): ReviewComment {
  const comment: ReviewComment = {
    id: c.id,
    author: c.author?.login ?? '',
    body: c.body,
    createdAt: c.createdAt,
    reactions: toPrReactions(c, viewer),
  }
  if (c.author?.avatarUrl) comment.authorAvatarUrl = c.author.avatarUrl
  if (c.lastEditedAt) comment.editedAt = c.lastEditedAt
  if (c.diffHunk) comment.diffHunk = c.diffHunk
  if (c.pullRequestReview?.id) comment.reviewId = c.pullRequestReview.id
  return comment
}

function toThread(t: GqlThread, viewer: string): ReviewThread | null {
  const comments = t.comments.nodes.filter((comment) => !comment.isMinimized)
  if (comments.length === 0) return null
  return {
    id: t.id,
    filePath: t.path,
    line: t.line,
    side: t.diffSide,
    isResolved: t.isResolved,
    isOutdated: t.isOutdated,
    comments: comments.map((comment) => toComment(comment, viewer)),
  }
}

const GITHUB_HOST = 'github.com'

async function viewerLogin(client: GitHubClient): Promise<string> {
  return (await viewerProfile(client)).login
}

async function accessFor(client: GitHubClient, repo: RepoRef, author: string): Promise<PullRequestAccess> {
  return githubPullRequestAccessFor(client, repo, undefined, author)
}

function diffPage(cursor: string | undefined): number {
  const page = cursor === undefined ? 1 : Number(cursor)
  if (!Number.isSafeInteger(page) || page < 1) throw new Error('Invalid pull request diff cursor.')
  return page
}

function diffBaseKey(repo: RepoRef, pr: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>): string {
  return `${repo.host}/${repo.owner}/${repo.repo}:${pr.number}:${pr.baseSha}:${pr.headSha}`
}

export class GitHubProvider implements ReviewProvider {
  private readonly diffBaseCache = new Map<string, Promise<string>>()

  constructor(private readonly checkout?: string) {}

  forCheckout(cwd: string): ReviewProvider {
    return new GitHubProvider(cwd)
  }

  protected async clients(host: string, credentialCwd?: string, repository?: string): Promise<GitHubClient[]> {
    return githubCredentials().clients(host, credentialCwd, repository)
  }

  accountKey(repo: RepoRef): string {
    return githubCredentials().accountKey(repo.host, `${repo.owner}/${repo.repo}`)
  }

  private async withClient<Result>(
    operation: string,
    target: RepoRef | string,
    run: (client: GitHubClient) => Promise<Result>,
    credentialCwd = this.checkout,
  ): Promise<Result> {
    const host = typeof target === 'string' ? target : target.host
    const repository = typeof target === 'string' ? undefined : `${target.owner}/${target.repo}`
    return runGithubRequest(operation, host, await this.clients(host, credentialCwd, repository), run)
  }

  async getViewer(repo?: RepoRef): Promise<string> {
    if (!repo) return this.withClient('get_github_viewer', GITHUB_HOST, viewerLogin)
    return this.withClient('get_github_viewer_for_repo', repo, async (client) => {
      return (await accessFor(client, repo, '')).viewer
    })
  }

  async getViewerProfile(): Promise<ProviderViewer> {
    return this.withClient('get_github_viewer', GITHUB_HOST, viewerProfile)
  }

  async listRepositories(): Promise<ProviderRepository[]> {
    return this.withClient('list_github_repositories', GITHUB_HOST, async (client) => {
      const repositories = await client.rest.paginate(client.rest.repos.listForAuthenticatedUser, {
        per_page: 100,
        sort: 'pushed',
        direction: 'desc',
      })
      return repositories.map((repository) => ({
        host: GITHUB_HOST,
        owner: repository.owner.login,
        repo: repository.name,
        isPrivate: repository.private,
        pushedAt: repository.pushed_at ?? null,
      }))
    })
  }

  async preparePullRequestList(requests: PrPageRequest[], filter: PrFilter | undefined) {
    const { repo } = requests[0]
    if (!canReadOpenInbox(requests, filter)) return { viewer: await this.getViewer(repo) }
    return this.withClient('open_pull_request_list', repo, async (client) => {
      if (!hasRepositoryViewer(client, repo)) return readOpenInbox(client, requests)
      return { viewer: (await accessFor(client, repo, '')).viewer }
    })
  }

  listPullRequestStats(repo: RepoRef, revisions: PrListRevision[]) {
    return this.withClient('list_pull_request_stats', repo, (client) => readListStats(client, repo, revisions))
  }

  async listPullRequestPages(
    requests: PrPageRequest[],
    filter: PrFilter | undefined,
    viewer: string,
  ): Promise<Array<PrListPage | null>> {
    if (requests.length === 0) return []
    return this.withClient('list_pull_request_pages', requests[0].repo, async (client) => {
      const login = viewer || await viewerLogin(client)
      return readPullRequestPages(client, requests, filter, (repo, author) =>
        githubPullRequestAccessFor(client, repo, login, author))
    })
  }

  async listPriorityNumbers(
    repos: RepoRef[],
    state: NonNullable<PrFilter['state']>,
    viewer: string,
  ): Promise<Array<PriorityNumbers | null>> {
    if (repos.length === 0) return []
    return this.withClient('list_priority_numbers', repos[0], async (client) =>
      readPriorityNumbers(client, repos, state, viewer || await viewerLogin(client)))
  }

  defaultPullRequestBase(repo: RepoRef): Promise<string> {
    return this.withClient('pull_request_default_base', repo, async (client) =>
      (await client.rest.repos.get({ owner: repo.owner, repo: repo.repo })).data.default_branch)
  }

  async createPullRequest(
    repo: RepoRef,
    input: { baseRef?: string; headRef: string; headRepo?: string; title: string; body: string; draft?: boolean; credentialCwd?: string },
  ): Promise<PullRequest> {
    return this.withClient('create_pull_request', repo, async (client) => {
      const repository = { owner: repo.owner, repo: repo.repo }
      const base = input.baseRef ?? (await client.rest.repos.get(repository)).data.default_branch
      const { data } = await client.rest.pulls.create({
        owner: repo.owner,
        repo: repo.repo,
        base,
        head: input.headRef,
        head_repo: input.headRepo,
        title: input.title,
        body: input.body,
        draft: input.draft,
      })
      return toPullRequest(data, repo, await accessFor(client, repo, data.user?.login ?? ''))
    }, input.credentialCwd)
  }

  async listPullRequestsNeedingReview(repo: RepoRef, viewer: string): Promise<PullRequest[]> {
    return this.withClient('list_pull_requests_needing_review', repo, async (client) => {
      const queries = needsReviewSearchTerms(await canonicalRepoRef(client, repo), viewer)
      const pullRequests = new Map<number, PullRequest>()
      let requestedCursor: string | null = null
      let assignedCursor: string | null = null
      let hasMoreRequested = true
      let hasMoreAssigned = true

      while (hasMoreRequested || hasMoreAssigned) {
        const response: NeedsReviewSearchResponse = await client.graphql<NeedsReviewSearchResponse>(NEEDS_REVIEW_QUERY, {
          ...queries,
          requestedCursor,
          assignedCursor,
          includeRequested: hasMoreRequested,
          includeAssigned: hasMoreAssigned,
        })
        const requested = response.requested
        const assigned = response.assigned
        for (const pr of [...(requested?.nodes ?? []), ...(assigned?.nodes ?? [])]) {
          if (!pr) continue
          const access = await accessFor(client, repo, pr.author?.login ?? '')
          pullRequests.set(pr.number, toNeedsReviewPullRequest(pr, repo, access))
        }
        hasMoreRequested = requested?.pageInfo.hasNextPage ?? false
        hasMoreAssigned = assigned?.pageInfo.hasNextPage ?? false
        requestedCursor = requested?.pageInfo.endCursor ?? requestedCursor
        assignedCursor = assigned?.pageInfo.endCursor ?? assignedCursor
      }

      return [...pullRequests.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    })
  }

  private rememberDiffBase(key: string, pending: Promise<string>): void {
    this.diffBaseCache.set(key, pending)
    if (this.diffBaseCache.size > 1024) {
      const oldest = this.diffBaseCache.keys().next()
      if (!oldest.done) this.diffBaseCache.delete(oldest.value)
    }
  }

  async getPullRequestDiffBase(repo: RepoRef, pullRequest: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>): Promise<string> {
    const key = diffBaseKey(repo, pullRequest)
    let pending = this.diffBaseCache.get(key)
    if (!pending) {
      pending = this.withClient('get_pull_request_diff_base', repo, async ({ rest }) => {
        const { data } = await rest.repos.compareCommitsWithBasehead({
          owner: repo.owner,
          repo: repo.repo,
          basehead: `${pullRequest.baseSha}...refs/pull/${pullRequest.number}/head`,
        })
        if (githubComparedHeadSha(data) !== pullRequest.headSha) {
          throw new Error('This pull request changed while its diff base was loading.')
        }
        return data.merge_base_commit.sha
      }).catch((error) => {
        if (this.diffBaseCache.get(key) === pending) this.diffBaseCache.delete(key)
        throw error
      })
      this.rememberDiffBase(key, pending)
    }
    return pending
  }

  async getPullRequestDiff(repo: RepoRef, detail: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>, request: PrDiffRequest): Promise<PrDiffSlice> {
    if (detail.headSha !== request.headSha) {
      throw new Error('This pull request changed. Refresh it before reviewing the new diff.')
    }
    const page = request.path !== undefined ? 1 : diffPage(request.cursor)
    return this.withClient('get_pull_request_diff', repo, async (client) => {
      const { rest } = client
      if (request.commitSha && !COMMIT_SHA_PATTERN.test(request.commitSha)) {
        throw new Error('Invalid pull request commit.')
      }
      if (request.path !== undefined) {
        const [baseSha, diff] = await Promise.all([
          request.commitSha ? request.baseSha : this.getPullRequestDiffBase(repo, detail),
          readGithubPullRequestDiff(client, repo, request.number, { commitSha: request.commitSha }),
        ])
        if (baseSha !== request.baseSha) {
          throw new Error('This pull request base changed. Refresh it before reviewing the new diff.')
        }
        const patch = diff.status === 'loaded' ? await withheldGithubDiffPatch(diff.patch, request.path) : null
        if (patch === null) throw new Error(`GitHub did not return a patch for ${request.path}.`)
        return { patch, truncated: false, nextCursor: null }
      }
      if (request.commitSha) {
        const response = await rest.repos.getCommit({
          owner: repo.owner,
          repo: repo.repo,
          ref: request.commitSha,
          page,
          per_page: 100,
        })
        const converted = githubFilesToUnifiedPatch(response.data.files ?? [])
        const hasNextPage = /<[^>]+>;\s*rel="next"/.test(response.headers.link ?? '')
        return {
          ...converted,
          ...(page === 1 && { withheldFilesReadable: true }),
          nextCursor: hasNextPage ? String(page + 1) : null,
        }
      }
      const read = await this.readDiffPage(client, repo, detail, request, page)
      if ('patch' in read) return { patch: read.patch, truncated: read.truncated, nextCursor: null }
      return {
        ...githubFilesToUnifiedPatch(read.files),
        ...(read.tooLarge && { withheldFilesReadable: true }),
        nextCursor: read.nextCursor,
      }
    })
  }

  private async readDiffPage(
    client: GitHubClient, repo: RepoRef, detail: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>, request: PrDiffRequest, page: number,
  ) {
    const [diffBaseSha, whole] = await Promise.all([
      this.getPullRequestDiffBase(repo, detail),
      page === 1 ? readGithubPullRequestDiff(client, repo, request.number) : null,
    ])
    if (diffBaseSha !== request.baseSha) {
      throw new Error('This pull request base changed. Refresh it before reviewing the new diff.')
    }
    if (whole?.status === 'loaded') return whole
    const response = await client.rest.pulls.listFiles({
      owner: repo.owner,
      repo: repo.repo,
      pull_number: request.number,
      page,
      per_page: 100,
    })
    const hasNextPage = /<[^>]+>;\s*rel="next"/.test(response.headers.link ?? '')
    return { files: response.data, tooLarge: whole?.status === 'too-large', nextCursor: hasNextPage ? String(page + 1) : null }
  }

  async agentPullRequestFiles(
    repo: RepoRef, detail: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>, request: PrDiffRequest,
  ): Promise<AgentPullRequestFilePage> {
    const page = diffPage(request.cursor)
    return this.withClient('agent_pull_request_files', repo, async (client) => {
      const read = await this.readDiffPage(client, repo, detail, request, page)
      return 'patch' in read
        ? { files: patchFiles(read.patch), partial: false, nextCursor: null }
        : { files: listedFiles(read.files), partial: true, nextCursor: read.nextCursor }
    })
  }

  async getPullRequestDiffFileContents(
    repo: RepoRef,
    detail: PullRequest,
    request: PrDiffFileContentsRequest,
  ): Promise<PrDiffFileContents> {
    if (detail.headSha !== request.headSha) {
      throw new Error('This pull request changed. Refresh it before loading file contents.')
    }
    return this.withClient('get_pull_request_diff_file_contents', repo, async ({ rest }) => {
      const readFile = async (source: RepoRef, path: string, ref: string): Promise<string> => {
        const { data } = await rest.repos.getContent({ owner: source.owner, repo: source.repo, path, ref })
        if (Array.isArray(data) || data.type !== 'file' || !('content' in data)) {
          throw new Error(`GitHub did not return file contents for ${path}.`)
        }
        if (data.encoding !== 'base64') throw new Error(`GitHub returned an unsupported encoding for ${path}.`)
        return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
      }
      const headRepo: RepoRef = { host: repo.host, owner: detail.headRepo.owner, repo: detail.headRepo.repo }
      if (request.commitSha) {
        if (!COMMIT_SHA_PATTERN.test(request.commitSha)) throw new Error('Invalid pull request commit.')
        const commitSha = request.commitSha
        const [oldContents, newContents] = await Promise.all([
          request.changeType === 'new'
            ? ''
            : rest.git.getCommit({ owner: repo.owner, repo: repo.repo, commit_sha: commitSha })
                .then(({ data: commit }) => {
                  const parentSha = commit.parents[0]?.sha
                  return parentSha ? readFile(headRepo, request.oldPath, parentSha) : ''
                }),
          request.changeType === 'deleted' ? '' : readFile(headRepo, request.newPath, commitSha),
        ])
        return { oldContents, newContents }
      }
      if (!COMMIT_SHA_PATTERN.test(request.baseSha)) throw new Error('Invalid pull request base.')
      const [, oldContents, newContents] = await Promise.all([
        this.getPullRequestDiffBase(repo, detail).then((diffBaseSha) => {
          if (diffBaseSha !== request.baseSha) {
            throw new Error('This pull request base changed. Refresh it before loading file contents.')
          }
        }),
        request.changeType === 'new' ? '' : readFile(repo, request.oldPath, request.baseSha),
        request.changeType === 'deleted' ? '' : readFile(headRepo, request.newPath, request.headSha),
      ])
      return { oldContents, newContents }
    })
  }

  agentPullRequestSummary(repo: RepoRef, number: number, input: { body: boolean; fresh?: boolean; checksOnly?: boolean }) {
    return this.withClient('agent_pull_request_summary', repo, (client) =>
      readAgentPullRequestSummary(client, repo, number, input))
  }

  agentPullRequestConversation(repo: RepoRef, number: number, input: AgentPullRequestConversationInput) {
    return this.withClient('agent_pull_request_activity', repo, (client) =>
      readAgentPullRequestConversation(client, repo, number, input))
  }

  agentPullRequestList(repo: RepoRef, input: AgentPullRequestListInput) {
    return this.withClient('agent_pull_request_list', repo, async (client) =>
      readAgentPullRequestList(client, repo, input, input.involvement === 'all' ? undefined : await viewerLogin(client)))
  }

  async agentLinkedPullRequests(repo: RepoRef, numbers: number[]) {
    return this.withClient('agent_linked_pull_requests', repo, client => readAgentLinkedPullRequests(client, repo, numbers))
  }

  async agentReviewThreadComments(repo: RepoRef, thread: Parameters<typeof readAgentReviewThreadComments>[1]) {
    return this.withClient('agent_review_thread_comments', repo, client => readAgentReviewThreadComments(client, thread))
  }

  async agentPullRequestsForHead(repo: RepoRef, head: PullRequestHead, fresh: boolean) {
    return this.withClient('agent_pull_requests_for_head', repo, client => readAgentPullRequestsForHead(client, repo, head, fresh))
  }

  async agentMergePullRequest(repo: RepoRef, pr: PullRequest, method: MergeMethod, auto: boolean): Promise<PullRequest['state']> {
    if (repo.host === 'github.com') {
      return this.withClient('agent_merge_pull_request', repo, client => mergeAgentPullRequest(client, repo, pr, method, auto))
    }
    if (auto) return (await this.enablePullRequestAutoMerge(repo, pr.number, method, pr.headSha)).state
    const result = await this.mergePullRequest(repo, pr.number, method, pr.headSha)
    if (!result.merged) throw new Error(result.message ?? 'GitHub could not merge the pull request.')
    return 'merged'
  }

  async getPullRequest(repo: RepoRef, number: number): Promise<PullRequest> {
    return this.withClient('get_pull_request', repo, async (client) =>
      (await readGithubPullRequestDetail(client, repo, number)).pullRequest)
  }

  async getPullRequestOverviewPage(repo: RepoRef, number: number) {
    return this.withClient('get_pull_request_overview', repo, async (client) => {
      const detail = await readGithubPullRequestDetail(client, repo, number)
      const { pullRequest, commits, reviewers, commitsCursor } = detail
      if (detail.diffBaseSha) this.rememberDiffBase(diffBaseKey(repo, pullRequest), Promise.resolve(detail.diffBaseSha))
      const completeCommits = commitsCursor
        ? () => this.withClient('list_pull_request_commits', repo, async (current) => {
          const first = current === client ? detail : await readGithubPullRequestDetail(current, repo, number)
          if (first.pullRequest.headSha !== pullRequest.headSha) {
            throw new Error('This pull request changed. Refresh it to load its commits.')
          }
          return first.commitsCursor
            ? [...first.commits, ...await readGithubPullRequestCommits(current, repo, number, first.commitsCursor, pullRequest.headSha)]
            : first.commits
        })
        : undefined
      return { pullRequest, commits, reviewers, completeCommits }
    })
  }

  async getPullRequestStack(repo: RepoRef, number: number, options?: { headsOnly?: boolean }): Promise<PrStack | null> {
    return this.withClient('get_pull_request_stack', repo, async (client) => {
      return readPullRequestStack(client, repo, number, options).catch(async (error) => {
        if (!isGithubNotFound(error)) throw error
        const repositoryVisible = await githubPullRequestAccessFor(client, repo, '', '').then(() => true, () => false)
        if (repositoryVisible) return null
        throw error
      })
    })
  }

  async getPullRequestsByHead(repo: RepoRef, heads: readonly PullRequestHead[]): Promise<Map<string, PullRequest[]>> {
    const answers = new Map<string, PullRequest[]>()
    const unique = [...new Map(heads.map((head) => [head.key, head])).values()]
    if (unique.length === 0) return answers
    await this.withClient('get_pull_requests_by_head', repo, async (client) => {
      const found = await readPullRequestsByHead(client, repo, unique)
      for (const head of unique) {
        const rows = await Promise.all((found.get(head.key) ?? []).map(async (row) =>
          toNeedsReviewPullRequest(row, repo, await accessFor(client, repo, row.author?.login ?? ''))))
        answers.set(head.key, rows.filter((pullRequest) => head.isHeadOf(pullRequest)))
      }
    })
    return answers
  }

  async getPullRequests(repo: RepoRef, numbers: number[]): Promise<Map<number, PullRequest | null>> {
    const answers = new Map<number, PullRequest | null>()
    const unique = [...new Set(numbers)].filter((number) => Number.isSafeInteger(number) && number > 0)
    if (unique.length === 0) return answers
    await this.withClient('get_pull_requests', repo, async (client) => {
      const rows = await pullRequestsByNumber.read(client, repo, unique)
      for (const number of unique) {
        const row = rows[`p${number}`]
        answers.set(number, row
          ? toNeedsReviewPullRequest(row, repo, await accessFor(client, repo, row.author?.login ?? ''))
          : null)
      }
    })
    return answers
  }

  async updatePullRequest(
    repo: RepoRef,
    number: number,
    patch: PullRequestUpdate,
  ): Promise<PullRequest> {
    interface PullRequestEditFields {
      title?: string
      body?: string
    }
    const fields: PullRequestEditFields = {}
    if (patch.title !== undefined) fields.title = patch.title
    if (patch.body !== undefined) fields.body = patch.body
    if (Object.keys(fields).length > 0) {
      await this.withClient('update_pull_request', repo, async ({ rest }) => {
        await rest.pulls.update({
          owner: repo.owner,
          repo: repo.repo,
          pull_number: number,
          ...fields,
        })
      })
    }
    return this.getPullRequest(repo, number)
  }

  async containsReviewThread(repo: RepoRef, number: number, threadId: string): Promise<boolean> {
    return this.withClient('contains_review_thread', repo, async ({ graphql }) => {
      const result = await graphql<{ repository: { pullRequest: { id: string } | null } | null; node: { pullRequest?: { id: string } } | null }>(`
        query AgentReviewThreadSubject($owner: String!, $repo: String!, $number: Int!, $thread: ID!) {
          repository(owner: $owner, name: $repo) { pullRequest(number: $number) { id } }
          node(id: $thread) { ... on PullRequestReviewThread { pullRequest { id } } }
        }`, { owner: repo.owner, repo: repo.repo, number, thread: threadId })
      const subject = result.repository?.pullRequest?.id
      return subject !== undefined && subject === result.node?.pullRequest?.id
    })
  }

  async listReviewThreads(repo: RepoRef, number: number): Promise<ReviewThread[]> {
    return this.withClient('list_pull_request_threads', repo, async ({ graphql }) => {
      const threads: ReviewThread[] = []
      let cursor: string | null = null
      for (;;) {
        const res: ReviewThreadsResponse = await graphql<ReviewThreadsResponse>(REVIEW_THREADS_QUERY, {
          owner: repo.owner,
          repo: repo.repo,
          number,
          cursor,
        })
        const page = res.repository.pullRequest.reviewThreads
        await Promise.all(page.nodes.map(async (node) => {
          let comments = node.comments
          while (comments.pageInfo.hasNextPage) {
            const more: ReviewThreadCommentsResponse = await graphql<ReviewThreadCommentsResponse>(
              REVIEW_THREAD_COMMENTS_QUERY,
              { threadId: node.id, cursor: comments.pageInfo.endCursor },
            )
            if (!more.node) break
            node.comments.nodes.push(...more.node.comments.nodes)
            comments = more.node.comments
          }
        }))
        for (const node of page.nodes) {
          const thread = toThread(node, res.viewer.login)
          if (thread) threads.push(thread)
        }
        if (!page.pageInfo.hasNextPage) break
        cursor = page.pageInfo.endCursor
      }
      return threads
    })
  }

  async listReviewerCandidates(repo: RepoRef, pullRequest: PullRequest): Promise<PrReviewerCandidate[]> {
    return this.withClient(
      'list_pull_request_reviewer_candidates',
      repo,
      (client) => listGithubReviewerCandidates(client, repo, pullRequest.number, pullRequest.author),
    )
  }

  async listLabelCandidates(repo: RepoRef): Promise<PrLabel[]> {
    return this.withClient('list_pull_request_label_candidates', repo, async ({ rest }) => {
      const labels = await rest.paginate(rest.issues.listLabelsForRepo, {
        owner: repo.owner,
        repo: repo.repo,
        per_page: 100,
      })
      return labels.map((label) => ({ name: label.name, color: label.color }))
    })
  }

  async listMentionableUsers(repo: RepoRef, query: string, limit: number): Promise<PrFilterChoice[]> {
    return this.withClient('list_mentionable_users', repo, async ({ graphql }) => {
      const res = await graphql<MentionableUsersResponse>(MENTIONABLE_USERS_QUERY, {
        owner: repo.owner,
        repo: repo.repo,
        query: query || undefined,
        first: limit,
      })
      return res.repository.mentionableUsers.nodes.map((user) => ({ value: user.login, avatarUrl: user.avatarUrl }))
    })
  }

  async setLabels(repo: RepoRef, number: number, names: string[]): Promise<PrLabel[]> {
    return this.withClient('set_pull_request_labels', repo, async ({ rest }) => {
      const { data } = await rest.issues.setLabels({
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
        labels: names,
      })
      return data.map((label) => ({ name: label.name, color: label.color ?? '' }))
    })
  }

  async changeLabels(repo: RepoRef, number: number, change: { add: string[]; remove: string[] }): Promise<void> {
    const target = { owner: repo.owner, repo: repo.repo, issue_number: number }
    if (change.add.length) {
      await this.withClient('add_pull_request_labels', repo, ({ rest }) =>
        rest.issues.addLabels({ ...target, labels: change.add }))
    }
    for (const name of change.remove) {
      await this.withClient('remove_pull_request_label', repo, async ({ rest: client }) => {
        try {
          await client.rest.issues.removeLabel({ ...target, name })
        } catch (error) {
          if (!isGithubNotFound(error)) throw error
          const labels = await client.paginate(client.rest.issues.listLabelsOnIssue, { ...target, per_page: 100 })
          if (labels.some(label => label.name.toLowerCase() === name.toLowerCase())) throw error
        }
      })
    }
  }

  async requestReviewers(repo: RepoRef, number: number, logins: string[]): Promise<PrReviewer[]> {
    await this.withClient('request_reviewers', repo, async ({ rest }) => {
      const reviewers = logins.filter((login) => !login.includes('/'))
      const teams = logins.filter((login) => login.includes('/')).map((login) => {
        const [organization, slug, extra] = login.split('/')
        if (extra !== undefined || !slug || organization.toLowerCase() !== repo.owner.toLowerCase()) {
          throw new Error('A team reviewer must belong to the repository organization.')
        }
        return slug
      })
      await rest.pulls.requestReviewers({
        owner: repo.owner, repo: repo.repo, pull_number: number, reviewers, team_reviewers: teams,
      })
    })
    return this.readReviewers(repo, number)
  }

  async removeRequestedReviewer(repo: RepoRef, number: number, reviewerId: string, kind: 'user' | 'team' = 'user'): Promise<PrReviewer[]> {
    await this.withClient('remove_requested_reviewer', repo, async ({ rest }) => {
      await rest.pulls.removeRequestedReviewers({
        owner: repo.owner,
        repo: repo.repo,
        pull_number: number,
        reviewers: kind === 'team' ? [] : [reviewerId],
        ...(kind === 'team' ? { team_reviewers: [reviewerId] } : {}),
      })
    })
    return this.readReviewers(repo, number)
  }

  private async readReviewers(repo: RepoRef, number: number): Promise<PrReviewer[]> {
    return this.withClient('list_pull_request_reviewers', repo, async (client) =>
      (await readGithubPullRequestDetail(client, repo, number)).reviewers)
  }

  async updatePullRequestLifecycle(
    repo: RepoRef,
    number: number,
    action: PrStateAction,
    expectedHeadSha: string,
  ): Promise<PullRequest> {
    return this.withClient('update_pull_request_lifecycle', repo, async (client) => {
      const { data: raw } = await client.rest.pulls.get({ owner: repo.owner, repo: repo.repo, pull_number: number })
      const access = await accessFor(client, repo, raw.user?.login ?? '')
      if (!access.viewerPermissions.actions.includes(action)) {
        throw new Error(`You do not have permission to ${action} this pull request.`)
      }
      if (!raw.node_id) throw new Error('GitHub did not return the pull request node ID.')
      const current = toPullRequest(raw, repo, access)
      const lifecycle = await updateGithubPullRequestLifecycle(
        client,
        repo,
        number,
        action,
        expectedHeadSha,
        { headSha: current.headSha, nodeId: raw.node_id, draft: current.draft },
      )
      return { ...current, ...lifecycle }
    })
  }

  async createReview(repo: RepoRef, number: number, review: DraftReview): Promise<void> {
    try {
      type CreateReviewRequest = Parameters<GitHubClient['rest']['pulls']['createReview']>[0]
      const request: CreateReviewRequest = {
        owner: repo.owner,
        repo: repo.repo,
        pull_number: number,
        commit_id: review.commitId,
        event: review.event,
      }
      if (review.body) request.body = review.body
      if (review.comments.length > 0) {
        request.comments = review.comments.map((comment) => {
          const item = {
            path: comment.path,
            body: comment.body,
            line: comment.line,
            side: comment.side,
          }
          if (comment.startLine !== undefined) {
            Object.assign(item, { start_line: comment.startLine, start_side: comment.side })
          }
          return item
        })
      }
      await this.withClient('create_review', repo, async ({ rest }) => {
        await rest.pulls.createReview(request)
      })
    } catch (err) {
      throw new Error(githubApiErrorMessage(err, 'Could not submit the review'))
    }
  }

  async mergePullRequest(repo: RepoRef, number: number, method: MergeMethod, expectedHeadSha?: string): Promise<{ merged: boolean; message?: string }> {
    try {
      const { data } = await this.withClient('merge_pull_request', repo, ({ rest }) => rest.pulls.merge({
        owner: repo.owner,
        repo: repo.repo,
        pull_number: number,
        merge_method: method,
        sha: expectedHeadSha,
      }))
      return { merged: data.merged, message: data.message }
    } catch (err) {
      return { merged: false, message: githubApiErrorMessage(err, 'GitHub could not merge the pull request') }
    }
  }

  async setMergeQueue(repo: RepoRef, number: number, action: 'enqueue' | 'dequeue', expectedHeadSha: string): Promise<PullRequest> {
    try {
      return await this.writeMergeSettings('set_merge_queue', repo, number, (client, nodeId) =>
        setGithubMergeQueue(client, nodeId, action, expectedHeadSha), expectedHeadSha)
    } catch (err) {
      throw githubWriteRefusal(err, 'GitHub could not change the merge queue', 'Refresh the pull request and check its merge requirements.')
    }
  }

  async enablePullRequestAutoMerge(
    repo: RepoRef,
    number: number,
    method: MergeMethod,
    expectedHeadSha: string,
  ): Promise<PullRequest> {
    try {
      return await this.writeMergeSettings('enable_pull_request_auto_merge', repo, number, (client, nodeId) =>
        enableGithubAutoMerge(client, nodeId, method, expectedHeadSha))
    } catch (err) {
      throw githubWriteRefusal(err, 'GitHub could not turn on auto-merge', AUTO_MERGE_REFUSAL_HINT)
    }
  }

  async disablePullRequestAutoMerge(repo: RepoRef, number: number, stackNumber?: number): Promise<PullRequest> {
    try {
      return await this.writeMergeSettings('disable_pull_request_auto_merge', repo, number, async (client, nodeId) => {
        if (stackNumber !== undefined) {
          if (repo.host !== 'github.com') throw new GithubStackMergeRefusal('This code host cannot auto-merge a stack.')
          const stack = await readPullRequestStack(client, repo, number)
          if (stack?.number !== stackNumber || !stack.layers.some((layer) => layer.number === number)) {
            throw new GithubStackMergeRefusal('The stack changed. Refresh it before cancelling auto-merge.')
          }
        }
        return disableGithubAutoMerge(client, nodeId, stackNumber !== undefined)
      })
    } catch (err) {
      throw githubWriteRefusal(
        err,
        'GitHub could not turn off auto-merge',
        'Check that you have write access, and that the merge has not already happened.',
      )
    }
  }

  async revertPullRequest(repo: RepoRef, number: number): Promise<PrRevertResult> {
    try {
      return await this.withClient('revert_pull_request', repo, async (client) => {
        const { data: raw } = await client.rest.pulls.get({ owner: repo.owner, repo: repo.repo, pull_number: number })
        if (!raw.node_id) throw new Error('GitHub did not return the pull request node ID.')
        return revertGithubPullRequest(client, raw.node_id)
      })
    } catch (err) {
      throw githubWriteRefusal(
        err,
        'GitHub could not open a revert pull request',
        'Check that you have write access and that this pull request was merged on the host.',
      )
    }
  }

  async updatePullRequestBranch(
    repo: RepoRef,
    number: number,
    method: 'merge' | 'rebase',
    expectedHeadSha: string,
  ): Promise<void> {
    try {
      await this.withClient('update_pull_request_branch', repo, async (client) => {
        const { data: raw } = await client.rest.pulls.get({ owner: repo.owner, repo: repo.repo, pull_number: number })
        if (!raw.node_id) throw new Error('GitHub did not return the pull request node ID.')
        await updateGithubPullRequestBranch(client, raw.node_id, method, expectedHeadSha)
      })
    } catch (err) {
      throw githubWriteRefusal(
        err,
        'GitHub could not update the branch',
        'Check that you can push to the head branch and that it does not conflict with the base.',
      )
    }
  }

  async mergePullRequestStack(repo: RepoRef, request: PrStackMergeRequest & { auto?: boolean }, options?: { byStackNumber?: boolean }): Promise<GithubStackMerge> {
    try {
      return await this.withClient('merge_pull_request_stack', repo, (client) =>
        mergeGithubPullRequestStack(client, repo, request, undefined, options))
    } catch (err) {
      if (err instanceof GithubStackMergeRefusal) throw err
      throw githubWriteRefusal(
        err,
        'GitHub could not merge the stack',
        'Check that you have write access, that this repository has stacks, and that every layer to merge can merge.',
      )
    }
  }

  async listPendingWorkflowRuns(repo: RepoRef, pullRequest: PullRequest): Promise<PrPendingWorkflowRun[]> {
    return this.withClient('list_pending_workflow_runs', repo, (client) =>
      listGithubPendingWorkflowRuns(client, repo, pullRequest))
  }

  async approvePendingWorkflowRuns(repo: RepoRef, pullRequest: PullRequest): Promise<number> {
    try {
      return await this.withClient('approve_pending_workflow_runs', repo, (client) =>
        approveGithubWorkflowRuns(client, repo, pullRequest))
    } catch (err) {
      throw githubWriteRefusal(
        err,
        'GitHub could not approve the workflow runs',
        'Check that you have write access to this repository.',
      )
    }
  }

  async listViewedFiles(repo: RepoRef, number: number): Promise<PrViewedFiles> {
    return this.withClient('list_viewed_files', repo, (client) => readGithubViewedFiles(client, repo, number))
  }

  async setFilesViewed(repo: RepoRef, number: number, changes: PrViewedFileChange[]): Promise<void> {
    try {
      await this.withClient('set_files_viewed', repo, (client) => writeGithubViewedFiles(client, repo, number, changes))
    } catch (err) {
      throw githubWriteRefusal(err, 'GitHub could not save which files you viewed', 'Refresh the pull request and try again.')
    }
  }

  private writeMergeSettings(
    operation: string,
    repo: RepoRef,
    number: number,
    write: (client: GitHubClient, nodeId: string) => Promise<PrAutoMergeUpdate>,
    expectedHeadSha?: string,
  ): Promise<PullRequest> {
    return this.withClient(operation, repo, async (client) => {
      const { data: raw } = await client.rest.pulls.get({ owner: repo.owner, repo: repo.repo, pull_number: number })
      if (!raw.node_id) throw new Error('GitHub did not return the pull request node ID.')
      if (expectedHeadSha && expectedHeadSha !== raw.head.sha) throw new Error('This pull request changed. Refresh before changing its merge queue.')
      const current = toPullRequest(raw, repo, await accessFor(client, repo, raw.user?.login ?? ''))
      return { ...current, ...(await write(client, raw.node_id)) }
    })
  }

  async listPullRequestFileStats(repo: RepoRef, number: number): Promise<ChangedFileStat[]> {
    return this.withClient('list_pull_request_file_stats', repo, async ({ graphql }) => {
      const stats: ChangedFileStat[] = []
      let cursor: string | null = null
      for (;;) {
        const response: PullRequestFileStatsResponse = await graphql<PullRequestFileStatsResponse>(
          PULL_REQUEST_FILE_STATS_QUERY,
          { owner: repo.owner, repo: repo.repo, number, cursor },
        )
        const files = response.repository?.pullRequest?.files
        if (!files) throw new Error(`Pull request #${number} was not found in ${repo.owner}/${repo.repo}.`)
        for (const file of files.nodes ?? []) {
          if (!file) continue
          stats.push({
            path: file.path,
            additions: file.additions,
            deletions: file.deletions,
            status: GITHUB_FILE_STATUS.get(file.changeType) ?? 'M',
          })
        }
        if (!files.pageInfo.hasNextPage) return stats
        cursor = files.pageInfo.endCursor
      }
    })
  }

  async replyToThread(repo: RepoRef, threadId: string, body: string): Promise<ReviewComment> {
    return this.withClient('reply_to_thread', repo, async ({ graphql }) => {
      const res = await graphql<{ addPullRequestReviewThreadReply: { comment: GqlComment } }>(
        REPLY_MUTATION,
        { threadId, body },
      )
      return toComment(res.addPullRequestReviewThreadReply.comment, null)
    })
  }

  async resolveThread(repo: RepoRef, threadId: string): Promise<void> {
    await this.withClient('resolve_thread', repo, ({ graphql }) => graphql(RESOLVE_MUTATION, { threadId }))
  }

  async unresolveThread(repo: RepoRef, threadId: string): Promise<void> {
    await this.withClient('unresolve_thread', repo, ({ graphql }) => graphql(UNRESOLVE_MUTATION, { threadId }))
  }

  async listComments(repo: RepoRef, number: number): Promise<PrConversationItem[]> {
    return this.withClient('list_pull_request_comments', repo, (client) => readGithubConversation(client, repo, number))
  }

  async addIssueComment(repo: RepoRef, number: number, body: string): Promise<{ id: string; url: string }> {
    return this.withClient('add_issue_comment', repo, async ({ rest }) => {
      const { data } = await rest.issues.createComment({
        owner: repo.owner,
        repo: repo.repo,
        issue_number: number,
        body,
      })
      return { id: data.node_id, url: data.html_url }
    })
  }

  async publishAsset(repo: RepoRef, assetId: string): Promise<string> {
    return this.withClient('publish_asset', repo, async (client) => {
      const target = await resolveUploadTarget(client, repo.owner, repo.repo)
      return uploadGithubAsset(client, target, assetId)
    })
  }

  async listPullRequestArtifacts(repo: RepoRef, number: number): Promise<PullRequestArtifact[]> {
    return this.withArtifacts(repo, number, 'list_pull_request_artifacts', 'Could not read the artifacts', (client) =>
      listGithubPullRequestArtifacts(client, repo, number))
  }

  async readPullRequestArtifact(repo: RepoRef, number: number, artifactNumber: number): Promise<PullRequestArtifactDetail> {
    return this.withArtifacts(repo, number, 'read_pull_request_artifact', `Could not read artifact ${artifactNumber}`, (client) =>
      readGithubPullRequestArtifact(client, repo, number, artifactNumber))
  }

  async publishPullRequestArtifact(repo: RepoRef, number: number, draft: PullRequestArtifactDraft): Promise<{ artifact: PullRequestArtifact; created: boolean }> {
    return this.withArtifacts(repo, number, 'publish_pull_request_artifact', `Could not publish the artifact "${draft.name}"`, (client) =>
      publishGithubPullRequestArtifact(client, repo, number, draft))
  }

  async deletePullRequestArtifact(repo: RepoRef, number: number, name: string): Promise<void> {
    return this.withArtifacts(repo, number, 'delete_pull_request_artifact', `Could not delete the artifact "${name}"`, (client) =>
      deleteGithubPullRequestArtifact(client, repo, number, name))
  }

  private async withArtifacts<Result>(
    repo: RepoRef,
    number: number,
    operation: string,
    failure: string,
    run: (client: GitHubClient) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await this.withClient(operation, repo, run)
    } catch (error) {
      if (githubRateLimitOf(error)) throw error
      const place = `of #${number} in ${repo.owner}/${repo.repo}`
      if (isGithubNotFound(error)) {
        throw new Error(`${failure} ${place}: GitHub found nothing there. The pull request or the artifact does not exist, this GitHub account cannot reach it, or pull request artifacts (a public preview on github.com) are not available for it.`)
      }
      throw new Error(githubApiErrorMessage(error, `${failure} ${place}`))
    }
  }

  async deleteIssueComment(repo: RepoRef, commentId: string): Promise<void> {
    await this.withClient('delete_issue_comment', repo, ({ graphql }) =>
      graphql(DELETE_ISSUE_COMMENT_MUTATION, { commentId }))
  }

  private readonly heldChecks = new ConditionalChecks()

  readCheckLog(repo: RepoRef, check: CheckItem, headSha: string, tailLines: number) {
    return this.withClient('read_check_log', repo, (client) => readActionsCheckLog(client, repo, check, headSha, tailLines))
  }

  rerunChecks(repo: RepoRef, checks: CheckItem[], headSha: string) {
    return this.withClient('rerun_checks', repo, (client) => rerunActionsChecks(client, repo, checks, headSha))
  }

  async listChecks(repo: RepoRef, numbers: number[]): Promise<NumberedPrChecksSummary[]> {
    const unique = uniquePrNumbers(numbers)
    if (unique.length === 0) return []
    return this.withClient('list_pull_request_checks', repo, (client) =>
      this.heldChecks.read(client, repo, unique, async (moved) =>
        normalizeChecksResponse(await checkRows.read(client, repo, moved), moved, (message) => log.warn('pr_checks_normalize_warning', { message }))))
  }

  async readWatchFingerprints(repo: RepoRef, numbers: number[]): Promise<Map<number, PullRequestWatchFingerprint>> {
    if (numbers.length === 0) return new Map()
    return this.withClient('read_pull_request_watch_fingerprints', repo, async (client) =>
      decodeWatchFingerprints(await fingerprintRows.read(client, repo, numbers), numbers))
  }
}

export function makeGitHubProvider(): Provider {
  return { id: 'github', get auth() { return githubCredentials() }, review: new GitHubProvider() }
}

interface MentionableUsersResponse {
  repository: { mentionableUsers: { nodes: Array<{ login: string; avatarUrl: string }> } }
}

const MENTIONABLE_USERS_QUERY = `
  query($owner: String!, $repo: String!, $query: String, $first: Int!) {
    repository(owner: $owner, name: $repo) {
      mentionableUsers(first: $first, query: $query) { nodes { login avatarUrl } }
    }
  }
`
