import type { HostDiskSpace } from './host-resources'
import { z } from 'zod'
import type { PullRequest } from './providers'

/** Raw combined `git diff` patch for the requested scope. */
export interface DiffResult {
  patch: string
}

export interface ReviewCheckpoint {
  prNumber: number
  /** PR head that was submitted to the provider for review. */
  headSha: string
  /** Exact merge-base used to render the reviewed PR diff. */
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
  /** Unified patch rendered by the Diff tab. Invalid checkpoints return the full PR patch. */
  patch: string
  isFullDiff: boolean
  /** Convenience alias for the reviewed checkpoint head. */
  oldHead: string | null
  currentHead: string
  currentBase: string
  commentMatches: ReviewThreadHunkMatch[]
}

/** The most `diffStatsBatch` answers in one call. */
export const DIFF_STATS_BATCH_LIMIT = 50

/** Per-file add/delete tally from `git diff --numstat`, for the changed-files
 *  list. Cheaper than shipping the whole patch just to count lines. */
export interface ChangedFileStat {
  path: string
  additions: number
  deletions: number
  /** Added / Modified / Deleted / Renamed, as the diff summary's status slot. */
  status: 'A' | 'M' | 'D' | 'R'
}

export type DiffScope =
  | { kind: 'session' }
  | { kind: 'turn'; index: number }
  | { kind: 'branch' }
  | { kind: 'working-tree' }
  // PR review: merge-base(base, head)…live worktree. `baseSha` is the target
  // merge-base captured at checkout.
  | { kind: 'pr'; baseSha: string }

export type DiffRequest = {
  scope: DiffScope
  /**
   * The repository to read, in a session with several (docs/plans/codebases.md
   * §8): the `path` or the `repositoryPath` of a `git` session folder, or the
   * working directory of the session. The host refuses any other path. Absent:
   * the checkout of the context.
   */
  repositoryPath?: string
}

export interface DiffFileContentsRequest {
  scope: DiffScope
  /** The repository to read, as in `DiffRequest`. */
  repositoryPath?: string
  /** Post-image path from the parsed patch. */
  path: string
  /** Pre-image path for renamed files; defaults to `path`. */
  previousPath?: string
  /** Object ids from the patch, used to reject content loaded after the diff changed. */
  expectedOldObjectId?: string
  expectedNewObjectId?: string
}

export interface DiffFileContent {
  name: string
  contents: string
  /** Stable blob identity used by @pierre/diffs' highlight cache. */
  cacheKey: string
}

export interface DiffFileContentsResult {
  oldFile: DiffFileContent | null
  newFile: DiffFileContent | null
}

export interface GitStateOptions {
  /** Include worktree line totals and any existing pull-request URL. These
   *  require a full worktree scan and potentially a network-backed CLI call. */
  includeDetails?: boolean
  /** Ignore network-backed detail caches for explicit manual/post-action refresh. */
  bypassCache?: boolean
  /** Also list the project's worktrees and branches, so one round trip answers
   *  everything a full environment refresh asks. Fetches from origin first. */
  includeRefs?: boolean
}

export interface WorktreeEntry {
  path: string
  branch: string
  lastModified?: number
}

/** The project or the codebase that Settings shows a managed worktree under. */
export interface ManagedWorktreeGroup {
  /** `project:<path>` or `codebase:<id>`. */
  key: string
  name: string
  /** The repositories of a codebase, or the folder of a project. */
  detail: string
}

/**
 * A worktree that Solus made, as Settings lists it: a worktree in
 * `<project>/.git/solus/worktrees/`, or a task folder, which has one worktree
 * of each of its repositories on one branch. Delete removes all of it and its
 * branch.
 */
export interface ManagedWorktree {
  /** The folder that Delete removes. */
  path: string
  kind: 'worktree' | 'task_folder'
  group: ManagedWorktreeGroup
  /** The title of the session that made it, else its branch, else its folder name. */
  title: string
  /** Null for a detached HEAD. */
  branch: string | null
  lastModified?: number
  /** A worktree of it has changes that are not committed. */
  hasUncommittedWork: boolean
  /** Its branch has commits that are not in the default branch and not pushed. */
  hasUnmergedCommits: boolean
  /** The session that made it, for "Open session". Null when the host does not know it. */
  sessionId: string | null
  /** The live sessions bound to it. Solus does not remove it while one is busy: mid-turn or waiting for an answer. */
  sessions: { sessionId: string; title: string; isBusy: boolean }[]
}

