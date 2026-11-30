import type { NumberedPrChecksSummary } from './checks-rpc-types'
import type { PrChecksState } from './checks-types'
import type { PrReactions } from './pr-social'

// Host-neutral code-host DTOs shared across main, preload, and renderer. These
// never leak Octokit/GraphQL response types — that is the whole point of the
// provider adapter. The main-side `Provider`/`ProviderAuth`/`ReviewProvider`
// interfaces (which carry Promise-returning methods) stay in
// `packages/server/src/providers/types.ts`.

/** owner/repo + host, derived from the local `origin` remote. */
export interface RepoRef {
  owner: string
  repo: string
  /** e.g. `github.com` or a GHE hostname. Selects the provider. */
  host: string
}

/** One pull request: its repository and its number. Reading or changing it
 *  needs nothing else, no project and no checkout (docs/plans/pr-identity.md). */
export interface PrRef {
  repo: RepoRef
  number: number
}

export interface GitHubPullRequestUrl {
  number: number
  baseRepo: RepoRef
  url: string
}

/** Parse the canonical public GitHub PR form used in pasted links. Keep this
 * shared so transcript navigation, task links, and agent tools agree on what a
 * valid external PR is. */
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
  // The canonical form of the link that was pasted, not one rebuilt from its
  // parts: a query string or a trailing slash is noise, but the rest is the
  // caller's own URL and stays theirs.
  url.search = ''
  url.hash = ''
  return {
    number,
    baseRepo: { host: url.hostname, owner: match[1], repo: match[2] },
    url: url.href.replace(/\/$/, ''),
  }
}

/**
 * A pull request that a `pr://ref` link names. A link without `repo` names a
 * pull request of the transcript's own project. A pull request of a different
 * folder of the session names its repository (`repo=<host>/<owner>/<repo>`)
 * and the folder it was picked from (`cwd`), on the host of the session.
 */
export interface PullRequestReference {
  number: number
  repo?: RepoRef
  cwd?: string
}

/** The `pr://ref` link of a pull request reference. */
export function pullRequestReferenceHref(reference: PullRequestReference): string {
  const params = new URLSearchParams({ number: String(reference.number) })
  if (reference.repo) params.set('repo', `${reference.repo.host}/${reference.repo.owner}/${reference.repo.repo}`)
  if (reference.cwd) params.set('cwd', reference.cwd)
  return `pr://ref?${params}`
}

/** The `pr://ref` link's pull request, or null when it names none. */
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

/** A pull request link in a message: a GitHub pull request URL, or the
 * `pr://ref` reference the input bar writes. Web and mobile read message
 * links here, so a link opens the same pull request on each. `baseRepo` is
 * null for a `pr://` link of the transcript's own project. */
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
  /** Exact head branch lookup; used by task/session PR discovery. */
  head?: string
  /** Code-host search text, qualifiers included (`label:bug fix login`).
   *  When set, the host answers from its search index instead of the listing. */
  query?: string
}

/** A pull request list filter whose choices the code host can search. */
export type PrFilterField = 'label' | 'author'

/** One choice for a list filter, as the code host answered it: a label name
 *  with its colour, or a login with its avatar. */
export interface PrFilterChoice {
  value: string
  color?: string
  avatarUrl?: string
}

/** A reason to keep pull request state fresh. PR sync on the host reads a
 *  repository only while some client or live task has interest in it
 *  (docs/plans/pr-sync.md §3.1). */
export type PrInterest =
  | { kind: 'pull-request'; number: number }
  | { kind: 'branch'; head: string }
  /** An open review pane: a faster tick, and the pull request's check runs. */
  | { kind: 'review'; number: number }
  | { kind: 'needs-review' }

/** What PR sync knows about one repository, or what changed in it. */
export interface PrSyncChange {
  /** Lowercase `host/owner/repo`. */
  repo: string
  pullRequests: PullRequest[]
  /** Numbers the code host says do not exist. */
  missing: number[]
  checks: NumberedPrChecksSummary[]
  /** Open pull requests waiting on the viewer's review. Absent when PR sync
   *  has no answer, or when a change does not touch it. */
  needsReview?: number[]
  /** Pull requests this change does not name can be new or changed: an agent
   *  turn ended or a git action ran in the repository. A list that shows the
   *  repository reads its first page again (docs/plans/pr-sync.md §3.4). */
  listChanged?: true
}

