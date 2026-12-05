import { randomUUID } from 'node:crypto'
import type { ReviewGuide, ReviewGuideRequestOptions, ReviewGuideStatus, ReviewGuideStatusEvent, ReviewProgressStep } from '@solus/contracts/review'
import type { IpcContext } from '@solus/contracts/types'
import type { AgentDispatcher } from '../execution/agents/agent-runner'
import type { SeatResolver } from '../execution/seats/seat-manager'
import { requireActingScope, withActingScope } from '../connection-credentials/acting-scope'
import type { GeneratedGuide } from './guide-producer'


export type GuideRevision = Pick<ReviewGuideStatusEvent, 'headSha' | 'baseSha' | 'changeFingerprint'>

export type GuideIdentity = Pick<ReviewGuideStatusEvent, 'repoRoot' | 'key' | 'scope' | 'target'> & GuideRevision

export interface GuideSubject {
  jobKey: string
  identity: GuideIdentity
}

export interface GuideAuthoring {
  ctx: IpcContext
  opts: ReviewGuideRequestOptions
  dispatcher: AgentDispatcher
  seatFor?: SeatResolver
  identity: GuideIdentity
  signal: AbortSignal
  progress: (step: ReviewProgressStep) => void
  reading: (revision: Partial<GuideIdentity>) => void
}

export interface GuideSource {
  serial: boolean
  identify(
    ctx: Pick<IpcContext, 'session'>,
    opts: ReviewGuideRequestOptions,
    options: { withRevision: boolean },
  ): Promise<GuideSubject | null>
  read(identity: GuideIdentity): Promise<ReviewGuide | null>
  live(ctx: Pick<IpcContext, 'session'>, identity: GuideIdentity): Promise<Partial<GuideIdentity> & GuideRevision>
  author(run: GuideAuthoring): Promise<GeneratedGuide | null>
  write(identity: GuideIdentity, guide: ReviewGuide, canCommit: () => boolean): Promise<boolean>
}

export interface GuideJobStart {
  status: ReviewGuideStatusEvent
  joined: boolean
  instructionsDropped?: boolean
  completion: Promise<GeneratedGuide | null>
}

function instructionsOf(opts: ReviewGuideRequestOptions): string {
  return opts.instructions?.trim() ?? ''
}

export interface GuideJobRequest {
  ctx: IpcContext
  opts: ReviewGuideRequestOptions
  dispatcher: AgentDispatcher
  seatFor?: SeatResolver
  onStatus?: (event: ReviewGuideStatusEvent) => void
}

interface GuideJob {
  key: string
  source: GuideSource
  request: GuideJobRequest
  listeners: ((event: ReviewGuideStatusEvent) => void)[]
  controller: AbortController
  event: ReviewGuideStatusEvent
  completion: Promise<GeneratedGuide | null>
}

const ACTIVE: ReviewGuideStatus[] = ['queued', 'generating']

function isActive(job: GuideJob): boolean {
  return ACTIVE.includes(job.event.status)
}

export function revisionsDiffer(a: GuideRevision, b: GuideRevision): boolean {
  if (a.changeFingerprint && b.changeFingerprint) return a.changeFingerprint !== b.changeFingerprint
  return !!(a.headSha && b.headSha && a.headSha !== b.headSha)
    || !!(a.baseSha && b.baseSha && a.baseSha !== b.baseSha)
}

function settledStatus(
  identity: GuideIdentity,
  live: Partial<GuideIdentity> & GuideRevision,
  guide: ReviewGuide | null,
  last: ReviewGuideStatusEvent | undefined,
): ReviewGuideStatusEvent {
  if (last && last.status !== 'ready' && !revisionsDiffer(last, live)) {
    return { ...last, generatedAt: guide?.generatedAt ?? last.generatedAt }
  }
  return {
    ...identity, ...live,
    status: guide ? revisionsDiffer(guide, live) ? 'outdated' : 'ready' : last?.status ?? 'failed',
    changeFingerprint: live.changeFingerprint ?? guide?.changeFingerprint,
    generatedAt: guide?.generatedAt, updatedAt: Date.now(),
  }
}

function errorMessage(error: Parameters<typeof String>[0]): string {
  return error instanceof Error ? error.message : String(error)
}