export type ManagedWorktreeState = 'safe' | 'unsaved' | 'in_use'

/**
 * In use while a session there is busy, else unsaved when Delete loses work,
 * else safe. An idle session there does not block Delete: it loses its
 * working folder, and its conversation stays. The host refuses on the same rule.
 */
export function managedWorktreeState(worktree: Pick<ManagedWorktree, 'sessions' | 'hasUncommittedWork' | 'hasUnmergedCommits'>): ManagedWorktreeState {
  if (worktree.sessions.some((session) => session.isBusy)) return 'in_use'
  return worktree.hasUncommittedWork || worktree.hasUnmergedCommits ? 'unsaved' : 'safe'
}

/**
 * The result of a removal. `unsaved` and `in_use` remove nothing: the caller
 * asks again with `force` after the person confirms the loss of work, and a
 * worktree in use stays until its sessions leave it. `removed` with a
 * `branchError` removed the folder but kept the branch.
 */
export type ManagedWorktreeRemoveResult =
  /** `disk`: the host's disk after the removal, read fresh, so the free space shows the gain at once. */
  | { status: 'removed'; branchError?: string; disk?: HostDiskSpace | null }
  | { status: 'unsaved'; hasUncommittedWork: boolean; hasUnmergedCommits: boolean }
  | { status: 'in_use'; sessions: ManagedWorktree['sessions'] }
  | { status: 'failed'; error: string }

/** The size on disk of a managed worktree, in bytes. Null when the host could not read it. */
export interface ManagedWorktreeSize {
  path: string
  bytes: number | null
}

