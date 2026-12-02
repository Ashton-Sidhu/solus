// One pull request, as this client can read and act on it.
//
// One of these per pull request per project, held in that project's `ProjectPrs`,
// so what one surface writes is what every other surface reads.
//
// **This is the pull request.** Its title, state, branches and revisions are its
// own fields, not a record held inside it: a pull request and the facts about a
// pull request are the same thing, and holding them apart is what let one
// surface draw a pull request open while another drew it merged.
// `Contracts.PullRequest` below is the same pull request as it crosses the
// transport — the payload the host sends, which `apply` becomes.
//
// It carries no host handle of its own: the store it belongs to *is* the
// project, so `api` and `ctx` are read from there.
//
// Responses to individual requests still live in `PrMirrors`, keyed and shared,
// because those are answers with a lifetime rather than the pull request itself.

import { changeBreakdown, type ChangeBreakdownPart } from '@solus/client-core/change-breakdown'
import type { HostApi } from '@solus/client-core/host-api'
import { combinedChecksState, type PrChecksState, type PrChecksSummary } from '@solus/contracts/checks-types'
import type * as Contracts from '@solus/contracts/providers'
import type {
  DraftReview,
  PrCommit,
  PrConversationItem,
  PrLabel,
  PrPendingWorkflowRuns,
  PrRevertResult,
  PrStackMergeRequest,
  PrStackMergeResult,
  PrStateAction,
  PrReviewer,
  PrReviewerCandidate,
  PrStack,
  PullRequestOverview,
  PullRequestUpdate,
  ReviewComment,
  ReviewThread,
} from '@solus/contracts/providers'
import type {
  ChangedFileStat,
  IpcContext,
  MergeMethod,
  PrInterdiffResult,
  PrReviewContext,
} from '@solus/contracts/types'
import { detached, type ProjectPrs } from './project-prs.svelte'
import { PrViewedFiles } from './pr-viewed-files.svelte'
import { prDeviceCache } from './pr-device-cache'

/** What the Activity tab can paint immediately, without awaiting anything. */
export interface CachedPrActivity {
  detail?: Contracts.PullRequest
  commits?: PrCommit[]
  reviewers?: PrReviewer[]
  reviewerCandidates?: PrReviewerCandidate[]
  comments?: PrConversationItem[]
  changedFiles?: ChangedFileStat[]
}

/** What this device keeps of an opened pull request, so that the next load of
 *  the app paints its Activity tab at once. Candidates are not kept: they are
 *  read only when the picker opens. */
type KeptPrActivity = Omit<CachedPrActivity, 'reviewerCandidates'>

/** Reads that land together (an open reads the overview, the comments and the
 *  files at once) are kept in one write. */
const KEEP_DELAY_MS = 1_000

type ReadOptions = { force?: boolean }

/**
 * What the fields below hold before any response has described the pull
 * request. Nothing renders them: `ProjectPrs.prFor` answers null until
 * `isDescribed`, so a surface sees absence rather than an empty pull request.
 */
const UNDESCRIBED_REPO = { host: '', owner: '', repo: '' }
const UNDESCRIBED_HEAD_REPO = { owner: '', repo: '', isFork: false }
const UNDESCRIBED_CAPABILITIES: Contracts.PullRequest['capabilities'] = {
  diff: false,
  diffFileContents: false,
  inlineComments: false,
  threadReplies: false,
  threadResolution: false,
  reviewVerdicts: [],
  actions: [],
  mergeMethods: [],
  reviewerRequests: false,
  reviewerCandidates: false,
  labelManagement: false,
  viewedFiles: false,
}
const UNDESCRIBED_PERMISSIONS: Contracts.PullRequest['viewerPermissions'] = {
  actions: [],
  reviewVerdicts: [],
  comment: false,
  resolveThreads: false,
  requestReviewers: false,
  manageLabels: false,
  editPullRequest: false,
}

