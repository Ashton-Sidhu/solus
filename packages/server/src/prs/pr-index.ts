import type { NumberedPrChecksSummary } from '@solus/contracts/checks-rpc-types'
import type * as Contracts from '@solus/contracts/providers'
import type { PrFilter, PrListPage, RepoRef } from '@solus/contracts/providers'
import type { PrPageRequest, PriorityNumbers, Provider } from '../providers/types'
import { GitHubRateLimitedError } from '../providers/github/rate-limit'
import { CachedField } from './cached-field'
import { PullRequest, type PullRequestRead } from './pull-request'

const LIST_TTL_MS = 30_000
const NEEDS_REVIEW_TTL_MS = 30_000

const ENTITY_CAPACITY = 1024
const LISTING_CAPACITY = 64

export function repoKeyOf(repo: RepoRef): string {
  return `${repo.host}/${repo.owner}/${repo.repo}`
}

function listingKey(repo: RepoRef, viewer: string, filter: PrFilter | undefined, page: number, cursor: string | null): string {
  return [
    repoKeyOf(repo),
    viewer,
    filter?.state ?? 'open',
    filter?.author ?? '',
    filter?.head ?? '',
    filter?.query?.trim() ?? '',
    page,
    cursor ?? '',
  ].join('::')
}

export interface PriorityReads {
  authored: Promise<PrListPage>
  needsReview: Promise<Contracts.PullRequest[]> | null
}

export type PrRead =
  | PullRequestRead
  | { kind: 'rows'; rows: Contracts.PullRequest[] }
  | { kind: 'needs-review'; viewer: string; rows: Contracts.PullRequest[] }

type ReadListener = (repo: RepoRef, read: PrRead) => void

async function readAlone(provider: Provider, request: PrPageRequest, filter: PrFilter | undefined, viewer: string): Promise<PrListPage> {
  const [found] = await provider.review.listPullRequestPages([request], filter, viewer)
  if (!found) throw new Error(`Could not read the pull requests of ${request.repo.owner}/${request.repo.repo}.`)
  return found
}

function entityKey(scope: string, number: number): string {
  return `${scope.toLowerCase()}::${number}`
}

function touch<T>(entries: Map<string, T>, key: string, value: T, capacity: number): void {
  entries.delete(key)
  entries.set(key, value)
  if (entries.size > capacity) {
    const oldest = entries.keys().next()
    if (!oldest.done) entries.delete(oldest.value)
  }
}

export class PrIndex {
  private readonly entities = new Map<string, PullRequest>()
  private readonly listings = new Map<string, CachedField<PrListPage>>()
  private readonly needsReview = new Map<string, CachedField<Contracts.PullRequest[]>>()
  private readonly readListeners = new Set<ReadListener>()

  onRead(listener: ReadListener): () => void {
    this.readListeners.add(listener)
    return () => { this.readListeners.delete(listener) }
  }

  hear(repo: RepoRef, read: PrRead): void {
    for (const listener of this.readListeners) listener(repo, read)
  }

  pullRequest(repo: RepoRef, provider: Provider, number: number): PullRequest {
    const key = entityKey(repoKeyOf(repo), number)
    const existing = this.entities.get(key)
    if (existing) {
      touch(this.entities, key, existing, ENTITY_CAPACITY)
      return existing
    }
    const created = new PullRequest(repo, number, provider, (read) => this.hear(repo, read))
    touch(this.entities, key, created, ENTITY_CAPACITY)
    return created
  }

  lastRead(scope: string, number: number): Contracts.PullRequest | undefined {
    return this.entities.get(entityKey(scope, number))?.lastRead()
  }

  recentDetail(repo: RepoRef, number: number, maxAgeMs: number): Promise<Contracts.PullRequest> | null {
    return this.entities.get(entityKey(repoKeyOf(repo), number))?.recentDetail(maxAgeMs) ?? null
  }

  absorbChecks(repo: RepoRef, provider: Provider, summaries: ReadonlyArray<NumberedPrChecksSummary>): void {
    for (const summary of summaries) {
      this.pullRequest(repo, provider, summary.number).absorbChecks(summary)
    }
  }

  checksFor(repo: RepoRef, numbers: ReadonlyArray<number>): NumberedPrChecksSummary[] {
    const prefix = repoKeyOf(repo)
    const found: NumberedPrChecksSummary[] = []
    for (const number of numbers) {
      const summary = this.entities.get(entityKey(prefix, number))?.checks()
      if (summary) found.push(summary)
    }
    return found
  }

  async list(
    repo: RepoRef,
    provider: Provider,
    viewer: string,
    filter: PrFilter | undefined,
    page: number,
    cursor: string | null = null,
  ): Promise<PrListPage> {
    if (page > 1 && !cursor) return { items: [], page, hasMore: false }
    return this.readListing(repo, listingKey(repo, viewer, filter, page, cursor), () => readAlone(provider, { repo, page, cursor }, filter, viewer))
  }

  async listNeedsReview(repo: RepoRef, provider: Provider, viewer: string): Promise<Contracts.PullRequest[]> {
    return this.readNeedsReview(repo, viewer, () => provider.review.listPullRequestsNeedingReview(repo, viewer))
  }