export class ReviewGuideJobs {
  private readonly jobs = new Map<string, GuideJob>()
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly publish: (event: ReviewGuideStatusEvent) => void,
    private readonly sources: { pr: GuideSource; local: GuideSource },
  ) {}

  private sourceFor(opts: ReviewGuideRequestOptions): GuideSource {
    return opts.target?.kind === 'pr' ? this.sources.pr : this.sources.local
  }

  async request(request: GuideJobRequest): Promise<GuideJobStart | null> {
    const source = this.sourceFor(request.opts)
    const subject = await source.identify(request.ctx, request.opts, { withRevision: true })
    if (!subject) return null
    const running = this.jobs.get(subject.jobKey)
    if (running && isActive(running) && !revisionsDiffer(subject.identity, running.event)) {
      if (request.onStatus) {
        running.listeners.push(request.onStatus)
        request.onStatus(running.event)
      }
      const start: GuideJobStart = { status: running.event, joined: true, completion: running.completion }
      if (instructionsOf(request.opts) && instructionsOf(request.opts) !== instructionsOf(running.request.opts)) start.instructionsDropped = true
      return start
    }
    if (running) this.stop(running)
    const job: GuideJob = {
      key: subject.jobKey, source, request, listeners: request.onStatus ? [request.onStatus] : [],
      controller: new AbortController(),
      event: { ...subject.identity, status: 'queued', generationId: randomUUID(), updatedAt: Date.now() },
      completion: Promise.resolve(null),
    }
    const scope = requireActingScope('a review guide')
    const start = () => withActingScope(scope, () => this.run(job))
    this.jobs.set(subject.jobKey, job)
    this.emit(job)
    if (source.serial) {
      job.completion = this.tail.then(start)
      this.tail = job.completion.catch(() => {})
    } else {
      job.completion = start()
    }
    return { status: job.event, joined: false, completion: job.completion }
  }

  async cancel(ctx: Pick<IpcContext, 'session'>, opts: ReviewGuideRequestOptions): Promise<boolean> {
    const subject = await this.sourceFor(opts).identify(ctx, opts, { withRevision: false })
    const job = subject ? this.jobs.get(subject.jobKey) : undefined
    if (!job || !isActive(job)) return false
    this.stop(job)
    return true
  }

  async status(
    ctx: Pick<IpcContext, 'session'>,
    opts: ReviewGuideRequestOptions,
  ): Promise<ReviewGuideStatusEvent | null> {
    const source = this.sourceFor(opts)
    const subject = await source.identify(ctx, opts, { withRevision: false })
    if (!subject) return null
    const job = this.jobs.get(subject.jobKey)
    if (job && isActive(job)) return job.event
    const started = () => {
      const latest = this.jobs.get(subject.jobKey)
      return latest && (latest !== job || isActive(latest)) ? latest.event : null
    }
    const guide = await source.read(subject.identity)
    if (started()) return started()
    if (!guide && !job) return null
    try {
      const live = await source.live(ctx, subject.identity)
      return started() ?? settledStatus(subject.identity, live, guide, job?.event)
    } catch (error) {
      return started() ?? {
        ...subject.identity, status: 'failed', updatedAt: Date.now(),
        error: `Could not check the current revision: ${errorMessage(error)}`,
      }
    }
  }

  async savedStatus(ctx: Pick<IpcContext, 'session'>, opts: ReviewGuideRequestOptions): Promise<ReviewGuideStatusEvent | null> {
    const source = this.sourceFor(opts)
    const subject = await source.identify(ctx, opts, { withRevision: false })
    if (!subject) return null
    const running = () => {
      const latest = this.jobs.get(subject.jobKey)
      return latest && isActive(latest) ? latest.event : null
    }
    if (running()) return running()
    const guide = await source.read(subject.identity)
    if (running()) return running()
    const job = this.jobs.get(subject.jobKey)
    if (job && job.event.headSha === subject.identity.headSha) return { ...job.event, generatedAt: guide?.generatedAt }
    if (!guide) return null
    return {
      ...subject.identity, status: 'ready', updatedAt: Date.now(),
      headSha: guide.headSha, baseSha: guide.baseSha, changeFingerprint: guide.changeFingerprint, generatedAt: guide.generatedAt,
    }
  }

  private stop(job: GuideJob): void {
    if (!isActive(job)) return
    job.controller.abort()
    this.update(job, { status: 'cancelled', step: undefined })
  }

  private isCurrent(job: GuideJob): boolean {
    return !job.controller.signal.aborted && this.jobs.get(job.key) === job
  }

  private emit(job: GuideJob): void {
    this.publish(job.event)
    for (const listener of job.listeners) listener(job.event)
  }

  private update(job: GuideJob, patch: Partial<ReviewGuideStatusEvent>): void {
    if (this.jobs.get(job.key) !== job) return
    job.event = { ...job.event, ...patch, updatedAt: Date.now() }
    this.emit(job)
  }

  private async run(job: GuideJob): Promise<GeneratedGuide | null> {
    if (!this.isCurrent(job)) return null
    const { source, request } = job
    try {
      this.update(job, { status: 'generating', step: 'preparing' })
      const generated = await source.author({
        ctx: request.ctx, opts: request.opts, dispatcher: request.dispatcher, seatFor: request.seatFor,
        identity: job.event, signal: job.controller.signal,
        progress: (step) => { if (this.isCurrent(job)) this.update(job, { status: 'generating', step }) },
        reading: (revision) => { if (this.isCurrent(job)) this.update(job, revision) },
      })
      if (!this.isCurrent(job)) return null
      if (!generated) throw new Error('There is no change to review here.')
      if (!generated.authored) {
        this.update(job, { status: 'failed', step: undefined, error: generated.guide.summary })
        return generated
      }
      return await this.commit(job, generated)
    } catch (error) {
      if (this.isCurrent(job)) this.update(job, { status: 'failed', step: undefined, error: errorMessage(error) })
      return null
    }
  }

  private async commit(job: GuideJob, generated: GeneratedGuide): Promise<GeneratedGuide | null> {
    const { source } = job
    const read: GuideIdentity = job.event
    const live = await source.live(job.request.ctx, read).catch(() => read)
    if (!this.isCurrent(job)) return null
    const outdated = revisionsDiffer(read, live)
    const saved = outdated ? await source.read(read) : null
    if (!this.isCurrent(job)) return null
    if (saved && !revisionsDiffer(saved, live)) {
      this.update(job, { ...live, status: 'ready', step: undefined, generatedAt: saved.generatedAt, changeFingerprint: saved.changeFingerprint })
      return { key: read.key, guide: saved, persisted: true, authored: true }
    }
    const guide: ReviewGuide = { ...generated.guide, key: read.key, target: read.target }
    const persisted = await source.write(read, guide, () => this.isCurrent(job))
    if (!this.isCurrent(job)) return null
    if (!persisted) throw new Error('The guide could not be saved. Try again.')
    this.update(job, {
      ...live, status: outdated ? 'outdated' : 'ready', step: undefined,
      generatedAt: guide.generatedAt, changeFingerprint: live.changeFingerprint ?? guide.changeFingerprint,
    })
    return { ...generated, guide, persisted: true, outdated }
  }
}