export interface PrListPage {
  items: PullRequest[]
  page: number
  hasMore: boolean
  /** Where the next page starts. Send it back with the next page number to
   *  read that page. Absent when `hasMore` is false. */
  cursor?: string
}

/** Where one project's list continues, in a read of several projects. */
export interface PrProjectCursor {
  projectRoot: string
  /** The page to read: one more than the page that gave `cursor`. */
  page: number
  cursor: string
}

/** Why a project has no pull requests to read. A state, not a failure. */
export type PrUnavailableReason = 'not-a-repository' | 'no-remote' | 'unsupported-host'

/** One project's first page from a read that covered several projects on one
 *  host. A project that could not be read says why, and the others still answer. */
export type PrProjectListing =
  | { projectRoot: string; page: PrListPage }
  | { projectRoot: string; unavailable: PrUnavailableReason }
  | { projectRoot: string; error: string }

/**
 * One pull request, as the host reports it.
 *
 * There is a single shape whether a row came from a listing or from a direct
 * read: a list row that omitted a field is not a different kind of pull
 * request, and asking every reader to tell "absent" from "not loaded" is what
 * made two surfaces disagree about one pull request. Providers fill every field
 * at the mapper. The three genuinely host-computed fields stay nullable because
 * the host itself may not know them yet — never because Solus did not ask.
 */
export interface PullRequest {
  number: number
  /** The host's own page for this pull request, as the host reported it.
   *  Nothing in Solus assembles this string. */
  url: string
  title: string
  /** Current host head, used to key derived list metadata without another request. */
  headSha: string
  baseSha: string
  /** Base repository remote identity for opening the PR on its host. */
  baseRepo: RepoRef
  /** Where the head branch lives; `isFork` true when it differs from the base repo. */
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
  /** The base repository’s default branch; absent when the host did not report it. */
  defaultBranch?: string | null
  headRef: string
  /** Host-computed size; null while the host is still computing it. */
  changedFiles: number | null
  /** Host-computed mergeability; null while the host is still computing it. */
  mergeable: boolean | null
  /** Host-specific merge state, e.g. GitHub REST's `dirty` for merge conflicts. */
  mergeStateStatus: string | null
  /** Active branch rules' numeric approval requirement; absent when the host
   *  cannot report it. Zero means no approving reviews are required. */
  requiredApprovingReviewCount?: number | null
  capabilities: PrReviewCapabilities
  viewerPermissions: PrViewerPermissions
  /** The pull request's own reactions. Only a detail read carries them; a
   *  list row leaves them absent, and a reader keeps the last detail's. */
  reactions?: PrReactions
  /** Who the host has asked to review this PR and who has not answered yet. */
  requestedReviewers?: PrRequestedReviewer[]
  /** Host logins currently assigned to this PR. */
  assignees?: string[]
  /** Why this PR belongs in the connected viewer's review queue. */
  reviewAttention?: 'requested' | 'assigned'
  needsMyReview?: boolean
  /** GitHub's aggregate review result for list filtering. A direct REST read
   *  can omit it; list pages enrich the row through one batched GraphQL read. */
  reviewStatus?: 'approved' | 'changes-requested' | 'review-required' | 'no-reviews' | 'reviewed'
  /** The host will merge this on its own once its requirements pass. Absent
   *  where the host has no auto-merge, which is not the same as off. */
  autoMergeEnabled?: boolean
  /** The method stored with an armed auto-merge; absent while it is off. */
  autoMergeMethod?: PrMergeMethod
  /** Where this sits in the host's own stack of pull requests. Null when the
   *  host says it is in no stack; absent when the read did not ask, which is
   *  not the same as "not stacked". */
  stack?: PrStackMembership | null
  /** The combined state of every check and status on the head commit, as the
   *  host's own list shows it. Optional checks count, unlike
   *  `PrChecksSummary.state`. `none` when no check ran; absent when the read
   *  did not ask. */
  checksState?: PrChecksState
}

