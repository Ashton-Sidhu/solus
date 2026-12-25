import type { HostDiskSpace } from './host-resources'
import { z } from 'zod'
import type { PullRequest } from './providers'

export interface DiffResult {
  patch: string
}

export interface ReviewCheckpoint {
  prNumber: number
  headSha: string
  base: string
  reviewedAt: string
}

export interface InterdiffHunk {
  id: string
  filePath: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  patch: string
}

export interface ReviewThreadHunkMatch {
  thread: import('./providers').ReviewThread
  hunk: InterdiffHunk | null
}

export interface PrInterdiffResult {
  checkpoint: ReviewCheckpoint | null
  state: 'none' | 'unchanged' | 'changed' | 'invalid'
  invalidReason?: 'base-changed' | 'old-head-unavailable'
  patch: string
  isFullDiff: boolean
  oldHead: string | null
  currentHead: string
  currentBase: string
  commentMatches: ReviewThreadHunkMatch[]
}

export const DIFF_STATS_BATCH_LIMIT = 50

export interface ChangedFileStat {
  path: string
  additions: number
  deletions: number
  status: 'A' | 'M' | 'D' | 'R'
}

// A revision starting with "-" would reach Git as an option, so a client names a base only by its commit.
const diffBaseSchema = z.string().regex(/^(?:HEAD|[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/, 'The diff base is not a commit.')

const diffScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session') }),
  z.object({ kind: z.literal('turn'), index: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('branch') }),
  z.object({ kind: z.literal('working-tree') }),
  z.object({ kind: z.literal('pr'), baseSha: diffBaseSchema }),
])
export type DiffScope = z.infer<typeof diffScopeSchema>

export const diffRequestSchema = z.object({
  scope: diffScopeSchema,
  repositoryPath: z.string().optional(),
})
export type DiffRequest = z.infer<typeof diffRequestSchema>

export const diffFileContentsRequestSchema = diffRequestSchema.extend({
  path: z.string(),
  previousPath: z.string().optional(),
  expectedOldObjectId: z.string().optional(),
  expectedNewObjectId: z.string().optional(),
})
export type DiffFileContentsRequest = z.infer<typeof diffFileContentsRequestSchema>

export interface DiffFileContent {
  name: string
  contents: string
  cacheKey: string
}

export interface DiffFileContentsResult {
  oldFile: DiffFileContent | null
  newFile: DiffFileContent | null
}

export interface GitStateOptions {
  includeDetails?: boolean
  bypassCache?: boolean
  includeRefs?: boolean
}

export interface WorktreeEntry {
  path: string
  branch: string
  lastModified?: number
}

export interface ManagedWorktreeGroup {
  key: string
  name: string
  detail: string
}

export interface ManagedWorktree {
  path: string
  kind: 'worktree' | 'task_folder'
  group: ManagedWorktreeGroup
  title: string
  branch: string | null
  lastModified?: number
  hasUncommittedWork: boolean
  /** Git could not read the changes, so `hasUncommittedWork` is true to be safe. */
  isStatusUnknown?: boolean
  hasUnmergedCommits: boolean
  sessionId: string | null
  sessions: { sessionId: string; title: string; isBusy: boolean }[]
}

export type ManagedWorktreeState = 'safe' | 'unsaved' | 'in_use'

export function managedWorktreeState(worktree: Pick<ManagedWorktree, 'sessions' | 'hasUncommittedWork' | 'hasUnmergedCommits'>): ManagedWorktreeState {
  if (worktree.sessions.some((session) => session.isBusy)) return 'in_use'
  return worktree.hasUncommittedWork || worktree.hasUnmergedCommits ? 'unsaved' : 'safe'
}

export type ManagedWorktreeRemoveResult =
  | { status: 'removed'; branchError?: string; disk?: HostDiskSpace | null }
  | { status: 'unsaved'; hasUncommittedWork: boolean; isStatusUnknown?: boolean; hasUnmergedCommits: boolean }
  | { status: 'in_use'; sessions: ManagedWorktree['sessions'] }
  | { status: 'failed'; error: string }

export interface ManagedWorktreeSize {
  path: string
  bytes: number | null
}

export interface BranchRef {
  name: string
  activeAt: number
  remoteOnly: boolean
  isDefault: boolean
  current: boolean
  worktreePath?: string
}

export const gitBranchPageInputSchema = z.object({
  cwd: z.string().min(1),
  query: z.string().max(256).optional(),
  cursor: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  refKind: z.enum(['all', 'local', 'remote']).optional(),
  includeMatchingRemoteRefs: z.boolean().optional(),
  refresh: z.boolean().optional(),
})
export type GitBranchPageInput = z.infer<typeof gitBranchPageInputSchema>

export interface GitBranchPage {
  refs: BranchRef[]
  isRepo: boolean
  hasPrimaryRemote: boolean
  totalCount: number
  nextCursor: number | null
}

const branchRefsSchema = z.array(
  z.object({ name: z.string(), activeAt: z.number(), remoteOnly: z.boolean(), isDefault: z.boolean(), current: z.boolean(), worktreePath: z.string().optional() }),
)

export function parseBranchRefs(entries: readonly BranchRef[]): BranchRef[] {
  const parsed = branchRefsSchema.safeParse(entries)
  return parsed.success ? parsed.data : []
}

export interface GitProjectRefs {
  branches: BranchRef[]
  worktrees: WorktreeEntry[]
}

export interface TurnSnapshot {
  index: number
  fromTreeSha: string
  toTreeSha: string
  sha: string
  timestamp: number
  partial: boolean
  userMessagePreview: string
  traceId?: string
  filesChanged: number
  additions: number
  deletions: number
}

