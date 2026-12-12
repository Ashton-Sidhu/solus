import type { ChangedFileStat } from '@solus/contracts/types'
import type { NumberedPrChecksSummary } from '@solus/contracts/checks-rpc-types'
import type { PrChecksSummary } from '@solus/contracts/checks-types'
import type * as Contracts from '@solus/contracts/providers'
import type {
  PrCommit,
  PrConversationItem,
  PrReviewer,
  PrStack,
  PullRequestOverview,
  RepoRef,
  ReviewThread,
} from '@solus/contracts/providers'
import type { Provider, PullRequestOverviewPage } from '../providers/types'
import { CachedField } from './cached-field'

const DETAIL_TTL_MS = 15_000
const ACTIVITY_TTL_MS = 15_000
const FILE_STATS_TTL_MS = 60_000

interface OverviewPage {
  overview: PullRequestOverview
  continuation?: { load: () => Promise<PrCommit[]>; field: CachedField<PrCommit[]> }
}

export type PullRequestRead =
  | { kind: 'pull-request'; pullRequest: Contracts.PullRequest }
  | { kind: 'checks'; pullRequest: Contracts.PullRequest; summary: PrChecksSummary }
  | { kind: 'remarks'; pullRequest: Contracts.PullRequest; conversation: PrConversationItem[]; threads: ReviewThread[] }

function newerPullRequest(previous: Contracts.PullRequest | undefined, next: Contracts.PullRequest): Contracts.PullRequest {
  return previous && Date.parse(previous.updatedAt) > Date.parse(next.updatedAt) ? previous : next
}

export function withBranchRules(row: Contracts.PullRequest, held: Contracts.PullRequest | undefined): Contracts.PullRequest {
  if (row.requiredApprovingReviewCount !== undefined || held?.requiredApprovingReviewCount === undefined || held.baseRef !== row.baseRef) return row
  const capabilities = { ...row.capabilities, mergeMethods: held.capabilities.mergeMethods }
  delete capabilities.defaultMergeMethod
  if (held.capabilities.defaultMergeMethod) capabilities.defaultMergeMethod = held.capabilities.defaultMergeMethod
  const merged: Contracts.PullRequest = { ...row, capabilities, requiredApprovingReviewCount: held.requiredApprovingReviewCount }
  if (row.viewerApproval === undefined && row.headSha === held.headSha && row.viewer === held.viewer && row.updatedAt === held.updatedAt) {
    merged.viewerApproval = held.viewerApproval
  }
  if (row.reactions === undefined && held.reactions) merged.reactions = held.reactions
  return merged
}

export class PullRequest {
  private readonly pullRequestField = new CachedField<Contracts.PullRequest>(DETAIL_TTL_MS, newerPullRequest)
  private readonly threadsField = new CachedField<ReviewThread[]>(ACTIVITY_TTL_MS)
  private readonly commentsField = new CachedField<PrConversationItem[]>(ACTIVITY_TTL_MS)
  private readonly overviewPage = new CachedField<OverviewPage>(DETAIL_TTL_MS)
  private readonly reviewersField = new CachedField<PrReviewer[]>(ACTIVITY_TTL_MS)
  private readonly stackField = new CachedField<PrStack | null>(ACTIVITY_TTL_MS)
  private readonly changedFilesField = new CachedField<ChangedFileStat[]>(FILE_STATS_TTL_MS)
  private changedFilesSha: string | null = null
  private checksSummary: NumberedPrChecksSummary | null = null

  constructor(
    readonly repo: RepoRef,
    readonly number: number,
    private readonly provider: Provider,
    private readonly onRead: (read: PullRequestRead) => void = () => {},
  ) {}

  private overviewFlight: Promise<OverviewPage> | null = null
  private detailReadAt = 0

  private loadOverview(): Promise<OverviewPage> {
    const review = this.provider.review
    this.overviewFlight ??= (review.getPullRequestOverviewPage?.(this.repo, this.number)
      ?? review.getPullRequestOverview(this.repo, this.number))
      .then((overview: PullRequestOverviewPage) => {
        this.pullRequestField.seed(overview.pullRequest)
        this.detailReadAt = Date.now()
        this.reviewersField.seed(overview.reviewers)
        this.onRead({ kind: 'pull-request', pullRequest: overview.pullRequest })
        return this.overviewPage.seed({
          overview,
          ...(overview.completeCommits && {
            continuation: { load: overview.completeCommits, field: new CachedField<PrCommit[]>(ACTIVITY_TTL_MS) }
          })
        })
      })
      .finally(() => { this.overviewFlight = null })
    return this.overviewFlight
  }

