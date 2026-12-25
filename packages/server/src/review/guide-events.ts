import type { ReviewGuideStatusEvent } from '@solus/contracts/review'
import type { HostEventPublisher } from '../transport/events/host-event-publisher'

export function publishGuideStatus(events: HostEventPublisher, event: ReviewGuideStatusEvent): void {
  events.broadcast('review.guideStatusChanged', event)
  if (event.step) events.broadcast('review.progressChanged', { key: event.key, step: event.step })
}
