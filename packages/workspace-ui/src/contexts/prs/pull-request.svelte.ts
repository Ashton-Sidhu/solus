








import { requestPrListStat } from '@solus/client-core/pr-list-stats'
import { changeBreakdown, type ChangeBreakdownPart } from '@solus/client-core/change-breakdown'
import type { HostApi } from '@solus/client-core/host-api'
import { combinedChecksState, type PrChecksState, type PrChecksSummary } from '@solus/contracts/checks-types'
import type * as Contracts from '@solus/contracts/providers'
import type { PrArtifact, PrArtifactContent } from '@solus/contracts/pr-artifacts'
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
import { hosts } from '../hosts/hosts.svelte'
import { detached, type ProjectPrs } from './project-prs.svelte'
import { PrViewedFiles } from './pr-viewed-files.svelte'
import { prDeviceCache } from './pr-device-cache'

export interface CachedPrActivity {
  detail?: Contracts.PullRequest
  commits?: PrCommit[]
  reviewers?: PrReviewer[]
  reviewerCandidates?: PrReviewerCandidate[]
  comments?: PrConversationItem[]
  changedFiles?: ChangedFileStat[]
}

type KeptPrActivity = Omit<CachedPrActivity, 'reviewerCandidates'>

const KEEP_DELAY_MS = 1_000

