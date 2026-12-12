




import type { HostApi } from '@solus/client-core/host-api'
import { hostKey } from '@solus/client-core/host-key'
import type { GitPullRequestStep } from '@solus/contracts/git-types'
import type * as Contracts from '@solus/contracts/providers'
import type { PrFilter, PrListPage, PrProjectCursor, PrProjectListing } from '@solus/contracts/providers'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import { repositoryKeyOf } from '@solus/contracts/repository-key'
import { projectScopeOf, worktreeProjectRoot, type IpcContext } from '@solus/contracts/types'
import { SvelteMap } from 'svelte/reactivity'
import { prSurfaceError, prUnavailable, type PrSurfaceError } from '../../components/prs/lib/pr-surface-error'
import { PrMirrors } from './pr-mirror'
import { PullRequest } from './pull-request.svelte'
import { repositoryOfScope } from './linked-pr'

export function detached<T>(value: T): T {
  return structuredClone($state.snapshot(value)) as T
}

export function repositoryOfContext(api: HostApi, ctx: IpcContext): Promise<Contracts.RepoRef> {
  const named = repositoryOfScope(projectScopeOf(ctx.session))
  return named ? Promise.resolve(named) : api.prRepository(detached(ctx))
}

export function projectPrsKey(serverId: string, ctx: IpcContext): string {
  return hostKey(serverId, worktreeProjectRoot(projectScopeOf(ctx.session)))
}

export interface PrQuery {
  page?: number
  cursor?: string
  force?: boolean
}

export class ProjectPrs {
  items = $state<Contracts.PullRequest[]>([])

  readonly prs = new SvelteMap<number, PullRequest>()


  filter = $state<PrFilter>({ state: 'open' })
  nextPage = $state(1)
  nextCursor = $state<string | null>(null)
  hasMore = $state(false)
  loaded = $state(false)
  loading = $state(false)
  loadingMore = $state(false)
  error = $state<PrSurfaceError | null>(null)

  readonly mirrors = new PrMirrors()

  repositoryKey: string | null = null

  #repository: Promise<Contracts.RepoRef> | null = null

  private revision = 0
  private listingToken = 0
  private listingRevision = 0

  constructor(
    private api: HostApi,
    readonly serverId: string,
    private ctx: IpcContext,
    readonly projectScope: string,
  ) {}

  reachThrough(api: HostApi, ctx: IpcContext): void {
    this.api = api
    this.ctx = ctx
  }

  get key(): string {
    return hostKey(this.serverId, this.projectScope)
  }


  prFor(number: number): PullRequest | null {
    const pr = this.prs.get(number)
    return pr?.isDescribed ? pr : null
  }

  prForCheckout(prUrl: string | null | undefined): PullRequest | null {
    const hostAnswer = prUrl ? parseGitHubPullRequestUrl(prUrl) : null
    return hostAnswer && repositoryKeyOf(hostAnswer.baseRepo) === this.repositoryKey ? this.prFor(hostAnswer.number) : null
  }

  get openPrs(): PullRequest[] {
    return [...this.prs.values()]
      .filter((pr) => pr.isDescribed && pr.state === 'open')
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  }

  get(number: number): PullRequest {
    const existing = this.prs.get(number)
    if (existing) return existing
    const created = new PullRequest(this, number)
    this.prs.set(number, created)
    return created
  }

  repository(): Promise<Contracts.RepoRef> {
    if (!this.#repository) {
      const named = repositoryOfScope(this.projectScope)
      this.#repository = named
        ? Promise.resolve(named)
        : this.api.prRepository(detached(this.ctx)).catch((error: unknown) => {
            this.#repository = null
            throw error
          })
    }
    return this.#repository
  }

  get checkoutContext(): IpcContext | undefined {
    return repositoryOfScope(this.projectScope) ? undefined : this.ctx
  }

  async ref(number: number): Promise<Contracts.PrRef> {
    return { repo: await this.repository(), number }
  }

  get hostApi(): HostApi {
    return this.api
  }

  get hostContext(): IpcContext {
    return this.ctx
  }


  absorb(source: Contracts.PullRequest): PullRequest {
    this.repositoryKey ??= repositoryKeyOf(source.baseRepo)
    const pr = this.get(source.number)
    pr.apply(source)
    return pr
  }

  absorbCreated(step: GitPullRequestStep): void {
    if (step.status === 'skipped') return
    if (step.pullRequest) {
      this.absorb(step.pullRequest)
      return
    }
    if (step.number === null) return
    void this.get(step.number).loadDetail({ force: true }).catch(() => {})
  }

  forget(number: number): void {
    this.prs.delete(number)
  }

  applyPullRequest(source: Contracts.PullRequest): PullRequest {
    this.revision++
    this.mirrors.list.invalidatePending()
    this.mirrors.overview.delete(String(source.number))
    const pr = this.absorb(source)
    this.mirrors.detail.seed(String(source.number), source)
    const patch = (items: Contracts.PullRequest[] | undefined): void => {
      const item = items?.find((candidate) => candidate.number === source.number)
      if (!item) return
      item.title = source.title
      item.body = source.body
      item.state = source.state
      item.draft = source.draft
      item.updatedAt = source.updatedAt
      item.headSha = source.headSha
      item.labels = source.labels
      if (source.mergeQueue !== undefined) item.mergeQueue = source.mergeQueue
    }
    for (const page of this.mirrors.list.values('')) patch(page.items)
    patch(this.items)
    return pr
  }

