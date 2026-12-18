import type { DirectReviewRequest } from '@solus/client-core/direct-review-command'
import type { ReviewGuide, ReviewGuideStatusEvent } from '@solus/contracts/review'
import type { PersonalSettings } from '@solus/contracts/settings'
import type { IpcContext } from '@solus/contracts/types'
import type { HostConnection } from '../../hosts/host-connections'

export type ReviewSettings = Pick<PersonalSettings, 'reviewAgent' | 'reviewModel' | 'reviewReasoning'>

export type ReviewState =
  | { status: 'queued' | 'generating'; step?: ReviewGuideStatusEvent['step'] }
  | { status: 'ready' | 'outdated'; guide: ReviewGuide }
  | { status: 'failed' | 'cancelled'; message: string }

export class DirectReview {
  private stopped = false
  private generation?: string
  private cancelRequested = false
  private lastUpdate = 0
  private readonly stops: (() => void)[] = []

  constructor(
    private readonly connection: HostConnection,
    private readonly context: IpcContext,
    private readonly request: DirectReviewRequest,
    private readonly update: (state: ReviewState) => void,
  ) {}

  async start(settings: ReviewSettings): Promise<void> {
    try {
      const event = await this.connection.api.requestReviewGuide(this.context, {
        ...this.request, agent: settings.reviewAgent, model: settings.reviewModel,
        reasoningEffort: settings.reviewReasoning, reportSessionLifecycle: true,
      })
      if (this.stopped) return
      if (!event) throw new Error('The host could not start this review.')
      this.generation = event.generationId
      this.stops.push(this.connection.events.subscribe('review.guideStatusChanged', next => {
        if (next.generationId && next.generationId === this.generation) void this.receive(next)
      }), this.connection.onAccepted(() => void this.refresh()))
      await this.receive(event)
      if (this.cancelRequested) await this.cancel()
      else if (!this.stopped) await this.refresh()
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error))
    }
  }

  private async refresh(): Promise<void> {
    try {
      const event = await this.connection.api.reviewGuideStatus(this.context, { target: this.request.target })
      if (this.stopped) return
      if (!event || (event.generationId && event.generationId !== this.generation))
        throw new Error('This review is no longer available.')
      await this.receive(event)
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error))
    }
  }

  private async receive(event: ReviewGuideStatusEvent): Promise<void> {
    if (this.stopped || event.updatedAt < this.lastUpdate) return
    this.lastUpdate = event.updatedAt
    const { status } = event
    if (status === 'queued' || status === 'generating') {
      this.update({ status, step: event.step })
      return
    }
    this.close()
    if (status === 'failed' || status === 'cancelled') {
      this.update({ status, message: event.error || (status === 'failed' ? 'Review failed.' : 'Review cancelled.') })
      return
    }
    try {
      const guide = await this.connection.api.readGuide(this.context, event.key, this.request.target)
      if (!guide) throw new Error('The host could not load the review guide.')
      this.update({ status, guide })
    } catch (error) {
      this.update({ status: 'failed', message: error instanceof Error ? error.message : String(error) })
    }
  }

  private fail(message: string): void {
    if (this.stopped) return
    this.close()
    this.update({ status: 'failed', message })
  }

  async cancel(): Promise<void> {
    if (this.stopped) return
    this.cancelRequested = true
    if (!this.generation) return
    const { target } = this.request
    const current = await this.connection.api.reviewGuideStatus(this.context, { target })
    if (this.stopped) return
    if (current?.generationId === this.generation && (current.status === 'queued' || current.status === 'generating'))
      await this.connection.api.cancelGenerateGuide(this.context, { target })
    if (!this.stopped) await this.refresh()
  }

  close(): void {
    this.stopped = true
    for (const stop of this.stops.splice(0)) stop()
  }
}