type ReadOptions = { force?: boolean }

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
  listSummary = $state(false)
  listStat = $state.raw<Contracts.PrListStat>()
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
  reviewStatus = $state<Contracts.PullRequest['reviewStatus']>()
  viewer = $state<string>()
  viewerApproval = $state<Contracts.PullRequest['viewerApproval']>()
  mergeQueue = $state<Contracts.PullRequest['mergeQueue']>()
  autoMergeEnabled = $state<boolean>()
  autoMergeMethod = $state<Contracts.PrMergeMethod>()
  reactions = $state<Contracts.PullRequest['reactions']>()
  stack = $state<Contracts.PrStackMembership | null>()
  checksState = $state<PrChecksState>()
  checks = $state<PrChecksSummary>()
  checksLoadFailed = $state(false)
  fullStack = $state<PrStack | null>()
  reviewers = $state<PrReviewer[]>()
  reviewerCandidates = $state<PrReviewerCandidate[]>()
  commits = $state<PrCommit[]>()
  comments = $state<PrConversationItem[]>()
  threads = $state<ReviewThread[]>()
  changedFileStats = $state<ChangedFileStat[]>()
  pendingWorkflowRuns = $state<PrPendingWorkflowRuns>()
  artifacts = $state<PrArtifact[]>()

  #described = $state(false)

  readonly #shownWhileWriting = new Set<() => void>()

  #liveDetail: Contracts.PullRequest | undefined
  #restored: Promise<KeptPrActivity> | null = null
  #keepTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly store: ProjectPrs,
    readonly number: number,
  ) {}

  #viewedFiles: PrViewedFiles | null = null

  get viewedFiles(): PrViewedFiles {
    this.#viewedFiles ??= new PrViewedFiles({
      read: async () => this.api.prViewedFiles(await this.ref()),
      write: async (changes) => this.api.prSetFilesViewed(await this.ref(), changes),
    })
    return this.#viewedFiles
  }

  get canWriteGit(): boolean {
    return hosts.get(this.store.serverId)?.me.may('host.git.write') ?? false
  }

  get isDescribed(): boolean {
    return this.#described
  }

  private applyReviewActions(source: Contracts.PullRequest, sameHead: boolean): void {
    if (source.viewerApproval !== undefined || !sameHead || source.viewer !== this.viewer) this.viewerApproval = source.viewerApproval
    if (source.reviewStatus !== undefined || !sameHead || this.baseRef !== source.baseRef) this.reviewStatus = source.reviewStatus
    this.viewer = source.viewer
    if (source.mergeQueue !== undefined || !sameHead || this.baseRef !== source.baseRef) this.mergeQueue = source.mergeQueue
  }

  private applyListFields(source: Contracts.PullRequest, sameHead: boolean): void {
    const sameDiff = sameHead && this.baseSha === source.baseSha
    if (!source.listSummary) this.body = source.body
    if (!source.listSummary || !sameDiff) {
      this.listStat = undefined
      this.additions = source.additions
      this.deletions = source.deletions
      this.changedFiles = source.changedFiles
    }
    this.listSummary = !!source.listSummary && (this.listSummary || !sameDiff || source.updatedAt !== this.updatedAt)
  }

  apply(source: Contracts.PullRequest): void {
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
    this.applyReviewActions(source, sameHead)
    this.url = source.url
    this.title = source.title
    this.applyListFields(source, sameHead)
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
    if (source.stack !== undefined) this.stack = source.stack
    if (source.checksState !== undefined) this.checksState = source.checksState
    else if (!sameHead) this.checksState = this.hasCurrentChecks && this.checks ? combinedChecksState(this.checks) : undefined
    this.#described = true
    for (const show of this.#shownWhileWriting) show()
  }

  private get hasCurrentChecks(): boolean {
    return this.checks?.headSha === this.headSha
  }

  absorbChecks(summary: PrChecksSummary): void {
    this.checks = summary
    this.checksLoadFailed = false
    if (this.hasCurrentChecks) this.checksState = combinedChecksState(summary)
  }

  async loadListStat(): Promise<void> {
    if (!this.listSummary || this.listStat || this.changedFiles !== null) return
    const api = this.api
    const row = await requestPrListStat(api, this.baseRepo, this)
    if (row && this.api === api && this.listSummary && row.headSha === this.headSha && row.baseSha === this.baseSha) {
      this.listStat = row
    }
  }

  async loadChecks(): Promise<void> {
    if (!this.hasCurrentChecks) await this.store.loadChecks([this.number])
  }

  private get api(): HostApi {
    return this.store.hostApi
  }

  private get ctx(): IpcContext {
    return this.store.hostContext
  }

  async openReview(): Promise<Contracts.PrReviewTarget> {
    return this.api.prOpenReview(await this.ref())
  }

  private ref(): Promise<Contracts.PrRef> {
    return this.store.ref(this.number)
  }

  private get key(): string {
    return String(this.number)
  }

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

  private get deviceKey(): string {
    return `pr-activity:${this.store.projectScope}:${this.number}`
  }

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
    const ctx = detached(this.ctx)
    const target = detached(pr)
    return this.store.mirrors.interdiff.read(
      `${this.key}::${pr.headSha}::${pr.baseSha}`,
      !!opts.force,
      () => this.api.prInterdiff(ctx, target),
    )
  }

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


  async update(patch: PullRequestUpdate): Promise<PullRequest> {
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

  async loadLabelCandidates(): Promise<PrLabel[]> {
    return this.store.mirrors.labelCandidates.read(
      'labels',
      false,
      () => this.ref().then((ref) => this.api.prListLabelCandidates(ref)),
    )
  }

  async setLabels(names: string[]): Promise<PullRequest> {
    const detail = await this.api.prSetLabels(await this.ref(), [...names])
    this.store.mirrors.comments.delete(this.key)
    return this.store.applyPullRequest(detail)
  }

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

  async setMergeQueue(action: 'enqueue' | 'dequeue'): Promise<PullRequest> {
    const headSha = this.headSha
    const updated = await this.api.prSetMergeQueue(await this.ref(), action, headSha)
    return this.store.applyPullRequest(updated)
  }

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

  async updateBranch(): Promise<PullRequest> {
    const expectedHeadSha = this.headSha
    if (!expectedHeadSha) throw new Error('The pull request is not loaded.')
    const updated = await this.api.prUpdateBranch(await this.ref(), expectedHeadSha)
    return this.store.applyPullRequest(updated)
  }

  async revert(): Promise<PrRevertResult> {
    return this.api.prRevert(await this.ref())
  }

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

  async approveWorkflowRuns(expectedHeadSha: string): Promise<number> {
    try {
      const result = await this.api.prApproveWorkflowRuns(await this.ref(), expectedHeadSha)
      return result.approved
    } finally {
      void this.loadPendingWorkflowRuns().catch(() => {})
    }
  }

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

  async addComment(body: string): Promise<void> {
    await this.api.prAddIssueComment(await this.ref(), body)
    this.store.mirrors.comments.delete(this.key)
  }

  async deleteComment(commentId: string): Promise<void> {
    await this.api.prDeleteIssueComment(await this.ref(), commentId)
    this.store.mirrors.comments.delete(this.key)
  }

  async loadArtifacts(opts: ReadOptions = {}): Promise<PrArtifact[]> {
    const artifacts = await this.store.mirrors.artifacts.read(this.key, !!opts.force, () => this.ref().then((ref) => this.api.prListArtifacts(ref)))
    if (this.store.mirrors.artifacts.holds(this.key, artifacts)) this.artifacts = artifacts
    return artifacts
  }

  readArtifact(artifact: PrArtifact): Promise<PrArtifactContent> {
    return this.store.mirrors.artifactContents.read(
      `${this.key}:${artifact.number}:${artifact.updatedAt}`, false,
      () => this.ref().then((ref) => this.api.prReadArtifact(ref, artifact.number)),
    )
  }

  async deleteArtifact(name: string): Promise<void> {
    await this.api.prDeleteArtifact(await this.ref(), name)
    this.store.mirrors.artifacts.delete(this.key)
  }

  async submitReview(review: DraftReview): Promise<void> {
    await this.api.prSubmitReview(await this.ref(), review, detached(this.ctx))
    if (this.headSha === review.commitId && this.viewerApproval && review.event !== 'COMMENT') {
      this.viewerApproval = review.event === 'APPROVE' ? 'approved' : 'available'
    }
    void this.loadDetail({ force: true }).catch(() => {})
    this.store.mirrors.threads.delete(this.key)
    this.store.mirrors.comments.delete(this.key)
  }
}