/** One branch as the branch picker orders and labels it. */
export interface BranchRef {
  name: string
  /** Last commit on the branch or last checkout of it, in ms; 0 when unknown. */
  activeAt: number
  /** The branch exists only on a remote: picking it makes a local branch. */
  remoteOnly: boolean
  /** The branch the remote's HEAD names. */
  isDefault: boolean
  /** The checkout the list was read in is on this branch. */
  current: boolean
  /** Another worktree has this branch checked out. */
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

/** Decode a host's branch list; a list this client cannot read is empty. */
export function parseBranchRefs(entries: readonly BranchRef[]): BranchRef[] {
  const parsed = branchRefsSchema.safeParse(entries)
  return parsed.success ? parsed.data : []
}

/** A project's worktrees and branches, as one picker reads them. */
export interface GitProjectRefs {
  /** Most recently active first. */
  branches: BranchRef[]
  worktrees: WorktreeEntry[]
}

export interface TurnSnapshot {
  index: number
  /** Exact live worktree tree captured before provider execution. */
  fromTreeSha: string
  /** Live worktree tree captured when the turn ended — scoped to the session's
   *  own paths in a shared checkout, where other authors share the tree. */
  toTreeSha: string
  /** Cumulative session snapshot commit; not the turn diff boundary. */
  sha: string
  timestamp: number
  partial: boolean
  userMessagePreview: string
  /** The Insights trace of the turn this snapshot closes. The snapshot index
   *  counts snapshots, not turns — a turn that skips its snapshot does not
   *  advance it — so this is the only exact join to a turn. Each repository
   *  of a session counts its own snapshots, so it is also the only join
   *  between the snapshots of one turn in different repositories. Absent on
   *  snapshots written before it was recorded. */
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

export interface GitActionRequest {
  actionId: string
  action: GitAction
  /** Move work off the default branch before committing. */
  createFeatureBranch?: boolean
  /** Manual commit subject. Blank or absent falls back to the generator. Only
   *  valid alongside a commit action. */
  commitMessage?: string
  /** Repository-relative paths to commit, file-level only. Absent commits every
   *  change (legacy `git add -A` behavior); an empty array is invalid. Only
   *  valid alongside a commit action. */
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
  | { status: 'skipped' }

export type GitPullRequestStep =
  | {
    status: 'created' | 'existing'
    url: string
    number: number | null
    title: string
    /**
     * The pull request itself, read back from the provider.
     *
     * `url`/`number`/`title` are what the create step itself produced — enough
     * to report and to link a task. This is the provider's own answer, so a
     * client can index a complete pull request without a second round trip and
     * without inventing one. Null when it could not be read: a `gh` CLI
     * fallback that returned no parseable number, or a checkout whose
     * credential does not reach the API. Ask by number in that case.
     */
    pullRequest: PullRequest | null
  }
  | { status: 'skipped' }

export interface GitActionResult {
  action: GitAction
  branch: GitBranchStep
  commit: GitCommitStep
  push: GitPushStep
  pullRequest: GitPullRequestStep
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

/** Throwing away uncommitted work. `discarded` counts the files that were
 *  reset or removed, so the caller can report what it cost. */
export interface GitDiscardResult {
  success: boolean
  discarded: number
  error?: string
}

export interface UncommittedFile {
  path: string
  conflicted: boolean
}

/** Files and operation state currently reported by Git. This becomes empty
 * after a successful commit and is distinct from cumulative session changes. */
export interface UncommittedChanges {
  /** The first entries only; `fileCount` is the whole working tree. */
  files: UncommittedFile[]
  hasMoreFiles: boolean
  fileCount: number
  mergeInProgress: boolean
}

/** Checkout line totals, including untracked files. */
export interface BranchChanges {
  fileCount: number
  insertions: number
  deletions: number
}

/** Which repo and branch a working tree is on — all O(1) to obtain, unlike the
 * working-tree scan `GitState` adds on top. */
export interface GitIdentity {
  repoRoot: string
  /** Null before the repository's first commit, when HEAD names an unborn branch. */
  headSha: string | null
  branch: string | null
  targetBranch: string
}

export interface GitState extends GitIdentity {
  uncommittedChanges: UncommittedChanges
  upstreamRef: string | null
  aheadCount: number
  behindCount: number
  /** Commits on HEAD that are not on the target branch. Loaded with details. */
  targetAheadCount?: number
  /** Loaded with details. */
  branchChanges?: BranchChanges
  /** Working tree totals against HEAD. Loaded with details. */
  uncommittedTotals?: BranchChanges
  prUrl?: string
  /** Present only when the request asked for refs. */
  refs?: GitProjectRefs
}

/**
 * Whether a folder is a Git repository at all — distinct from `GitState`,
 * which reports null for both "no repository" and "repository with no
 * commits yet" (an unborn HEAD has no resolvable identity). This is what the
 * Initialize Git / Publish to GitHub empty states key off.
 */
export interface GitRepositoryStatus {
  isRepository: boolean
  hasCommits: boolean
  /** The current (possibly unborn) branch name; null only when detached. */
  branch: string | null
  primaryRemoteName: string | null
  primaryRemoteUrl: string | null
  /** Present when the caller requests the working tree and branch status together. */
  checkout?: ReturnType<typeof checkoutStatus>
}

function checkoutPullRequest(state: GitState | null, branch: string | null) {
  const url = state?.prUrl
  const match = url?.match(/\/(?:pull|merge_requests)\/(\d+)\/?$/)
  if (!state || !url || !match) return null
  return { number: Number(match[1]), url, title: url, baseRef: state.targetBranch, headRef: branch ?? '', state: 'open' as const }
}

/** The status consumed by the T3 Git menu, including an unborn or detached branch. */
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
  /** An organization, or omitted to publish under the account the checkout's
   *  credential authenticates as — which for a dispatched session is the
   *  device that dispatched it, not the host. */
  owner?: string
  name: string
  private: boolean
  /** Defaults to "origin" on the host. */
  remoteName?: string
  protocol: 'https' | 'ssh'
}

export type GithubPublishRepositoryStep =
  | { status: 'created'; url: string; fullName: string }
  | { status: 'found'; url: string; fullName: string }
  | { status: 'failed'; error: string }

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

/**
 * Every stage's outcome, even after an earlier stage fails — so a client that
 * created the GitHub repository but failed to push can show the repository
 * URL and retry, instead of losing it behind a thrown error.
 */
export interface GithubPublishRepositoryResult {
  success: boolean
  repository: GithubPublishRepositoryStep
  remote: GithubPublishRemoteStep
  push: GithubPublishPushStep
}