/** One pull request's place in a GitHub stack: a chain of pull requests, each
 *  based on the head of the one below it, that land on `base` in order. */
export interface PrStackMembership {
  /** The stack's own number, which is not a pull request number. */
  number: number
  /** 1 is the bottom layer, the one based on `base`. */
  position: number
  size: number
  base: string
}

/** One layer of a stack, as the stack itself lists it. */
export interface PrStackLayer {
  number: number
  /** Empty where the host left it out; a reader falls back to `headRef`. */
  title: string
  headRef: string
  /** The layer's head commit. Absent where the host left it out; a stack
   *  merge needs it for every open layer it lands. */
  headSha?: string
  state: PullRequest['state']
  draft: boolean
}

/** A whole stack, read for one of its pull requests. */
export interface PrStack {
  number: number
  /** The stack's page on the host. */
  url: string
  /** The branch the bottom layer is based on. */
  base: string
  /** Bottom to top, the order the host lists them in. */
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
  /** Merge a stacked pull request and every open layer below it, in one host
   *  operation. Only offered for a pull request in a stack (`stack`). */
  | 'merge-stack'
  | 'enable-stack-auto-merge'
  | 'disable-stack-auto-merge'
  /** Let the Actions workflow runs of a fork pull request start. The host
   *  holds them until a maintainer approves them. */
  | 'approve-workflows'
/** The lifecycle actions that only move the state or draft flag, which the
 *  one `prUpdateLifecycle` write carries. Merge, auto-merge, revert, stack
 *  merge and workflow approval take their own inputs and have their own writes. */
export type PrStateAction = Extract<PrLifecycleAction, 'close' | 'reopen' | 'ready' | 'draft'>

/** The pull request a revert opened on the host. */
export interface PrRevertResult {
  number: number
  url: string
}

/** One open layer's head, as the viewer saw it before a stack merge. */
export interface PrStackHead {
  number: number
  headSha: string
}

/** Merge `number` and every open layer below it in stack `stackNumber`. */
export interface PrStackMergeRequest extends PrRef {
  /** The stack the viewer saw `number` in. A different stack is a refusal. */
  stackNumber: number
  method: PrMergeMethod
  /** The head of each open layer from the bottom up to `number`, as the viewer
   *  saw them in `prGetStack`. The host refuses the merge if one moved. */
  expectedHeads: PrStackHead[]
}

export interface PrStackMergeResult {
  /** `merged`: the layers landed. `queued`: the host put them in its merge
   *  queue. `auto-merge-enabled`: the host armed auto-merge for the stack
   *  up to the selected pull request. */
  status: 'merged' | 'queued' | 'auto-merge-enabled'
  /** Every layer the merge touched, bottom to top, as the host reports them
   *  after the merge. For auto-merge, only the selected pull request reports the request. */
  pullRequests: PullRequest[]
}

/** A workflow run the host holds until a maintainer approves it. */
export interface PrPendingWorkflowRun {
  /** The host's run id. */
  id: number
  name: string
  /** The run's page on the host; null where the host gave none. */
  url: string | null
}

/** The workflow runs waiting for approval on a pull request's current head.
 *  Empty for a pull request that is not open or does not come from a fork. */
export interface PrPendingWorkflowRuns {
  /** The head the runs belong to. Send it back to `prApproveWorkflowRuns`. */
  headSha: string
  runs: PrPendingWorkflowRun[]
}

export interface PrWorkflowApprovalResult {
  /** How many runs the host approved. Zero when none were waiting. */
  approved: number
}

/** The viewer's own review progress on one file, as the host keeps it.
 *  `dismissed`: the viewer marked it viewed, and it changed after that. */
export type PrViewedFileState = 'viewed' | 'unviewed' | 'dismissed'

export interface PrViewedFile {
  path: string
  state: PrViewedFileState
}

export interface PrViewedFiles {
  files: PrViewedFile[]
  /** False when the pull request has more files than one read returns. A file
   *  that is not in `files` then has an unknown state, not `unviewed`. */
  complete: boolean
}

/** Mark one file viewed, or take the mark back. */
export interface PrViewedFileChange {
  path: string
  viewed: boolean
}

/** Canonical lifecycle fields returned by a provider mutation. The mutation
 * response owns these values; callers must not immediately re-read an
 * eventually consistent list/detail endpoint to discover them. */
export type PrLifecycleUpdate = Pick<PullRequest, 'state' | 'draft' | 'updatedAt'>
export type PrMergeMethod = 'merge' | 'squash' | 'rebase'

/** Operations supported by the provider and repository configuration. */
export interface PrReviewCapabilities {
  diff: boolean
  diffFileContents: boolean
  inlineComments: boolean
  threadReplies: boolean
  threadResolution: boolean
  reviewVerdicts: PrReviewVerdict[]
  actions: PrLifecycleAction[]
  /** What the repository and the base branch's rules allow, in menu order. */
  mergeMethods: PrMergeMethod[]
  /** The method every merge control starts on: the viewer's default on the
   *  host when the base branch allows it, else the first allowed method.
   *  Absent when no method is allowed. */
  defaultMergeMethod?: PrMergeMethod
  reviewerRequests: boolean
  reviewerCandidates: boolean
  labelManagement: boolean
  /** The host keeps which files the viewer marked viewed (`prViewedFiles`,
   *  `prSetFilesViewed`). Absent from an older host, which reads as false. */
  viewedFiles?: boolean
}

/** Operations the connected viewer may perform on this pull request. */
export interface PrViewerPermissions {
  actions: PrLifecycleAction[]
  reviewVerdicts: PrReviewVerdict[]
  comment: boolean
  resolveThreads: boolean
  requestReviewers: boolean
  manageLabels: boolean
  /** May change the title and description: on GitHub, the author or someone
   *  with write access. An older host leaves it out; a client then offers the
   *  edit and the host refuses it if the viewer may not. */
  editPullRequest?: boolean
}

/** One repository label, in the form the host uses for PR metadata. */
export interface PrLabel {
  name: string
  color: string
}

export type PrReviewerKind = 'user' | 'team'

export type PrReviewerCandidate =
  | { kind: 'user'; login: string; avatarUrl?: string }
  | { kind: 'team'; slug: string; name: string; avatarUrl?: string }

/** The account the connected provider token belongs to, as a client shows it. */
export interface ProviderViewer {
  login: string
  /** The host's profile image; absent when the host does not report one. */
  avatarUrl?: string
}

/** A repository the connected credential can read, as a board's project
 *  picker lists it (docs/plans/cloud-console-native-pages.md §9). */
export interface ProviderRepository extends RepoRef {
  isPrivate: boolean
  /** ISO time of the last push; null when the host reports none. */
  pushedAt: string | null
}

/** A reviewer the host has asked for, as the list fetch already knows them. */
export interface PrRequestedReviewer {
  login: string
  /** The host's profile image; absent for a team or a deleted account. */
  avatarUrl?: string
}

/** Exact host revision shown by PR review. It deliberately contains no local path. */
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
  /** A recorded guide comparison, read from the guide's checkout with Git
   *  rather than from the code host. */
  guide?: boolean
  baseSha: string
  /** Reject the response if the pull request moved after the review opened. */
  headSha: string
  /** Provider-owned opaque page cursor. */
  cursor?: string
  commitSha?: string
  /** Read a single withheld patch instead of a page. */
  path?: string
}

