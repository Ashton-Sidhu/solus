import type { CheckItem } from '@solus/contracts/checks-types'
import type { AuthStatus, ChangedFileStat, DeviceCodePrompt, MergeMethod, ProviderId } from '@solus/contracts/types'
import type {
  DraftReview,
  PrDiffFileContents,
  PrDiffFileContentsRequest,
  PrDiffRequest,
  PrDiffSlice,
  PrConversationItem,
  PrCommit,
  PrFilter,
  PrFilterChoice,
  PrLabel,
  PrListPage,
  PrListRevision,
  PrListStat,
  PrReviewer,
  PrPendingWorkflowRun,
  PrReviewerCandidate,
  PrRevertResult,
  PrStack,
  PrStackMergeRequest,
  PrStateAction,
  PrViewedFileChange,
  PrViewedFiles,
  ProviderRepository,
  ProviderViewer,
  PullRequest,
  PullRequestUpdate,
  RepoRef,
  ReviewComment,
  ReviewThread,
  PullRequestOverview,
} from '@solus/contracts/providers'
import type { NumberedPrChecksSummary } from '@solus/contracts/checks-rpc-types'
import type { PullRequestHead } from '@solus/contracts/repository-key'
import type { PrArtifactFormat } from '@solus/contracts/pr-artifacts'

export interface PullRequestOverviewPage extends PullRequestOverview {
  completeCommits?: () => Promise<PrCommit[]>
}

export interface CheckLogResult {
  name: string
  url: string | null
  log: string | null
  truncated: boolean
  detail: string | null
}

export interface CheckRerunResult {
  name: string
  rerun: boolean
  detail: string | null
}


export interface ProviderAuth {
  connect(onUserCode: (c: DeviceCodePrompt) => void): Promise<AuthStatus>
  cancelConnect(): void
  getAccessToken(): Promise<string>
  status(): Promise<AuthStatus>
  hasCredential(host: string, cwd?: string): Promise<boolean>
  disconnect(): Promise<void>
}


export interface PullRequestWatchFingerprint {
  status: string
  remarks: string
  pullRequest: Pick<PullRequest, 'state' | 'mergeable' | 'headSha'>
}

export interface PrPageRequest {
  repo: RepoRef
  page: number
  cursor: string | null
}

export interface PriorityNumbers {
  authored: { numbers: number[]; hasMore: boolean }
  needsReview: number[] | null
}

export interface AgentPullRequestSummary {
  number: number
  url: string
  title: string
  state: PullRequest['state']
  isDraft: boolean
  author: string | null
  headBranch: string
  baseBranch: string
  headSha: string
  baseSha: string
  mergeability: 'mergeable' | 'conflicting' | 'unknown'
  behindBy: number | null
  autoMergeEnabled: boolean | null
  checkRuns: Array<{ check: CheckItem; name: string; required: boolean }>
  checksIncomplete: boolean
  unresolvedThreads: number
  unresolvedThreadsTruncated: boolean
  changedFiles: number
  body?: string
}

export type AgentPullRequestFile = {
  path: string
  change: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'
  from?: string
  oldMode?: string
  mode?: string
} & ({ additions: number; deletions: number } | { lines: 'binary' | 'unknown' })

export interface AgentPullRequestFilePage {
  files: AgentPullRequestFile[]
  // The code host gave its file list in place of the Git diff, so modes and some counts are missing.
  partial: boolean
  nextCursor: string | null
}

export interface AgentPullRequestListInput {
  state: 'open' | 'closed' | 'merged' | 'all'
  involvement: 'all' | 'reviewing' | 'authored'
  query?: string
  limit: number
  cursor?: string
}

export interface AgentPullRequestListRow {
  number: number
  url: string
  title: string
  author: string | null
  headBranch: string
  baseBranch: string
  state: PullRequest['state']
  isDraft: boolean
  reviewDecision: 'approved' | 'changes-requested' | 'review-required' | null
  checksState: 'passing' | 'failing' | 'pending' | null
  updatedAt: string
}

export interface AgentPullRequestConversationInput {
  threads?: string | null
  comments?: string | null
  reviews?: string | null
}

export type AgentLinkedPullRequest = Pick<PullRequest, 'headRef' | 'baseRef' | 'stack'> & { isFork: boolean }

export interface AgentReviewThread extends Pick<ReviewThread, 'id' | 'filePath' | 'line' | 'isResolved' | 'isOutdated'> {
  comments: Array<Pick<ReviewComment, 'author' | 'body' | 'createdAt'>>
  pullRequestId: string
  nextCommentsCursor?: string
}

export interface AgentPullRequestConversationPage {
  reviewThreads?: AgentReviewThread[]
  comments?: Array<{
    id: string
    kind: 'issue-comment' | 'review' | 'review-comment'
    author: string
    body: string
    createdAt: string
    path: string | null
    reviewState: string | null
  }>
  next: AgentPullRequestConversationInput
}