export class PullRequest implements Contracts.PullRequest {
  // What the host has said about this pull request, field by field, because
  // every one of them can change on its own and a surface reads them one at a
  // time. Declared rather than spread so each is its own reactive signal: a
  // merge landing invalidates the state chip, not the whole row.
  url = $state('')
  title = $state('')
  body = $state('')
  state = $state<Contracts.PullRequest['state']>('open')
  draft = $state(false)
  headSha = $state('')
  baseSha = $state('')
  baseRef = $state('')
  defaultBranch = $state<Contracts.PullRequest['defaultBranch']>(null)
  headRef = $state('')
  baseRepo = $state<Contracts.PullRequest['baseRepo']>(UNDESCRIBED_REPO)
  headRepo = $state<Contracts.PullRequest['headRepo']>(UNDESCRIBED_HEAD_REPO)
  author = $state('')
  authorAvatarUrl = $state('')
  createdAt = $state('')
  updatedAt = $state('')
  labels = $state<Contracts.PullRequest['labels']>([])
  additions = $state(0)
  deletions = $state(0)
  changedFiles = $state<number | null>(null)
  mergeable = $state<boolean | null>(null)
  mergeStateStatus = $state<string | null>(null)
  requiredApprovingReviewCount = $state<number | null>(null)
  capabilities = $state<Contracts.PullRequest['capabilities']>(UNDESCRIBED_CAPABILITIES)
  viewerPermissions = $state<Contracts.PullRequest['viewerPermissions']>(UNDESCRIBED_PERMISSIONS)
  requestedReviewers = $state<Contracts.PrRequestedReviewer[]>()
  assignees = $state<string[]>()
  reviewAttention = $state<Contracts.PullRequest['reviewAttention']>()
  needsMyReview = $state<boolean>()
  autoMergeEnabled = $state<boolean>()
  autoMergeMethod = $state<Contracts.PrMergeMethod>()
  /** The pull request's own reactions. Only a detail read carries them, so a
   *  list row keeps the last detail's. */
  reactions = $state<Contracts.PullRequest['reactions']>()
  /** Where this sits in its GitHub stack; null when in none, undefined until
   *  a read that asks has answered. */
  stack = $state<Contracts.PrStackMembership | null>()
  /** Every check on the head, combined, as the list row shows it. Undefined
   *  until a read that asks has answered for this head. */
  checksState = $state<PrChecksState>()
  /** Every check on the head, one by one, for a row's checks popover. Held
   *  once a push or `loadChecks` answers for this head; a new head drops it. */
  checks = $state<PrChecksSummary>()
  /** The last `loadChecks` could not read the host. */
  checksLoadFailed = $state(false)
  /** The whole stack, as `loadStack` last read it. */
  fullStack = $state<PrStack | null>()
  /** The reviewers and the accounts that can be asked, as last read. Undefined
   *  until the first read. Every read and write below keeps them current, so
   *  another surface (the `@` picker) reads them here and does not ask again. */
  reviewers = $state<PrReviewer[]>()
  reviewerCandidates = $state<PrReviewerCandidate[]>()
  /** The activity as last read, held the same way. The mirrors only pace the
   *  round trips and forget an answer after thirty seconds; these keep it, so
   *  a surface that mounts again paints the last answer at once and replaces
   *  it when the re-read lands. Undefined until the first read. */
  commits = $state<PrCommit[]>()
  comments = $state<PrConversationItem[]>()
  threads = $state<ReviewThread[]>()
  changedFileStats = $state<ChangedFileStat[]>()
  /** The workflow runs that wait for a maintainer, as last read. */
  pendingWorkflowRuns = $state<PrPendingWorkflowRuns>()

  /**
   * False between a number entering the index and the first response about it.
   *
   * A number is not a pull request. Something naming one — a task link, a
   * branch probe, a deep link — creates this so the reads have somewhere to
   * land, and until a response arrives the fields above are defaults rather
   * than anything the host said.
   */
  #described = $state(false)