export interface PrDiffSlice {
  /** Complete unified file patches. A slice never ends inside one file patch. */
  patch: string
  truncated: boolean
  nextCursor: string | null
  omittedFileStats?: readonly { path: string; additions: number; deletions: number }[]
  withheldFilesReadable?: boolean
}

export type PrDiffChangeType = 'change' | 'rename-pure' | 'rename-changed' | 'new' | 'deleted'

export interface PrDiffFileContentsRequest extends PrRef {
  /** A recorded guide comparison, including guides for an older PR revision. */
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

/** Mutable pull-request content. State/base changes stay behind their dedicated
 * workflows so a generic edit cannot accidentally close or retarget a PR. */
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
  /** The author's GitHub avatar; absent for a deleted/ghost account. */
  authorAvatarUrl?: string
  body: string
  createdAt: string
  /** When the author last edited it; absent when it was never edited. */
  editedAt?: string
  /**
   * Unified-diff snippet GitHub anchors this comment to (a few lines ending at
   * the commented line). Only the thread's first comment carries one; replies
   * leave it undefined.
   */
  diffHunk?: string
  /**
   * The review this inline comment was submitted with: the node id of the
   * review, the same id its `PrCommentActivityItem` carries. A timeline nests
   * a thread under the review of its first comment, as the host does. Absent
   * when the host did not say, or for a record read before it was asked.
   */
  reviewId?: string
  /** Absent when the host does not read reactions. */
  reactions?: PrReactions
}

