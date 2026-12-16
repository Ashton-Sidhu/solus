







import type { ChangedFileStat, PrInterdiffResult } from '@solus/contracts/types'
import type {
  PrCommit,
  PrConversationItem,
  PrListPage,
  PrLabel,
  PrReviewer,
  PrReviewerCandidate,
  PrStack,
  ProviderViewer,
  PullRequest,
  PullRequestOverview,
  ReviewThread,
} from '@solus/contracts/providers'
import type { PrArtifact, PrArtifactContent } from '@solus/contracts/pr-artifacts'

const REVALIDATE_MS = 30_000
export const PR_MIRROR_MAX_ENTRIES = 64
export const PR_LARGE_MIRROR_MAX_ENTRIES = 8

interface MirrorEntry<T> {
  value?: T
  readAt: number
  inFlight?: Promise<T>
  isInFlightForced?: boolean
}

export class PrMirror<T> {
  private readonly entries = new Map<string, MirrorEntry<T>>()

  constructor(private readonly maxEntries: number = PR_MIRROR_MAX_ENTRIES) {}

  private isFresh(entry: MirrorEntry<T> | undefined): entry is MirrorEntry<T> & { value: T } {
    return entry?.value !== undefined && Date.now() - entry.readAt < REVALIDATE_MS
  }

  private put(key: string, entry: MirrorEntry<T>): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
    while (this.entries.size > this.maxEntries) {
      const evictable = [...this.entries].find(([, candidate]) => !candidate.inFlight)
      if (!evictable) break
      this.entries.delete(evictable[0])
    }
  }

  async read(key: string, force: boolean, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key)
    if (!force && this.isFresh(entry)) {
      this.put(key, entry)
      return entry.value
    }
    if (entry?.inFlight && (!force || entry.isInFlightForced)) return entry.inFlight

    const inFlight = load().then((value) => {
      if (this.entries.get(key)?.inFlight === inFlight) {
        this.put(key, { value, readAt: Date.now() })
      }
      return value
    })
    void inFlight.catch(() => {
      const current = this.entries.get(key)
      if (current?.inFlight !== inFlight) return
      if (current.value === undefined) this.entries.delete(key)
      else this.put(key, { value: current.value, readAt: current.readAt })
    })
    this.put(key, { value: entry?.value, readAt: entry?.readAt ?? 0, inFlight, isInFlightForced: force })
    return inFlight
  }

  seed(key: string, value: T): void {
    this.put(key, { value, readAt: Date.now() })
  }

  holds(key: string, value: T): boolean {
    return this.entries.get(key)?.value === value
  }

  invalidatePending(): void {
    for (const [key, entry] of this.entries) {
      if (!entry.inFlight) continue
      if (entry.value === undefined) this.entries.delete(key)
      else this.put(key, { value: entry.value, readAt: entry.readAt })
    }
  }

  fresh(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (!this.isFresh(entry)) return undefined
    this.put(key, entry)
    return entry.value
  }

  values(prefix: string): T[] {
    const found: T[] = []
    for (const [key, entry] of this.entries) {
      if (key.startsWith(prefix) && entry.value !== undefined) found.push(entry.value)
    }
    return found
  }

  delete(key: string): void {
    this.entries.delete(key)
  }

  deleteByPrefix(prefix: string): void {
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key)
  }
}

export class PrMirrors {
  readonly list = new PrMirror<PrListPage>()
  readonly overview = new PrMirror<PullRequestOverview>()
  readonly detail = new PrMirror<PullRequest>()
  readonly commits = new PrMirror<PrCommit[]>()
  readonly reviewers = new PrMirror<PrReviewer[]>()
  readonly stacks = new PrMirror<PrStack | null>()
  readonly reviewerCandidates = new PrMirror<PrReviewerCandidate[]>()
  readonly labelCandidates = new PrMirror<PrLabel[]>()
  readonly threads = new PrMirror<ReviewThread[]>()
  readonly comments = new PrMirror<PrConversationItem[]>()
  readonly changedFiles = new PrMirror<ChangedFileStat[]>()
  readonly interdiff = new PrMirror<PrInterdiffResult>(PR_LARGE_MIRROR_MAX_ENTRIES)
  readonly viewer = new PrMirror<ProviderViewer>()
  readonly artifacts = new PrMirror<PrArtifact[]>()
  readonly artifactContents = new PrMirror<PrArtifactContent>(PR_LARGE_MIRROR_MAX_ENTRIES)
}
