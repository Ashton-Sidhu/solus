import type { NumberedPrChecksSummary } from './checks-rpc-types'
import type { PrChecksState } from './checks-types'
import type { PrReactions } from './pr-social'




export interface RepoRef {
  owner: string
  repo: string
  host: string
}

export interface PrRef {
  repo: RepoRef
  number: number
}

export interface GitHubPullRequestUrl {
  number: number
  baseRepo: RepoRef
  url: string
}

export function parseGitHubPullRequestUrl(value: string): GitHubPullRequestUrl | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com' || url.username || url.password || url.port) return null
  const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/i)
  if (!match) return null
  const number = Number(match[3])
  if (!Number.isSafeInteger(number) || number <= 0) return null
  url.search = ''
  url.hash = ''
  return {
    number,
    baseRepo: { host: url.hostname, owner: match[1], repo: match[2] },
    url: url.href.replace(/\/$/, ''),
  }
}

export interface PullRequestReference {
  number: number
  repo?: RepoRef
  cwd?: string
}

export function pullRequestReferenceHref(reference: PullRequestReference): string {
  const params = new URLSearchParams({ number: String(reference.number) })
  if (reference.repo) params.set('repo', `${reference.repo.host}/${reference.repo.owner}/${reference.repo.repo}`)
  if (reference.cwd) params.set('cwd', reference.cwd)
  return `pr://ref?${params}`
}