  /** Each write in flight re-shows its outcome over whatever a read says in
   *  the meantime: until the host answers the write, the write is newer. */
  readonly #shownWhileWriting = new Set<() => void>()

  /** The detail the host last answered in this load of the app. Kept on the
   *  device with the activity, and the mark that a kept copy is older. */
  #liveDetail: Contracts.PullRequest | undefined
  #restored: Promise<KeptPrActivity> | null = null
  #keepTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly store: ProjectPrs,
    readonly number: number,
  ) {}

  #viewedFiles: PrViewedFiles | null = null

  /** The files the viewer marked viewed, as the code host keeps them. Read
   *  only when `capabilities.viewedFiles`. Made on first use: a list row
   *  never needs one. */
  get viewedFiles(): PrViewedFiles {
    this.#viewedFiles ??= new PrViewedFiles({
      read: async () => this.api.prViewedFiles(await this.ref()),
      write: async (changes) => this.api.prSetFilesViewed(await this.ref(), changes),
    })
    return this.#viewedFiles
  }

  /** True once a host response has described this pull request. */
  get isDescribed(): boolean {
    return this.#described
  }

  /**
   * Take what a response says about this pull request.
   *
   * Field by field rather than by replacing an object, so a surface reading one
   * field is not invalidated by a response that changed another.
   */
  apply(source: Contracts.PullRequest): void {
    // A response that has not computed mergeability is not a change of state.
    // List rows never carry it, and a detail read comes back `unknown` while
    // GitHub recomputes after a push to either branch — so a refresh used to
    // knock the merge row to "Merge status pending" and back again a moment
    // later. The last verdict for the same head stands until a computed one
    // replaces it; a new head has no verdict yet and starts over.
    const sameHead = this.headSha === source.headSha
    const mergeable = source.mergeable ?? (sameHead ? this.mergeable : null)
    const mergeStateStatus =
      source.mergeStateStatus === null || source.mergeStateStatus === 'unknown'
        ? sameHead ? this.mergeStateStatus : null
        : source.mergeStateStatus
    const requiredApprovingReviewCount =
      source.requiredApprovingReviewCount === undefined
        ? sameHead ? this.requiredApprovingReviewCount : null
        : source.requiredApprovingReviewCount
    this.url = source.url
    this.title = source.title
    this.body = source.body
    this.state = source.state
    this.draft = source.draft
    this.headSha = source.headSha
    this.baseSha = source.baseSha
    this.defaultBranch = source.defaultBranch
    this.baseRef = source.baseRef
    this.headRef = source.headRef
    this.baseRepo = source.baseRepo
    this.headRepo = source.headRepo
    this.author = source.author
    this.authorAvatarUrl = source.authorAvatarUrl
    this.createdAt = source.createdAt
    this.updatedAt = source.updatedAt
    this.labels = source.labels
    this.additions = source.additions
    this.deletions = source.deletions
    this.changedFiles = source.changedFiles
    this.mergeable = mergeable
    this.mergeStateStatus = mergeStateStatus
    this.requiredApprovingReviewCount = requiredApprovingReviewCount
    this.capabilities = source.capabilities
    this.viewerPermissions = source.viewerPermissions
    this.requestedReviewers = source.requestedReviewers
    this.assignees = source.assignees
    this.reviewAttention = source.reviewAttention
    this.needsMyReview = source.needsMyReview
    this.autoMergeEnabled = source.autoMergeEnabled
    this.autoMergeMethod = source.autoMergeMethod
    if (source.reactions !== undefined) this.reactions = source.reactions
    // A direct read does not ask about stacks; only an answer replaces one.
    if (source.stack !== undefined) this.stack = source.stack
    // Likewise checks; a new head makes the last answer someone else's.
    if (source.checksState !== undefined) this.checksState = source.checksState
    else if (!sameHead) this.checksState = undefined
    if (!sameHead) this.checks = undefined
    this.#described = true
    // A read that left the host before a write it has not yet answered would
    // otherwise put the write's outcome back the way it was.
    for (const show of this.#shownWhileWriting) show()
  }

  /** Take checks PR sync reports. Checks of another head say nothing about this one. */
  absorbChecks(summary: PrChecksSummary): void {
    if (summary.headSha !== this.headSha) return
    this.checksState = combinedChecksState(summary)
    this.checks = summary
  }

  /**
   * Read this pull request's checks, one by one, for a surface that shows
   * them on demand — a list row's checks popover. Asked when the popover
   * opens, not once per row, so a page of rows at rest costs the host
   * nothing. A summary already held for this head is the answer.
   */
  async loadChecks(): Promise<PrChecksSummary | undefined> {
    if (this.checks?.headSha === this.headSha) return this.checks
    const snapshot = await this.api.prChecks(await this.store.repository(), [this.number])
    this.checksLoadFailed = snapshot.loadFailed
    const summary = snapshot.checks.find((item) => item.number === this.number)?.summary
    if (summary) this.absorbChecks(summary)
    return this.checks
  }

  /** The host and context this project reads through. */
  private get api(): HostApi {
    return this.store.hostApi
  }

  private get ctx(): IpcContext {
    return this.store.hostContext
  }

  /** The exact revision to review, from what the host remembers. Reading it
   *  changes no local Git state. */
  async openReview(): Promise<Contracts.PrReviewTarget> {
    return this.api.prOpenReview(await this.ref())
  }

  /** This pull request as a per-PR call names it. */
  private ref(): Promise<Contracts.PrRef> {
    return this.store.ref(this.number)
  }

  /** Keyed by number alone: the store this belongs to is the project. */
  private get key(): string {
    return String(this.number)
  }

  /**
   * The parts of the Activity tab already held.
   *
   * Awaiting the loaders would flash every section's skeleton for a microtask
   * even when nothing needs fetching, so the view seeds from this and marks
   * only the misses as loading. A held answer may be older than the mirror's
   * window; the view re-reads anyway and replaces it when the answer lands.
   */
  cachedActivity(): CachedPrActivity {
    return {
      detail: this.store.mirrors.detail.fresh(this.key),
      commits: this.commits,
      reviewers: this.reviewers,
      reviewerCandidates: this.reviewerCandidates,
      comments: this.comments,
      changedFiles: this.changedFileStats,
    }
  }

  /** Where this device keeps the pull request: per host, project and number. */
  private get deviceKey(): string {
    return `pr-activity:${this.store.projectScope}:${this.number}`
  }

  /**
   * The parts of the Activity tab this device kept from an earlier load of the
   * app, put in the fields no read has filled yet. Answers only the parts it
   * put; a part a read already filled stays the read's. The kept detail is
   * taken only when no read of this load answered one and it is not older
   * than what is held. Read from the device once per load of the app.
   */
  restoreActivity(): Promise<KeptPrActivity> {
    this.#restored ??= prDeviceCache.read<KeptPrActivity>(this.store.serverId, this.deviceKey).then((kept) => {
      const restored: KeptPrActivity = {}
      if (!kept) return restored
      if (kept.detail && !this.#liveDetail && (!this.#described || kept.detail.updatedAt >= this.updatedAt)) {
        this.store.absorb(kept.detail)
        restored.detail = kept.detail
      }
      if (kept.commits && this.commits === undefined) restored.commits = this.commits = kept.commits
      if (kept.reviewers && this.reviewers === undefined) restored.reviewers = this.reviewers = kept.reviewers
      if (kept.comments && this.comments === undefined) restored.comments = this.comments = kept.comments
      if (kept.changedFiles && this.changedFileStats === undefined) restored.changedFiles = this.changedFileStats = kept.changedFiles
      return restored
    })
    return this.#restored
  }

  /** Keep what the reads of this load answered, once they settle. Only a pull
   *  request whose detail was read is kept: that is one somebody opened or
   *  rested on, not every row a list drew. */
  private keep(): void {
    if (this.#keepTimer) return
    this.#keepTimer = setTimeout(() => {
      this.#keepTimer = null
      if (!this.#liveDetail) return
      void prDeviceCache.write<KeptPrActivity>(this.store.serverId, this.deviceKey, {
        detail: this.#liveDetail,
        commits: $state.snapshot(this.commits),
        reviewers: $state.snapshot(this.reviewers),
        comments: $state.snapshot(this.comments),
        changedFiles: $state.snapshot(this.changedFileStats),
      })
    }, KEEP_DELAY_MS)
  }

  // --- Reads ---------------------------------------------------------------

  /**
   * Detail, commits and reviewers in one request.
   *
   * The response is spread across those three mirrors on arrival, so asking for
   * any of them afterwards costs nothing — and nothing has to consult the
   * overview to find out.
   */
  async loadOverview(opts: ReadOptions = {}): Promise<PullRequestOverview> {
    const overview = await this.store.mirrors.overview.read(
      this.key,
      !!opts.force,
      () => this.ref().then((ref) => this.api.prGetOverview(ref)),
    )
    if (!this.store.mirrors.overview.holds(this.key, overview)) return overview
    this.store.mirrors.detail.seed(this.key, overview.pullRequest)
    this.store.mirrors.commits.seed(this.key, overview.commits)
    this.store.mirrors.reviewers.seed(this.key, overview.reviewers)
    this.commits = overview.commits
    this.reviewers = overview.reviewers
    this.#liveDetail = overview.pullRequest
    this.store.absorb(overview.pullRequest)
    this.keep()
    return overview
  }

  async loadDetail(opts: ReadOptions = {}): Promise<PullRequest> {
    // Every detail response feeds the lookups, the same rule list responses
    // follow — no caller has to remember to index what it read.
    const detail = await this.store.mirrors.detail.read(
      this.key,
      !!opts.force,
      () => this.ref().then((ref) => this.api.prGetDetail(ref)),
    )
    if (!this.store.mirrors.detail.holds(this.key, detail)) return this
    this.#liveDetail = detail
    this.keep()
    return this.store.absorb(detail)
  }

  /**
   * Ask the code host for the current detail rather than trusting either cache.
   *
   * A merge uses the detail's head SHA as its concurrency token. Clearing only
   * this client's mirror can still reach the server's remembered answer, so a
   * pre-merge refresh must invalidate both layers before it reads again.
   */
  async refreshDetail(): Promise<PullRequest> {
    await this.store.refreshHost()
    return this.loadDetail({ force: true })
  }

  async loadCommits(opts: ReadOptions = {}): Promise<PrCommit[]> {
    const commits = await this.store.mirrors.commits.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prListCommits(ref)))
    if (this.store.mirrors.commits.holds(this.key, commits)) {
      this.commits = commits
      this.keep()
    }
    return commits
  }

  async loadStack(opts: ReadOptions = {}): Promise<PrStack | null> {
    const stack = await this.store.mirrors.stacks.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prGetStack(ref)))
    if (this.store.mirrors.stacks.holds(this.key, stack)) this.fullStack = stack
    return stack
  }

  async loadReviewers(opts: ReadOptions = {}): Promise<PrReviewer[]> {
    const reviewers = await this.store.mirrors.reviewers.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prListReviewers(ref)))
    if (this.store.mirrors.reviewers.holds(this.key, reviewers)) {
      this.reviewers = reviewers
      this.keep()
    }
    return reviewers
  }

  async loadReviewerCandidates(opts: ReadOptions = {}): Promise<PrReviewerCandidate[]> {
    const candidates = await this.store.mirrors.reviewerCandidates.read(
      this.key,
      !!opts.force,
      () => this.ref().then((ref) => this.api.prListReviewerCandidates(ref)),
    )
    if (this.store.mirrors.reviewerCandidates.holds(this.key, candidates)) this.reviewerCandidates = candidates
    return candidates
  }

  async loadThreads(opts: ReadOptions = {}): Promise<ReviewThread[]> {
    const threads = await this.store.mirrors.threads.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prListThreads(ref)))
    if (this.store.mirrors.threads.holds(this.key, threads)) this.threads = threads
    return threads
  }

  async loadComments(opts: ReadOptions = {}): Promise<PrConversationItem[]> {
    const comments = await this.store.mirrors.comments.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prListComments(ref)))
    if (this.store.mirrors.comments.holds(this.key, comments)) {
      this.comments = comments
      this.keep()
    }
    return comments
  }

  /** The change's lines by kind, once the changed files are read. Empty
   *  before then, and when the files do not add up to the listed totals. */
  get changeBreakdown(): ChangeBreakdownPart[] {
    return this.changedFileStats ? changeBreakdown(this.changedFileStats, this) : []
  }

  async loadChangedFiles(opts: ReadOptions = {}): Promise<ChangedFileStat[]> {
    const files = await this.store.mirrors.changedFiles.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prChangedFiles(ref)))
    if (this.store.mirrors.changedFiles.holds(this.key, files)) {
      this.changedFileStats = files
      this.keep()
    }
    return files
  }

  async loadInterdiff(pr: PrReviewContext, opts: ReadOptions = {}): Promise<PrInterdiffResult> {
    // A project call: the interdiff is read from the review's checkout.
    const ctx = detached(this.ctx)
    const target = detached(pr)
    return this.store.mirrors.interdiff.read(
      `${this.key}::${pr.headSha}::${pr.baseSha}`,
      !!opts.force,
      () => this.api.prInterdiff(ctx, target),
    )
  }

  /**
   * Start the Activity reads as soon as the user opens that tab. The surface
   * joins these reads through the same mirrors and owns errors.
   */
  prefetchActivity(): void {
    void this.loadOverview().catch(() => {})
    void this.loadComments().catch(() => {})
    void this.loadChangedFiles().catch(() => {})
    void this.loadThreads().catch(() => {})
    void this.store.loadViewer().catch(() => {})
  }

  async loadPendingWorkflowRuns(): Promise<PrPendingWorkflowRuns> {
    const runs = await this.api.prPendingWorkflowRuns(await this.ref())
    this.pendingWorkflowRuns = runs
    return runs
  }

  // --- Writes --------------------------------------------------------------

  /** Rewrite the title or body. */
  async update(patch: PullRequestUpdate): Promise<PullRequest> {
    // The session this project is read for, if any, is the one that edits it.
    const updated = await this.api.prUpdate(await this.ref(), patch, this.ctx.session.agentSessionId ?? undefined)
    return this.store.applyPullRequest(updated)
  }

  async requestReviewers(logins: string[]): Promise<PrReviewer[]> {
    const reviewers = await this.api.prRequestReviewers(await this.ref(), logins)
    this.store.mirrors.reviewers.seed(this.key, reviewers)
    this.reviewers = reviewers
    return reviewers
  }

  async removeRequestedReviewer(reviewerId: string, kind: 'user' | 'team' = 'user'): Promise<PrReviewer[]> {
    const reviewers = await this.api.prRemoveRequestedReviewer(await this.ref(), reviewerId, kind)
    this.store.mirrors.reviewers.seed(this.key, reviewers)
    this.reviewers = reviewers
    this.store.mirrors.reviewerCandidates.delete(this.key)
    return reviewers
  }

  /** The repository's labels. One answer per project, like the viewer: the
   *  host reads the same list whichever pull request asks, and only needs the
   *  number to check that this viewer may manage labels. */
  async loadLabelCandidates(): Promise<PrLabel[]> {
    return this.store.mirrors.labelCandidates.read(
      'labels',
      false,
      () => this.ref().then((ref) => this.api.prListLabelCandidates(ref)),
    )
  }

  async setLabels(names: string[]): Promise<PullRequest> {
    const detail = await this.api.prSetLabels(await this.ref(), [...names])
    // The host wrote a labeled/unlabeled row into the conversation; the next
    // read of it must go and look rather than answer from before the write.
    this.store.mirrors.comments.delete(this.key)
    return this.store.applyPullRequest(detail)
  }

  /**
   * Show a write's outcome at once, on this pull request's own fields, and take
   * it back if the host refuses — unless something else has written those
   * fields since, in which case the newer value wins.
   *
   * Field by field, not a copied object: the fields are `$state` accessors, so
   * a spread of this instance holds none of them.
   *
   * A write the host accepts without describing the result keeps what it
   * showed; the next read replaces it.
   */
  async #writeOptimistically(
    show: () => void,
    stillShown: () => boolean,
    restore: () => void,
    write: () => Promise<Contracts.PullRequest | undefined>,
  ): Promise<PullRequest> {
    show()
    this.#shownWhileWriting.add(show)
    let source: Contracts.PullRequest | undefined
    try {
      source = await write()
    } catch (error) {
      if (stillShown()) restore()
      throw error
    } finally {
      this.#shownWhileWriting.delete(show)
    }
    return source ? this.store.applyPullRequest(source) : this
  }

  /** Close, reopen, mark ready, or return to draft. */
  async updateLifecycle(
    action: PrStateAction,
    expectedHeadSha: string,
  ): Promise<PullRequest> {
    const before = { state: this.state, draft: this.draft }
    const state = action === 'close' ? 'closed' : action === 'reopen' ? 'open' : this.state
    const draft = action === 'ready' ? false : action === 'draft' ? true : this.draft
    return this.#writeOptimistically(
      () => {
        this.state = state
        this.draft = draft
      },
      () => this.state === state && this.draft === draft,
      () => {
        this.state = before.state
        this.draft = before.draft
      },
      async () => this.api.prUpdateLifecycle(await this.ref(), action, expectedHeadSha),
    )
  }

  /**
   * Merge: show the pull request merged at once, and index whatever the host
   * says it became. A refusal — thrown, or answered with `merged: false` —
   * takes the merged state back and rejects with the host's reason.
   *
   * The head this client last saw is the concurrency token, so it is read here
   * rather than passed in: a caller holding an older copy than the index would
   * otherwise send a head the user never actually looked at.
   */
  async merge(method: MergeMethod): Promise<PullRequest> {
    const expectedHeadSha = this.headSha
    if (!expectedHeadSha) throw new Error('The pull request is not loaded.')
    const before = this.state
    return this.#writeOptimistically(
      () => {
        this.state = 'merged'
      },
      () => this.state === 'merged',
      () => {
        this.state = before
      },
      async () => {
        const result = await this.api.prMerge(await this.ref(), method, expectedHeadSha)
        if (!result.merged) throw new Error(result.message ?? 'The code host refused the merge.')
        return result.detail
      },
    )
  }

  /** Ask the host to merge with `method` once its requirements pass. The head
   *  this client last saw is the concurrency token, as for `merge`. */
  async enableAutoMerge(method: MergeMethod): Promise<PullRequest> {
    const expectedHeadSha = this.headSha
    if (!expectedHeadSha) throw new Error('The pull request is not loaded.')
    return this.#setAutoMerge(method, async () =>
      this.api.prEnableAutoMerge(await this.ref(), method, expectedHeadSha))
  }

  async disableAutoMerge(stackNumber?: number): Promise<PullRequest> {
    return this.#setAutoMerge(undefined, async () => {
      const ref = await this.ref()
      return stackNumber === undefined ? this.api.prDisableAutoMerge(ref) : this.api.prDisableStackAutoMerge(ref, stackNumber)
    })
  }

  #setAutoMerge(
    method: MergeMethod | undefined,
    write: () => Promise<Contracts.PullRequest>,
  ): Promise<PullRequest> {
    const before = { enabled: this.autoMergeEnabled, method: this.autoMergeMethod }
    const enabled = method !== undefined
    return this.#writeOptimistically(
      () => {
        this.autoMergeEnabled = enabled
        this.autoMergeMethod = method
      },
      () => this.autoMergeEnabled === enabled && this.autoMergeMethod === method,
      () => {
        this.autoMergeEnabled = before.enabled
        this.autoMergeMethod = before.method
      },
      write,
    )
  }

  /** Bring the base into the head on the host. Nothing is shown before the
   *  host answers: the new head and its merge state are the host's to say. */
  async updateBranch(): Promise<PullRequest> {
    const expectedHeadSha = this.headSha
    if (!expectedHeadSha) throw new Error('The pull request is not loaded.')
    const updated = await this.api.prUpdateBranch(await this.ref(), expectedHeadSha)
    return this.store.applyPullRequest(updated)
  }

  /** Open a pull request that reverses this merged one. */
  async revert(): Promise<PrRevertResult> {
    return this.api.prRevert(await this.ref())
  }

  /**
   * Merge this pull request and every open layer below it in its stack. The
   * host answers with each layer it touched; the stack and this detail are
   * read again whatever the answer, so a refusal because the stack moved
   * shows the stack as it is now.
   */
  async mergeStack(request: Omit<PrStackMergeRequest, 'number' | 'repo'>, auto = false): Promise<PrStackMergeResult> {
    try {
      const input = { ...request, ...(await this.ref()) }
      const result = auto ? await this.api.prEnableStackAutoMerge(input) : await this.api.prMergeStack(input)
      for (const pullRequest of result.pullRequests) this.store.applyPullRequest(pullRequest)
      return result
    } finally {
      void this.loadStack({ force: true }).catch(() => {})
      void this.refreshDetail().catch(() => {})
    }
  }

  /** Let the waiting workflow runs start, for the head the viewer saw them on. */
  async approveWorkflowRuns(expectedHeadSha: string): Promise<number> {
    try {
      const result = await this.api.prApproveWorkflowRuns(await this.ref(), expectedHeadSha)
      return result.approved
    } finally {
      void this.loadPendingWorkflowRuns().catch(() => {})
    }
  }

  /**
   * Reply to a review thread.
   *
   * The threads mirror is dropped rather than patched: the reply's position in
   * its thread, and whether posting it resolved the thread, are the host's to
   * say. Callers re-read through `loadThreads`.
   */
  async replyToThread(threadId: string, body: string): Promise<ReviewComment> {
    const comment = await this.api.prReplyThread(await this.ref(), threadId, body)
    this.store.mirrors.threads.delete(this.key)
    return comment
  }

  async setThreadResolved(threadId: string, resolved: boolean): Promise<void> {
    const ref = await this.ref()
    if (resolved) await this.api.prResolveThread(ref, threadId)
    else await this.api.prUnresolveThread(ref, threadId)
    this.store.mirrors.threads.delete(this.key)
  }

  /** Post a conversation comment. The comment list is dropped rather than
   *  extended: the host copy is the one that survives a reload. */
  async addComment(body: string): Promise<void> {
    await this.api.prAddIssueComment(await this.ref(), body)
    this.store.mirrors.comments.delete(this.key)
  }

  async deleteComment(commentId: string): Promise<void> {
    await this.api.prDeleteIssueComment(await this.ref(), commentId)
    this.store.mirrors.comments.delete(this.key)
  }

  /** Submit a draft review. Its body joins the conversation and its comments
   *  become threads, so both mirrors are dropped. */
  async submitReview(review: DraftReview): Promise<void> {
    // The project's checkout keeps the review checkpoint the next interdiff starts from.
    await this.api.prSubmitReview(await this.ref(), review, detached(this.ctx))
    this.store.mirrors.threads.delete(this.key)
    this.store.mirrors.comments.delete(this.key)
  }
}
