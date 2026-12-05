import type { PullRequest } from '@solus/contracts/providers'
import type { ReviewGuideStatusEvent } from '@solus/contracts/review'
import { Listeners } from '../../lib/listeners'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import { hasSavedGuide, isGuideEventFor, prGuideKey, prGuideTarget, type PullRequestGuide } from './lib/pull-request-guide-state'
import { memoryOfflineCacheDatabase, OfflineCache } from '@solus/client-core/offline-cache'
import { detailKey, type PullRequestRef } from './pull-request-directory'
import { connectedHost, HostReads, IDLE, shownValue, type LoadState } from './pull-request-reads'


type GuidePr = Pick<PullRequest, 'baseRepo' | 'number' | 'url' | 'baseSha' | 'headSha'>

function guideCacheKey(ref: PullRequestRef): string {
  return `guide:${ref.projectPath}:${ref.number}`
}

export class PullRequestGuides {
  readonly changes = new Listeners()
  private readonly guides = new Map<string, LoadState<PullRequestGuide>>()
  private readonly starting = new Set<string>()
  private readonly startErrors = new Map<string, string>()
  private readonly reads: HostReads

  constructor(
    private readonly connectionFor: (hostId: string) => HostConnection | null,
    private readonly organizationId: () => string | null,
    private readonly cache: OfflineCache = new OfflineCache(memoryOfflineCacheDatabase()),
  ) {
    this.reads = new HostReads(this.changes, connectionFor, cache)
  }

  guideOf = (ref: PullRequestRef): LoadState<PullRequestGuide> => this.guides.get(detailKey(ref)) ?? IDLE

  isStarting = (ref: PullRequestRef): boolean => this.starting.has(detailKey(ref))

  startErrorOf = (ref: PullRequestRef): string | null => this.startErrors.get(detailKey(ref)) ?? null

  async load(ref: PullRequestRef, pr: GuidePr): Promise<void> {
    const target = prGuideTarget(pr)
    await this.reads.read(this.guides, detailKey(ref), ref.hostId, guideCacheKey(ref), async (connection, previous) => {
      const ctx = this.context(ref)
      const [answer] = await connection.api.prGuideStatuses(ctx, [{ target }])
      const status = answer && isGuideEventFor(answer, target) ? answer : null
      const guide = hasSavedGuide(status)
        ? await connection.api.readGuide(ctx, prGuideKey(target), target)
        : status ? previous?.guide ?? null : null
      return { status, guide }
    })
  }

  async request(ref: PullRequestRef, pr: GuidePr): Promise<void> {
    const key = detailKey(ref)
    if (this.starting.has(key)) return
    const target = prGuideTarget(pr)
    this.starting.add(key)
    this.startErrors.delete(key)
    this.changes.notify()
    try {
      const connection = connectedHost(this.connectionFor(ref.hostId))
      const event = await connection.api.requestReviewGuide(this.context(ref), { target })
      if (!event || !isGuideEventFor(event, target)) throw new Error('The host could not start the guide.')
      this.apply(ref, event.target ? event : { ...event, target })
    } catch (error) {
      this.startErrors.set(key, error instanceof Error ? error.message : String(error))
    } finally {
      this.starting.delete(key)
      this.changes.notify()
    }
  }

  watch(ref: PullRequestRef, pr: GuidePr): () => void {
    const connection = this.connectionFor(ref.hostId)
    if (!connection) return () => undefined
    const target = prGuideTarget(pr)
    const stops = [
      connection.events.subscribe('review.guideStatusChanged', (event) => {
        if (!isGuideEventFor(event, target)) return
        const before = shownValue(this.guideOf(ref))?.status ?? null
        if (!this.apply(ref, event.target ? event : { ...event, target })) return
        const finished = event.status === 'ready' || (event.status === 'outdated' && !!event.generatedAt)
        const written = finished && (before?.status !== event.status || before.generatedAt !== event.generatedAt)
        if (written) void this.load(ref, pr)
      }),
      connection.onAccepted(() => { void this.load(ref, pr) }),
    ]
    return () => { for (const stop of stops) stop() }
  }

  forgetHost(hostId: string): void {
    this.reads.forgetHost(this.guides, hostId)
    for (const key of Array.from(this.startErrors.keys())) if (key.startsWith(`${hostId}\u0000`)) this.startErrors.delete(key)
    for (const key of Array.from(this.starting)) if (key.startsWith(`${hostId}\u0000`)) this.starting.delete(key)
    this.changes.notify()
  }

  private apply(ref: PullRequestRef, event: ReviewGuideStatusEvent): boolean {
    const key = detailKey(ref)
    const value = shownValue(this.guideOf(ref))
    const previous = value?.status ?? null
    if (previous && previous.updatedAt > event.updatedAt) return false
    if (previous && previous.updatedAt === event.updatedAt && previous.generationId === event.generationId && rank(previous) > rank(event)) return false
    const status = !event.generatedAt && previous?.generatedAt ? { ...event, generatedAt: previous.generatedAt } : event
    const next: PullRequestGuide = { status, guide: value?.guide ?? null }
    this.guides.set(key, { kind: 'loaded', value: next })
    this.changes.notify()
    void this.cache.write(ref.hostId, guideCacheKey(ref), next)
    return true
  }

  private context(ref: PullRequestRef) {
    return projectContext(ref.projectPath, this.organizationId())
  }
}

function rank(event: ReviewGuideStatusEvent): number {
  return event.status === 'queued' ? 0 : event.status === 'generating' ? 1 : 2
}