export function parsePullRequestReferenceHref(href: string): PullRequestReference | null {
  if (!/^pr:\/\//i.test(href)) return null
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const number = Number(url.searchParams.get('number'))
  if (!Number.isInteger(number) || number <= 0) return null
  const [host, owner, repo, ...rest] = (url.searchParams.get('repo') ?? '').split('/')
  const cwd = url.searchParams.get('cwd')?.trim()
  return {
    number,
    ...(host && owner && repo && rest.length === 0 && { repo: { host, owner, repo } }),
    ...(cwd && { cwd }),
  }
}

export function parsePullRequestHref(href: string): { number: number; baseRepo: RepoRef | null; cwd?: string } | null {
  const pr = parseGitHubPullRequestUrl(href)
  if (pr) return { number: pr.number, baseRepo: pr.baseRepo }
  const reference = parsePullRequestReferenceHref(href)
  if (!reference) return null
  return { number: reference.number, baseRepo: reference.repo ?? null, ...(reference.cwd && { cwd: reference.cwd }) }
}

export interface PrFilter {
  state?: 'open' | 'closed' | 'all'
  author?: string
  head?: string
  query?: string
}

export type PrFilterField = 'label' | 'author'

export interface PrFilterChoice {
  value: string
  color?: string
  avatarUrl?: string
}

export type PrInterest =
  | { kind: 'pull-request'; number: number }
  | { kind: 'branch'; head: string }
  | { kind: 'review'; number: number }
  | { kind: 'needs-review' }

export interface PrSyncChange {
  repo: string
  pullRequests: PullRequest[]
  missing: number[]
  checks: NumberedPrChecksSummary[]
  needsReview?: number[]
  listChanged?: true
}

export interface PrListPage {
  items: PullRequest[]
  page: number
  hasMore: boolean
  cursor?: string
}

export interface PrProjectCursor {
  projectRoot: string
  page: number
  cursor: string
}

export type PrUnavailableReason = 'not-a-repository' | 'no-remote' | 'unsupported-host'

export type PrProjectListing =
  | { projectRoot: string; page: PrListPage }
  | { projectRoot: string; unavailable: PrUnavailableReason }
  | { projectRoot: string; error: string }

export type PrListRevision = Pick<PullRequest, 'number' | 'headSha' | 'baseSha'>

export interface PrListStat extends PrListRevision {
  additions: number
  deletions: number
  changedFiles: number
}

export interface PullRequest {
  /** List rows omit the description and diff counts until requested. */
  listSummary?: boolean
  number: number
  url: string
  title: string
  headSha: string
  baseSha: string
  baseRepo: RepoRef
  headRepo: { owner: string; repo: string; isFork: boolean }
  author: string
  authorAvatarUrl: string
  state: 'open' | 'closed' | 'merged'
  createdAt: string
  updatedAt: string
  draft: boolean
  labels: PrLabel[]
  additions: number
  deletions: number
  body: string
  baseRef: string
  defaultBranch?: string | null
  headRef: string
  changedFiles: number | null
  mergeable: boolean | null
  mergeStateStatus: string | null
  requiredApprovingReviewCount?: number | null
  capabilities: PrReviewCapabilities
  viewer?: string
  viewerPermissions: PrViewerPermissions
  reactions?: PrReactions
  requestedReviewers?: PrRequestedReviewer[]
  assignees?: string[]
  reviewAttention?: 'requested' | 'assigned'
  needsMyReview?: boolean
  reviewStatus?: 'approved' | 'changes-requested' | 'review-required' | 'no-reviews' | 'reviewed'
  viewerApproval?: 'available' | 'approved' | null
  mergeQueue?: {
    required: boolean
    entry: { position: number | null; state: string | null } | null
  }
  autoMergeEnabled?: boolean
  autoMergeMethod?: PrMergeMethod
  stack?: PrStackMembership | null
  checksState?: PrChecksState
}

export interface PrStackMembership {
  number: number
  position: number
  size: number
  base: string
}

export interface PrStackLayer {
  number: number
  title: string
  headRef: string
  headSha?: string
  state: PullRequest['state']
  draft: boolean
}

export interface PrStack {
  number: number
  url: string
  base: string
  layers: PrStackLayer[]
}

export type PrReviewVerdict = 'comment' | 'approve' | 'request-changes'
export type PrLifecycleAction =
  | 'merge'
  | 'close'
  | 'reopen'
  | 'ready'
  | 'draft'
  | 'enable-auto-merge'
  | 'disable-auto-merge'
  | 'revert'
  | 'merge-stack'
  | 'enable-stack-auto-merge'
  | 'disable-stack-auto-merge'
  | 'approve-workflows'
export type PrStateAction = Extract<PrLifecycleAction, 'close' | 'reopen' | 'ready' | 'draft'>

export interface PrRevertResult {
  number: number
  url: string
}

export interface PrStackHead {
  number: number
  headSha: string
}

export interface PrStackMergeRequest extends PrRef {
  stackNumber: number
  method: PrMergeMethod
  expectedHeads: PrStackHead[]
}

export interface PrStackMergeResult {
  status: 'merged' | 'queued' | 'auto-merge-enabled'
  pullRequests: PullRequest[]
}

export interface PrPendingWorkflowRun {
  id: number
  name: string
  url: string | null
}

export interface PrPendingWorkflowRuns {
  headSha: string
  runs: PrPendingWorkflowRun[]
}

export interface PrWorkflowApprovalResult {
  approved: number
}

export type PrViewedFileState = 'viewed' | 'unviewed' | 'dismissed'

export interface PrViewedFile {
  path: string
  state: PrViewedFileState
}

export interface PrViewedFiles {
  files: PrViewedFile[]
  complete: boolean
}

export interface PrViewedFileChange {
  path: string
  viewed: boolean
}

export type PrLifecycleUpdate = Pick<PullRequest, 'state' | 'draft' | 'updatedAt'>
export type PrMergeMethod = 'merge' | 'squash' | 'rebase'

export interface PrReviewCapabilities {
  diff: boolean
  diffFileContents: boolean
  inlineComments: boolean
  threadReplies: boolean
  threadResolution: boolean
  reviewVerdicts: PrReviewVerdict[]
  actions: PrLifecycleAction[]
  mergeMethods: PrMergeMethod[]
  defaultMergeMethod?: PrMergeMethod
  reviewerRequests: boolean
  reviewerCandidates: boolean
  labelManagement: boolean
  viewedFiles: boolean
}

export interface PrViewerPermissions {
  actions: PrLifecycleAction[]
  reviewVerdicts: PrReviewVerdict[]
  comment: boolean
  resolveThreads: boolean
  requestReviewers: boolean
  manageLabels: boolean
  editPullRequest: boolean
}

export interface PrLabel {
  name: string
  color: string
}

export type PrReviewerKind = 'user' | 'team'

export type PrReviewerCandidate =
  | { kind: 'user'; login: string; avatarUrl?: string }
  | { kind: 'team'; slug: string; name: string; avatarUrl?: string }

export interface ProviderViewer {
  login: string
  avatarUrl?: string
}

export interface ProviderRepository extends RepoRef {
  isPrivate: boolean
  pushedAt: string | null
}

export interface PrRequestedReviewer {
  login: string
  avatarUrl?: string
}

export interface PrReviewTarget {
  host: string
  owner: string
  repo: string
  number: number
  title: string
  baseRef: string
  headRef: string
  baseSha: string
  headSha: string
  headRepo: { owner: string; repo: string; isFork: boolean }
}

export interface PrDiffRequest extends PrRef {
  guide?: boolean
  baseSha: string
  headSha: string
  cursor?: string
  commitSha?: string
  path?: string
}

export interface PrDiffSlice {
  patch: string
  truncated: boolean
  nextCursor: string | null
  omittedFileStats?: readonly { path: string; additions: number; deletions: number }[]
  withheldFilesReadable?: boolean
}

export type PrDiffChangeType = 'change' | 'rename-pure' | 'rename-changed' | 'new' | 'deleted'

export interface PrDiffFileContentsRequest extends PrRef {
  guide?: boolean
  baseSha: string
  headSha: string
  commitSha?: string
  oldPath: string
  newPath: string
  changeType: PrDiffChangeType
}

export interface PrDiffFileContents {
  oldContents: string
  newContents: string
}

export interface PullRequestUpdate {
  title?: string
  body?: string
}

export interface PullRequestOverview {
  pullRequest: PullRequest
  commits: PrCommit[]
  reviewers: PrReviewer[]
}

export interface ReviewComment {
  id: string
  author: string
  authorAvatarUrl?: string
  body: string
  createdAt: string
  editedAt?: string
  diffHunk?: string
  reviewId?: string
  reactions?: PrReactions
}

export interface PrCommit {
  sha: string
  message: string
  author: string
  committedAt: string
  changedFiles?: number
}

export interface ReviewThread {
  id: string
  filePath: string
  line: number | null
  side: 'LEFT' | 'RIGHT'
  isResolved: boolean
  isOutdated: boolean
  comments: ReviewComment[]
}

export interface PrReviewer {
  login: string
  avatarUrl?: string
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING' | null
}

export interface DraftReviewComment {
  path: string
  line: number
  startLine?: number
  side: 'LEFT' | 'RIGHT'
  body: string
}

export interface DraftReview {
  body: string
  event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'
  commitId: string
  baseSha?: string
  comments: DraftReviewComment[]
}

interface PrActivityItemBase {
  id: string
  author: string
  authorAvatarUrl?: string
  createdAt: string
  editedAt?: string
  url?: string
}

export interface PrCommentActivityItem extends PrActivityItemBase {
  kind: 'comment' | 'review'
  body: string
  reviewState?: Exclude<PrReviewer['state'], null>
  previousReviewState?: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED'
  reactions?: PrReactions
}

export interface PrLabelActivityItem extends PrActivityItemBase {
  kind: 'label'
  action: 'added' | 'removed'
  label: PrLabel
}

export type PrConversationItem = PrCommentActivityItem | PrLabelActivityItem

export const GITHUB_CONNECTION_REQUIRED_CODE = 'GITHUB_CONNECTION_REQUIRED'