export const NO_PULL_REQUEST_ARTIFACTS = 'This code host has no pull request artifacts.'

export interface PullRequestArtifact {
  number: number
  name: string
  format: PrArtifactFormat
  body: string
  author: string | null
  commitOid: string | null
  updatedAt: string | null
}

export interface PullRequestArtifactVersion {
  version: number
  body: string
  author: string | null
  commitOid: string | null
  createdAt: string | null
}

export interface PullRequestArtifactDetail {
  artifact: PullRequestArtifact
  versions: PullRequestArtifactVersion[]
  hasMoreVersions: boolean
}

export interface PullRequestArtifactDraft {
  name: string
  format: PrArtifactFormat
  body: string
  commitOid: string
}

export type HeadPullRequest = Pick<PullRequest, 'number' | 'url' | 'state' | 'baseRef'>

export interface ReviewProvider {
  agentPullRequestSummary?(repo: RepoRef, number: number, input: { body: boolean; fresh?: boolean; checksOnly?: boolean }): Promise<AgentPullRequestSummary>
  agentPullRequestFiles?(repo: RepoRef, pullRequest: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>, request: PrDiffRequest): Promise<AgentPullRequestFilePage>
  agentPullRequestConversation?(repo: RepoRef, number: number, input: AgentPullRequestConversationInput): Promise<AgentPullRequestConversationPage>
  agentReviewThreadComments?(repo: RepoRef, thread: AgentReviewThread): Promise<Pick<AgentReviewThread, 'comments' | 'nextCommentsCursor'>>
  agentPullRequestList?(repo: RepoRef, input: AgentPullRequestListInput): Promise<{ pullRequests: AgentPullRequestListRow[]; nextCursor: string | null }>
  agentPullRequestsForHead?(repo: RepoRef, head: PullRequestHead, fresh: boolean): Promise<HeadPullRequest[]>
  agentMergePullRequest(repo: RepoRef, pullRequest: PullRequest, method: MergeMethod, auto: boolean): Promise<PullRequest['state']>
  agentLinkedPullRequests?(repo: RepoRef, numbers: number[]): Promise<Map<number, AgentLinkedPullRequest | null>>
  forCheckout?(cwd: string): ReviewProvider
  preparePullRequestList(
    requests: PrPageRequest[],
    filter: PrFilter | undefined,
  ): Promise<{ viewer: string; pages?: Array<PrListPage | null> }>
  listPullRequestStats(repo: RepoRef, revisions: PrListRevision[]): Promise<PrListStat[]>
  listPullRequestPages(
    requests: PrPageRequest[],
    filter: PrFilter | undefined,
    viewer: string,
  ): Promise<Array<PrListPage | null>>
  listPriorityNumbers(
    repos: RepoRef[],
    state: NonNullable<PrFilter['state']>,
    viewer: string,
  ): Promise<Array<PriorityNumbers | null>>
  defaultPullRequestBase?(repo: RepoRef): Promise<string>
  createPullRequest(
    repo: RepoRef,
    input: { baseRef?: string; headRef: string; headRepo?: string; title: string; body: string; draft?: boolean; credentialCwd?: string },
  ): Promise<PullRequest>
  listPullRequestsNeedingReview(repo: RepoRef, viewer: string): Promise<PullRequest[]>
  getPullRequest(repo: RepoRef, number: number): Promise<PullRequest>
  getPullRequestOverviewPage(
    repo: RepoRef, number: number
  ): Promise<PullRequestOverviewPage>
  updatePullRequest(repo: RepoRef, number: number, patch: PullRequestUpdate): Promise<PullRequest>
  getPullRequestDiffBase(repo: RepoRef, pullRequest: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>): Promise<string>
  getPullRequestDiff(repo: RepoRef, pullRequest: Pick<PullRequest, 'number' | 'baseSha' | 'headSha'>, request: PrDiffRequest): Promise<PrDiffSlice>
  getPullRequestDiffFileContents(repo: RepoRef, pullRequest: PullRequest, request: PrDiffFileContentsRequest): Promise<PrDiffFileContents>
  listReviewThreads(repo: RepoRef, number: number): Promise<ReviewThread[]>
  containsReviewThread(repo: RepoRef, number: number, threadId: string): Promise<boolean>
  getPullRequestStack(repo: RepoRef, number: number, options?: { headsOnly?: boolean }): Promise<PrStack | null>
  listReviewerCandidates(repo: RepoRef, pullRequest: PullRequest): Promise<PrReviewerCandidate[]>
  listLabelCandidates(repo: RepoRef): Promise<PrLabel[]>
  listMentionableUsers(repo: RepoRef, query: string, limit: number): Promise<PrFilterChoice[]>
  changeLabels?(repo: RepoRef, number: number, change: { add: string[]; remove: string[] }): Promise<void>
  setLabels(repo: RepoRef, number: number, names: string[]): Promise<PrLabel[]>
  getPullRequestsByHead(repo: RepoRef, heads: readonly PullRequestHead[]): Promise<Map<string, PullRequest[]>>
  getPullRequests(repo: RepoRef, numbers: number[]): Promise<Map<number, PullRequest | null>>
  listComments(repo: RepoRef, number: number): Promise<PrConversationItem[]>
  readCheckLog?(repo: RepoRef, check: CheckItem, headSha: string, tailLines: number): Promise<CheckLogResult>
  rerunChecks?(repo: RepoRef, checks: CheckItem[], headSha: string): Promise<CheckRerunResult[]>
  listChecks(repo: RepoRef, numbers: number[]): Promise<NumberedPrChecksSummary[]>
  readWatchFingerprints(repo: RepoRef, numbers: number[]): Promise<Map<number, PullRequestWatchFingerprint>>