  async listPages(
    provider: Provider,
    requests: PrPageRequest[],
    viewer: string,
    filter: PrFilter | undefined,
    initial?: Array<PrListPage | null>,
  ): Promise<Map<string, Promise<PrListPage>>> {
    const pending: PrPageRequest[] = []
    let startBatch: (rows: Promise<Array<PrListPage | null>>) => void = () => {}
    const batch = new Promise<Array<PrListPage | null>>((resolve) => { startBatch = resolve })

    const reads = new Map<string, { request: PrPageRequest; read: Promise<PrListPage> }>()
    for (const request of requests) {
      const { repo, page, cursor } = request
      const key = repoKeyOf(repo)
      if (reads.has(key)) continue
      reads.set(key, {
        request,
        read: page > 1 && !cursor
          ? Promise.resolve({ items: [], page, hasMore: false })
          : this.readListing(repo, listingKey(repo, viewer, filter, page, cursor), () => {
              const index = pending.push(request) - 1
              return batch.then((rows) => rows[index] ?? readAlone(provider, request, filter, viewer))
            }),
      })
    }
    if (initial) startBatch(Promise.resolve(pending.map((request) => initial[requests.indexOf(request)])))
    else startBatch(pending.length > 0
      ? provider.review.listPullRequestPages(pending, filter, viewer)
      : Promise.resolve([]))

    const rows = await batch.catch((error) => {
      for (const { read } of reads.values()) read.catch(() => {})
      throw error
    })
    const answered = new Map<string, Promise<PrListPage>>()
    for (const [key, entry] of reads) {
      const index = pending.indexOf(entry.request)
      if (index < 0 || rows[index]) answered.set(key, entry.read)
      else entry.read.catch(() => {})
    }
    return answered
  }

  listPriority(
    provider: Provider,
    repos: RepoRef[],
    viewer: string,
    state: NonNullable<PrFilter['state']>,
  ): Map<string, PriorityReads> {
    const pending: RepoRef[] = []
    let startBatch: (rows: Promise<Array<PriorityNumbers | null>>) => void = () => {}
    const batch = new Promise<Array<PriorityNumbers | null>>((resolve) => { startBatch = resolve })
    const batched = (repo: RepoRef): Promise<PriorityNumbers | null> => {
      let index = pending.indexOf(repo)
      if (index < 0) index = pending.push(repo) - 1
      return batch.then((rows) => rows[index] ?? null)
    }
    const rowsOf = async (repo: RepoRef, numbers: number[]): Promise<Contracts.PullRequest[]> => {
      const held = new Map((await this.list(repo, provider, viewer, { state }, 1)).items.map((row) => [row.number, row]))
      const missing = numbers.filter((number) => !held.has(number))
      const read = missing.length > 0 ? await provider.review.getPullRequests(repo, missing) : new Map<number, Contracts.PullRequest | null>()
      return numbers.flatMap((number) => held.get(number) ?? read.get(number) ?? [])
    }

    const reads = new Map<string, PriorityReads>()
    for (const repo of repos) {
      const key = repoKeyOf(repo)
      if (reads.has(key)) continue
      const authoredFilter: PrFilter = { state, query: `author:${viewer}` }
      reads.set(key, {
        authored: this.readListing(repo, listingKey(repo, viewer, authoredFilter, 1, null), () => batched(repo).then(async (found) => found
          ? { items: await rowsOf(repo, found.authored.numbers), page: 1, hasMore: found.authored.hasMore }
          : readAlone(provider, { repo, page: 1, cursor: null }, authoredFilter, viewer))),
        needsReview: state === 'closed' ? null : this.readNeedsReview(repo, viewer, () => batched(repo).then(async (found) => {
          if (!found?.needsReview) return provider.review.listPullRequestsNeedingReview(repo, viewer)
          const rows = await rowsOf(repo, [...new Set(found.needsReview)])
          return rows.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        })),
      })
    }
    startBatch(pending.length > 0
      ? provider.review.listPriorityNumbers(pending, state, viewer).catch((error) => {
          if (error instanceof GitHubRateLimitedError) throw error
          return pending.map(() => null)
        })
      : Promise.resolve([]))
    return reads
  }

  invalidate(repo: RepoRef): void {
    const prefix = `${repoKeyOf(repo).toLowerCase()}::`
    for (const [key, entity] of this.entities) {
      if (key.startsWith(prefix)) entity.forget()
    }
    this.invalidateListings(repo)
  }

  invalidateListings(repo: RepoRef): void {
    const prefix = `${repoKeyOf(repo).toLowerCase()}::`
    for (const key of this.listings.keys()) if (key.toLowerCase().startsWith(prefix)) this.listings.delete(key)
    for (const key of this.needsReview.keys()) if (key.toLowerCase().startsWith(prefix)) this.needsReview.delete(key)
  }

  get size(): number {
    return this.entities.size
  }

  private readNeedsReview(
    repo: RepoRef,
    viewer: string,
    load: () => Promise<Contracts.PullRequest[]>,
  ): Promise<Contracts.PullRequest[]> {
    return this.needsReviewField(repo, viewer).read(() => load().then((rows) => {
      this.hear(repo, { kind: 'needs-review', viewer, rows })
      return rows
    }))
  }

  private needsReviewField(repo: RepoRef, viewer: string): CachedField<Contracts.PullRequest[]> {
    const key = `${repoKeyOf(repo)}::${viewer}`
    const field = this.needsReview.get(key) ?? new CachedField<Contracts.PullRequest[]>(NEEDS_REVIEW_TTL_MS)
    touch(this.needsReview, key, field, LISTING_CAPACITY)
    return field
  }

  private readListing(repo: RepoRef, key: string, load: () => Promise<PrListPage>): Promise<PrListPage> {
    const field = this.listings.get(key) ?? new CachedField<PrListPage>(LIST_TTL_MS)
    touch(this.listings, key, field, LISTING_CAPACITY)
    return field.read(() => load().then((page) => {
      this.hear(repo, { kind: 'rows', rows: page.items })
      return page
    }))
  }
}

export const prIndex = new PrIndex()