/** One commit on a PR, for the Activity timeline. */
export interface PrCommit {
  /** Full commit SHA; render the first 7 chars. */
  sha: string
  /** First line of the commit message. */
  message: string
  /** Author's GitHub login, falling back to the git author name. */
  author: string
  committedAt: string
  changedFiles?: number
}

export interface ReviewThread {
  /** GraphQL thread node id (needed to reply/resolve). */
  id: string
  filePath: string
  /** null = outdated (the anchor no longer exists in the current diff). */
  line: number | null
  side: 'LEFT' | 'RIGHT'
  isResolved: boolean
  isOutdated: boolean
  comments: ReviewComment[]
}

/** A reviewer requested on (or who has reviewed) a PR. */
export interface PrReviewer {
  login: string
  /** The host's profile image; absent for a deleted account. */
  avatarUrl?: string
  /** Current review state; null when the user was requested but hasn't reviewed yet. */
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING' | null
}

export interface DraftReviewComment {
  path: string
  /** Last line of the range — anchors the comment. */
  line: number
  /** Set for a multi-line range; the first line of the range. */
  startLine?: number
  side: 'LEFT' | 'RIGHT'
  body: string
}

export interface DraftReview {
  body: string
  event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'
  /** Head SHA the comments are anchored to (the head we rendered to the user). */
  commitId: string
  /** Exact merge-base used by the rendered diff, persisted after a successful review. */
  baseSha?: string
  comments: DraftReviewComment[]
}

interface PrActivityItemBase {
  id: string
  author: string
  /** The author's GitHub avatar; absent for a deleted/ghost account. */
  authorAvatarUrl?: string
  createdAt: string
  /** When the author last edited it; absent when it was never edited. */
  editedAt?: string
  url?: string
}

/**
 * A top-level PR conversation entry, distinct from an inline review thread.
 * A `review` is every submitted review, with or without a body: an approval
 * is an event in its own right, and a review with no body may still own the
 * inline threads whose comments name its id (`ReviewComment.reviewId`).
 */
export interface PrCommentActivityItem extends PrActivityItemBase {
  kind: 'comment' | 'review'
  body: string
  /** Present only for review bodies; uses the host's canonical review state. */
  reviewState?: Exclude<PrReviewer['state'], null>
  /** Absent when the host does not read reactions. */
  reactions?: PrReactions
}

/** A label mutation from the provider's pull request timeline. */
export interface PrLabelActivityItem extends PrActivityItemBase {
  kind: 'label'
  action: 'added' | 'removed'
  label: PrLabel
}

/** Provider activity interleaved with commits and inline review threads. */
export type PrConversationItem = PrCommentActivityItem | PrLabelActivityItem

/**
 * A host that clones with the account's GitHub connection (a managed host, or a
 * runner acting for a member) found none. The client offers the account's
 * Connections page instead of the raw git failure (docs/plans/cloud-onboarding.md §9).
 */
export const GITHUB_CONNECTION_REQUIRED_CODE = 'GITHUB_CONNECTION_REQUIRED'