  createReview(repo: RepoRef, number: number, review: DraftReview): Promise<void>
  addIssueComment(repo: RepoRef, number: number, body: string): Promise<{ id: string; url: string }>
  publishAsset(repo: RepoRef, assetId: string): Promise<string>
  listPullRequestArtifacts?(repo: RepoRef, number: number): Promise<PullRequestArtifact[]>
  readPullRequestArtifact?(repo: RepoRef, number: number, artifactNumber: number): Promise<PullRequestArtifactDetail>
  publishPullRequestArtifact?(repo: RepoRef, number: number, draft: PullRequestArtifactDraft): Promise<{ artifact: PullRequestArtifact; created: boolean }>
  deletePullRequestArtifact?(repo: RepoRef, number: number, name: string): Promise<void>
  deleteIssueComment(repo: RepoRef, commentId: string): Promise<void>
  replyToThread(repo: RepoRef, threadId: string, body: string): Promise<ReviewComment>
  resolveThread(repo: RepoRef, threadId: string): Promise<void>
  unresolveThread(repo: RepoRef, threadId: string): Promise<void>
  updatePullRequestLifecycle(
    repo: RepoRef,
    number: number,
    action: PrStateAction,
    expectedHeadSha: string,
  ): Promise<PullRequest>
  requestReviewers(repo: RepoRef, number: number, logins: string[]): Promise<PrReviewer[]>
  removeRequestedReviewer(repo: RepoRef, number: number, reviewerId: string, kind?: 'user' | 'team'): Promise<PrReviewer[]>

  mergePullRequest(repo: RepoRef, number: number, method: MergeMethod, expectedHeadSha?: string): Promise<{ merged: boolean; message?: string }>
  setMergeQueue?(repo: RepoRef, number: number, action: 'enqueue' | 'dequeue', expectedHeadSha: string): Promise<PullRequest>
  enablePullRequestAutoMerge(repo: RepoRef, number: number, method: MergeMethod, expectedHeadSha: string): Promise<PullRequest>
  disablePullRequestAutoMerge(repo: RepoRef, number: number, stackNumber?: number): Promise<PullRequest>
  updatePullRequestBranch(repo: RepoRef, number: number, method: 'merge' | 'rebase', expectedHeadSha: string): Promise<void>
  revertPullRequest(repo: RepoRef, number: number): Promise<PrRevertResult>
  mergePullRequestStack(repo: RepoRef, request: PrStackMergeRequest & { auto?: boolean }, options?: { byStackNumber?: boolean }): Promise<{ status: 'merged' | 'queued' | 'auto-merge-enabled'; layers: number[]; armed?: Pick<PullRequest, 'state' | 'draft' | 'updatedAt' | 'autoMergeEnabled' | 'autoMergeMethod'> }>
  listPendingWorkflowRuns(repo: RepoRef, pullRequest: PullRequest): Promise<PrPendingWorkflowRun[]>
  approvePendingWorkflowRuns(repo: RepoRef, pullRequest: PullRequest): Promise<number>
  listViewedFiles(repo: RepoRef, number: number): Promise<PrViewedFiles>
  setFilesViewed(repo: RepoRef, number: number, changes: PrViewedFileChange[]): Promise<void>
  listPullRequestFileStats(repo: RepoRef, number: number): Promise<ChangedFileStat[]>
  getViewer(repo?: RepoRef): Promise<string>
  accountKey(repo: RepoRef): string
  getViewerProfile(): Promise<ProviderViewer>
  listRepositories(): Promise<ProviderRepository[]>
}

export interface Provider {
  id: ProviderId
  auth: ProviderAuth
  review: ReviewProvider
}
