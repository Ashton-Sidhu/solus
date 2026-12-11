import type { Permission } from '@solus/contracts/permissions'
import type { PullRequest } from '@solus/contracts/providers'
import type { ReviewGuideStatusEvent } from '@solus/contracts/review'
import { memoryOfflineCacheDatabase, OfflineCache } from '@solus/client-core/offline-cache'
import { HostQuery } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import { hasSavedGuide, isGuideEventFor, prGuideKey, prGuideTarget, type PrGuideTarget, type PullRequestGuide } from './lib/pull-request-guide-state'
import { connectedHost, detailKey, type PullRequestRef } from './pull-request-directory'

type GuidePr = Pick<PullRequest, 'baseRepo' | 'number' | 'url' | 'baseSha' | 'headSha'>

export interface PullRequestGuideTarget {
  projectPath: string
  target: PrGuideTarget
}

export interface PullRequestGuidesDeps {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  organizationId: () => string | null
  may: (hostId: string, permission: Permission) => boolean
  cache?: OfflineCache
}

export class PullRequestGuides {
  readonly changes = new Listeners()
  readonly guides: HostQuery<PullRequestGuideTarget, PullRequestGuide>
  private readonly starting = new Set<string>()
  private readonly startErrors = new Map<string, string>()

  constructor(private readonly deps: PullRequestGuidesDeps) {
    this.guides = new HostQuery({
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      staleTimeMs: 60_000,
      cache: { store: deps.cache ?? new OfflineCache(memoryOfflineCacheDatabase()), key: ({ projectPath, target }) => `guide:${projectPath}:${target.number}` },
      read: async (connection, { projectPath, target }, { previous }) => {
        const ctx = projectContext(projectPath, deps.organizationId())
        const [answer] = await connection.api.prGuideStatuses(ctx, [{ target }])
        const status = answer && isGuideEventFor(answer, target) ? answer : null
        const guide = hasSavedGuide(status)
          ? await connection.api.readGuide(ctx, prGuideKey(target), target)
          : status ? previous?.guide ?? null : null
        return { status, guide }
      },
      follow: (connection, changed) => {
        const stops = [
          connection.events.subscribe('review.guideStatusChanged', (event) => this.hear(connection.hostId, event)),
          connection.onAccepted(() => changed()),
        ]
        return () => { for (const stop of stops) stop() }
      },
    })
  }

  guideKey(ref: PullRequestRef, pr: GuidePr): string {
    const { kind, host, owner, repo, number, url, baseSha, headSha } = prGuideTarget(pr)
    return this.guides.key(ref.hostId, { projectPath: ref.projectPath, target: { kind, host, owner, repo, number, url, baseSha, headSha } })
  }

  isStarting = (ref: PullRequestRef): boolean => this.starting.has(detailKey(ref))

  startErrorOf = (ref: PullRequestRef): string | null => this.startErrors.get(detailKey(ref)) ?? null

  async request(ref: PullRequestRef, pr: GuidePr): Promise<void> {
    const key = detailKey(ref)
    if (this.starting.has(key)) return
    const target = prGuideTarget(pr)
    this.starting.add(key)
    this.startErrors.delete(key)
    this.changes.notify()
    try {
      const connection = connectedHost(this.deps.connectionFor(ref.hostId))
      if (!this.deps.may(ref.hostId, 'host.use')) throw new Error('This connection cannot write a review guide.')
      const event = await connection.api.requestReviewGuide(projectContext(ref.projectPath, this.deps.organizationId()), { target })
      if (!event || !isGuideEventFor(event, target)) throw new Error('The host could not start the guide.')
      if (this.deps.connectionFor(ref.hostId) === connection) this.hear(ref.hostId, event.target ? event : { ...event, target })
    } catch (error) {
      this.startErrors.set(key, error instanceof Error ? error.message : String(error))
    } finally {
      this.starting.delete(key)
      this.changes.notify()
    }
  }

  forgetHost(hostId: string): void {
    this.guides.forgetHost(hostId)
    for (const key of Array.from(this.startErrors.keys())) if (key.startsWith(`${hostId}\u0000`)) this.startErrors.delete(key)
    for (const key of Array.from(this.starting)) if (key.startsWith(`${hostId}\u0000`)) this.starting.delete(key)
    this.changes.notify()
  }

  forgetScope(): void {
    this.guides.forgetScope()
    this.startErrors.clear()
    this.changes.notify()
  }

  private hear(hostId: string, event: ReviewGuideStatusEvent): void {
    const written = new Set<string>()
    let heard = false
    this.guides.patchHost(hostId, (value, input) => {
      if (!isGuideEventFor(event, input.target)) return value
      heard = true
      const next = withStatus(value, event.target ? event : { ...event, target: input.target })
      if (next === value) return value
      const finished = event.status === 'ready' || (event.status === 'outdated' && !!event.generatedAt)
      if (finished && (value.status?.status !== event.status || value.status.generatedAt !== event.generatedAt)) written.add(JSON.stringify(input))
      return next
    })
    if (!heard) this.guides.invalidate(hostId, (input) => isGuideEventFor(event, input.target))
    else if (written.size > 0) this.guides.invalidate(hostId, (input) => written.has(JSON.stringify(input)))
  }
}

export function withStatus(value: PullRequestGuide, event: ReviewGuideStatusEvent): PullRequestGuide {
  const previous = value.status
  if (previous && previous.updatedAt > event.updatedAt) return value
  if (previous && previous.updatedAt === event.updatedAt && previous.generationId === event.generationId && rank(previous) > rank(event)) return value
  const status = !event.generatedAt && previous?.generatedAt ? { ...event, generatedAt: previous.generatedAt } : event
  return { status, guide: value.guide }
}

function rank(event: ReviewGuideStatusEvent): number {
  return event.status === 'queued' ? 0 : event.status === 'generating' ? 1 : 2
}