  absorbSynced(source: Contracts.PullRequest): void {
    const held = this.prs.get(source.number)
    if (held?.isDescribed && Date.parse(held.updatedAt) > Date.parse(source.updatedAt)) return
    const key = String(source.number)
    this.mirrors.overview.delete(key)
    this.mirrors.detail.delete(key)
    const pr = this.absorb(source)
    if (!this.loaded || this.items.some((item) => item.number === source.number)) return
    const { state = 'open', query, author, head } = this.filter
    if (query || author || head) return
    const shown = state === 'all' || (state === 'open' ? source.state === 'open' : source.state !== 'open')
    if (shown) this.items.unshift(pr)
  }


  async loadMore(): Promise<void> {
    if (!this.hasMore || this.loadingMore || !this.nextCursor) return
    const filter = structuredClone($state.snapshot(this.filter))
    const page = this.nextPage
    const cursor = this.nextCursor
    const startedAt = this.listKey(filter)

    this.loading = true
    this.loadingMore = true
    try {
      const result = await this.query(filter, { page, cursor })
      if (!this.mirrors.list.holds(this.listKey(filter, page), result)) return
      if (this.listKey(this.filter) !== startedAt || this.nextPage !== page) return

      this.acceptPage(result, true)
    } catch (error) {
      this.error = prSurfaceError(error)
    } finally {
      this.loading = false
      this.loadingMore = false
    }
  }

  beginMore(): PrProjectCursor | null {
    if (!this.hasMore || this.loadingMore || !this.nextCursor) return null
    this.loading = true
    this.loadingMore = true
    return { projectRoot: this.projectScope, page: this.nextPage, cursor: this.nextCursor }
  }

  acceptMore(from: PrProjectCursor, filter: PrFilter, listing: PrProjectListing): void {
    if (this.listKey(this.filter) !== this.listKey(filter) || this.nextPage !== from.page) return
    if (!('page' in listing)) {
      this.error = 'unavailable' in listing ? prUnavailable(listing.unavailable) : prSurfaceError(listing.error)
      return
    }
    this.mirrors.list.seed(this.listKey(filter, from.page), listing.page)
    this.absorbListed(listing.page)
    this.acceptPage(listing.page, true)
  }

  failMore(error: Parameters<typeof prSurfaceError>[0]): void {
    this.error = prSurfaceError(error)
  }

  endMore(): void {
    this.loading = false
    this.loadingMore = false
  }

  beginListing(filter: PrFilter): number {
    this.filter = structuredClone(filter)
    this.loading = true
    this.loadingMore = false
    this.error = null
    this.listingRevision = this.revision
    return ++this.listingToken
  }

  acceptListing(token: number, filter: PrFilter, listing: PrProjectListing): void {
    if (token !== this.listingToken || this.listKey(this.filter) !== this.listKey(filter)) return
    if (this.revision !== this.listingRevision) return
    if ('unavailable' in listing) {
      this.error = prUnavailable(listing.unavailable)
      return
    }
    if ('error' in listing) {
      this.error = prSurfaceError(listing.error)
      return
    }
    const key = this.listKey(filter)
    this.mirrors.list.seed(key, listing.page)
    this.absorbListed(listing.page)
    this.acceptPage(listing.page, false)
  }

  failListing(token: number, error: Parameters<typeof prSurfaceError>[0]): void {
    if (token === this.listingToken) this.error = prSurfaceError(error)
  }

  endListing(token: number): void {
    if (token === this.listingToken) this.loading = false
  }

  holdsFreshListing(filter: PrFilter): boolean {
    const key = this.listKey(filter)
    return this.loaded && !this.error && this.listKey(this.filter) === key && this.mirrors.list.fresh(key) !== undefined
  }

  async forgetListing(filter: PrFilter): Promise<void> {
    const key = this.listKey(filter)
    this.mirrors.list.deleteByPrefix(key.slice(0, key.lastIndexOf('::') + 2))
    await this.refreshHost()
  }

  showCached(items: Contracts.PullRequest[]): void {
    if (this.loaded || this.items.length > 0) return
    this.items = items
  }

  private acceptPage(result: PrListPage, appending: boolean): void {
    const items = result.items.map((item) => this.get(item.number))
    if (appending) {
      const known = new Set(this.items.map((item) => item.number))
      for (const item of items) if (!known.has(item.number)) this.items.push(item)
    } else {
      this.items = items
      this.loaded = true
    }
    this.hasMore = result.hasMore
    this.nextPage = result.page + 1
    this.nextCursor = result.cursor ?? null
  }

  async query(filter: PrFilter, opts: PrQuery = {}): Promise<PrListPage> {
    const ctx = detached(this.ctx)
    const safeFilter = structuredClone(filter)
    const page = opts.page ?? 1
    const key = this.listKey(safeFilter, page)
    const result = await this.mirrors.list.read(key, !!opts.force, () => this.api.prList(ctx, safeFilter, page, opts.cursor))
    if (this.mirrors.list.holds(key, result)) this.absorbListed(result)
    return result
  }

  private absorbListed(result: PrListPage): void {
    for (const item of result.items.toReversed()) this.absorb(item)
  }

  async loadChecks(numbers: readonly number[]): Promise<void> {
    const snapshot = await this.api.prChecks(await this.repository(), [...numbers])
    for (const { number, summary } of snapshot.checks) this.get(number).absorbChecks(summary)
    for (const number of numbers) this.get(number).checksLoadFailed = snapshot.loadFailed
  }

  async loadViewer(): Promise<Contracts.ProviderViewer> {
    const ctx = detached(this.ctx)
    return this.mirrors.viewer.read('viewer', false, () => this.api.providerViewer(ctx))
  }

  async refreshHost(): Promise<void> {
    try {
      await this.api.prRefresh(await this.repository())
    } catch {
    }
  }

  private listKey(filter: PrFilter, page = 1): string {
    return `${filter.state ?? 'open'}::${filter.author ?? ''}::${filter.head ?? ''}::${filter.query?.trim() ?? ''}::${page}`
  }
}