  private async load(): Promise<Contracts.PullRequest> {
    return (await this.loadOverview()).overview.pullRequest
  }

  async read(): Promise<Contracts.PullRequest> {
    return this.pullRequestField.read(() => this.load())
  }

  async readFresh(): Promise<Contracts.PullRequest> {
    return this.pullRequestField.read(() => this.load(), { force: true })
  }

  lastRead(): Contracts.PullRequest | undefined {
    return this.pullRequestField.peek()
  }

  recentDetail(maxAgeMs: number): Promise<Contracts.PullRequest> | null {
    if (this.overviewFlight) return this.overviewFlight.then(({ overview }) => overview.pullRequest)
    const held = this.pullRequestField.peek()
    return held && Date.now() - this.detailReadAt < maxAgeMs ? Promise.resolve(held) : null
  }

  seed(detail: Contracts.PullRequest): void {
    const held = this.pullRequestField.seed(withBranchRules(detail, this.pullRequestField.peek()))
    if (held.requiredApprovingReviewCount === undefined || held.viewerApproval === undefined) this.pullRequestField.clear()
    this.onRead({ kind: 'pull-request', pullRequest: detail })
  }

  async overview(options?: { includeCommits?: boolean }): Promise<PullRequestOverview> {
    const [pullRequest, commits, reviewers] = await Promise.all([
      this.read(),
      options?.includeCommits === false ? [] : this.commits(),
      this.reviewers(),
    ])
    return { pullRequest, commits, reviewers }
  }

  async threads(opts: { force?: boolean } = {}): Promise<ReviewThread[]> {
    return this.threadsField.read(async () => {
      const threads = await this.provider.review.listReviewThreads(this.repo, this.number)
      this.hearRemarks(this.commentsField.fresh(), threads)
      return threads
    }, opts)
  }

  async comments(opts: { force?: boolean } = {}): Promise<PrConversationItem[]> {
    return this.commentsField.read(async () => {
      const conversation = await this.provider.review.listComments(this.repo, this.number)
      this.hearRemarks(conversation, this.threadsField.fresh())
      return conversation
    }, opts)
  }

  private hearRemarks(conversation: PrConversationItem[] | undefined, threads: ReviewThread[] | undefined): void {
    const pullRequest = this.lastRead()
    if (pullRequest && conversation && threads) this.onRead({ kind: 'remarks', pullRequest, conversation, threads })
  }

  async commits(): Promise<PrCommit[]> {
    const { overview, continuation } = await this.overviewPage.read(() => this.loadOverview())
    return continuation ? continuation.field.read(continuation.load) : overview.commits
  }

  async stack(): Promise<PrStack | null> {
    return this.stackField.read(() => this.provider.review.getPullRequestStack(this.repo, this.number))
  }

  async reviewers(): Promise<PrReviewer[]> {
    return this.reviewersField.read(async () => (await this.loadOverview()).overview.reviewers)
  }

  async changedFiles(atHeadSha?: string): Promise<ChangedFileStat[]> {
    const staleRevision = atHeadSha !== undefined
      && this.changedFilesSha !== null
      && this.changedFilesSha !== atHeadSha
    const stats = await this.changedFilesField.read(
      () => this.provider.review.listPullRequestFileStats(this.repo, this.number),
      { force: staleRevision },
    )
    if (atHeadSha !== undefined) this.changedFilesSha = atHeadSha
    return stats
  }

  checks(): NumberedPrChecksSummary | null {
    return this.checksSummary
  }

  absorbChecks(summary: NumberedPrChecksSummary): void {
    this.checksSummary = summary
    const pullRequest = this.lastRead()
    if (pullRequest) this.onRead({ kind: 'checks', pullRequest, summary: summary.summary })
  }

  forget(): void {
    this.detailReadAt = 0
    this.pullRequestField.clear()
    this.threadsField.clear()
    this.commentsField.clear()
    this.overviewPage.clear()
    this.reviewersField.clear()
    this.changedFilesField.clear()
    this.changedFilesSha = null
  }
}