export type GitAction =
  | 'commit'
  | 'commit_push'
  | 'push'
  | 'create_pull_request'
  | 'commit_push_pull_request'

export type GitActionPhase =
  | 'branch'
  | 'commit'
  | 'push'
  | 'author_pull_request'
  | 'create_pull_request'

export const gitActionIdSchema = z.string().min(1).max(200)

export interface GitActionRequest {
  actionId: string
  action: GitAction
  createFeatureBranch?: boolean
  commitMessage?: string
  filePaths?: string[]
}

export type GitBranchStep =
  | { status: 'created'; name: string }
  | { status: 'skipped' }

export type GitCommitStep =
  | { status: 'created'; sha: string; subject: string }
  | { status: 'skipped_no_changes' }
  | { status: 'skipped' }

export type GitPushStep =
  | { status: 'pushed'; branch: string }
  | { status: 'unknown'; branch: string }
  | { status: 'skipped' }

export type GitPullRequestStep =
  | {
    status: 'created' | 'existing'
    url: string
    number: number | null
    title: string
    pullRequest: PullRequest | null
  }
  | { status: 'skipped' }

export interface GitActionResult {
  action: GitAction
  branch: GitBranchStep
  commit: GitCommitStep
  push: GitPushStep
  pullRequest: GitPullRequestStep
  cancelled?: boolean
}

export type GitActionProgressEvent =
  | { actionId: string; cwd: string; action: GitAction; kind: 'started'; phases: GitActionPhase[] }
  | { actionId: string; cwd: string; action: GitAction; kind: 'phase_started'; phase: GitActionPhase; label: string }
  | { actionId: string; cwd: string; action: GitAction; kind: 'finished'; result: GitActionResult }
  | { actionId: string; cwd: string; action: GitAction; kind: 'failed'; phase: GitActionPhase | null; message: string }

export interface GitSyncResult {
  success: boolean
  outcome: 'synced' | 'conflicted' | 'failed'
  error?: string
}

export interface GitDiscardResult {
  success: boolean
  discarded: number
  error?: string
}

export interface UncommittedFile {
  path: string
  conflicted: boolean
}

export interface UncommittedChanges {
  files: UncommittedFile[]
  hasMoreFiles: boolean
  fileCount: number
  mergeInProgress: boolean
}

export interface BranchChanges {
  fileCount: number
  insertions: number
  deletions: number
}

export interface GitIdentity {
  repoRoot: string
  headSha: string | null
  branch: string | null
  targetBranch: string
}

export interface GitState extends GitIdentity {
  uncommittedChanges: UncommittedChanges
  upstreamRef: string | null
  aheadCount: number
  behindCount: number
  targetAheadCount?: number
  branchChanges?: BranchChanges
  uncommittedTotals?: BranchChanges
  prUrl?: string
  refs?: GitProjectRefs
}

export interface GitRepositoryStatus {
  isRepository: boolean
  hasCommits: boolean
  branch: string | null
  primaryRemoteName: string | null
  primaryRemoteUrl: string | null
  checkout?: ReturnType<typeof checkoutStatus>
}

function checkoutPullRequest(state: GitState | null, branch: string | null) {
  const url = state?.prUrl
  const match = url?.match(/\/(?:pull|merge_requests)\/(\d+)\/?$/)
  if (!state || !url || !match) return null
  return { number: Number(match[1]), url, title: url, baseRef: state.targetBranch, headRef: branch ?? '', state: 'open' as const }
}

export function checkoutStatus(repo: Pick<GitRepositoryStatus, 'branch' | 'isRepository' | 'primaryRemoteName'>, state: GitState | null) {
  const branch = state?.branch ?? repo.branch
  return {
    isRepo: repo.isRepository,
    refName: branch,
    hasPrimaryRemote: !!repo.primaryRemoteName,
    isDefaultRef: !!branch && branch === state?.targetBranch,
    hasWorkingTreeChanges: !!state?.uncommittedChanges.fileCount,
    workingTree: {
      files:
        state?.uncommittedChanges.files.map((file) => ({
          path: file.path,
          insertions: 0,
          deletions: 0,
        })) ?? [],
      insertions: state?.uncommittedTotals?.insertions ?? 0,
      deletions: state?.uncommittedTotals?.deletions ?? 0,
    },
    hasUpstream: !!state?.upstreamRef,
    aheadCount: state?.aheadCount ?? 0,
    behindCount: state?.behindCount ?? 0,
    aheadOfDefaultCount: state?.targetAheadCount,
    pr: checkoutPullRequest(state, branch),
  }
}

export interface GitInitRepositoryResult {
  defaultBranch: string
}

export interface GithubPublishRepositoryRequest {
  owner?: string
  name: string
  private: boolean
  remoteName?: string
  protocol: 'https' | 'ssh'
}

export type GithubPublishRepositoryStep =
  | { status: 'created'; url: string; fullName: string }
  | { status: 'found'; url: string; fullName: string }
  | { status: 'failed'; error: string; reason?: 'auth-required' }

export type GithubPublishRemoteStep =
  | { status: 'added'; name: string; url: string }
  | { status: 'existing'; name: string; url: string }
  | { status: 'failed'; error: string }
  | { status: 'skipped' }

export type GithubPublishPushStep =
  | { status: 'pushed'; branch: string }
  | { status: 'skipped_no_commits' }
  | { status: 'failed'; error: string }
  | { status: 'skipped' }

export interface GithubPublishRepositoryResult {
  success: boolean
  repository: GithubPublishRepositoryStep
  remote: GithubPublishRemoteStep
  push: GithubPublishPushStep
}
