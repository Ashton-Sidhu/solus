import type { NormalizedEvent, RateLimitInfo } from '@solus/contracts/types'

type RateLimitEvent = Extract<NormalizedEvent, { type: 'rate_limit' }>

export function normalizeResetNumber(value: number, nowSeconds = Date.now() / 1000): number | null {
  if (!Number.isFinite(value) || value <= 0) return null
  if (value > 10_000_000_000) return Math.ceil(value / 1000)
  if (value >= 1_000_000_000 || value > nowSeconds - 60) return Math.ceil(value)
  return Math.ceil(nowSeconds + value)
}

export function isRateLimitMessage(message: string): boolean {
  return /(?:rate|usage|session) limit/i.test(message)
}

export function decorateRateLimit(event: RateLimitEvent): RateLimitEvent {
  if (event.info) return event
  return { ...event, info: rateLimitInfo(event) }
}

function rateLimitInfo(event: RateLimitEvent): RateLimitInfo {
  return {
    resetsAt: event.resetsAt,
    rateLimitType: event.rateLimitType,
    prompt: 'Solus is taking a short breather before trying again.',
    queuedPrompt: event.resetsAt === null
      ? 'Queued safely. Solus will send it when you say so.'
      : 'Queued safely. Solus will send it when the limit resets.',
  }
}

export function isWindowClosed(event: RateLimitEvent, nowSeconds = Date.now() / 1000): boolean {
  return event.resetsAt === null || event.resetsAt > nowSeconds
}

export class RateLimitState {
  private active = new Map<string, RateLimitEvent>()

  record(sessionId: string, event: RateLimitEvent): RateLimitEvent | null {
    const previous = this.active.get(sessionId)
    if (isBlockingRateLimit(event) && event.resetsAt === null
      && previous?.resetsAt != null
      && (event.windowDurationMins === undefined || event.windowDurationMins === previous.windowDurationMins)) {
      event = {
        ...event,
        resetsAt: previous.resetsAt,
        rateLimitType: previous.rateLimitType,
        windowDurationMins: previous.windowDurationMins,
        info: undefined,
      }
    }
    const decorated = decorateRateLimit(event)

    if (isBlockingRateLimit(decorated)) {
      this.active.set(sessionId, decorated)
    }

    return decorated
  }

  current(sessionId: string, now: number): RateLimitEvent | null {
    const event = this.active.get(sessionId)
    if (!event) return null
    if (!isWindowClosed(event, now)) {
      this.active.delete(sessionId)
      return null
    }
    return event
  }

  peek(sessionId: string): RateLimitEvent | null {
    return this.active.get(sessionId) ?? null
  }

  held(nowSeconds: number): Array<{ sessionId: string; event: RateLimitEvent }> {
    return [...this.active].filter(([, event]) => isWindowClosed(event, nowSeconds)).map(([sessionId, event]) => ({ sessionId, event }))
  }

  hasActive(sessionId: string): boolean {
    return this.active.has(sessionId)
  }

  clear(sessionId: string): void {
    this.active.delete(sessionId)
  }

  clearAll(): void {
    this.active.clear()
  }
}

function isBlockingRateLimit(event: RateLimitEvent): boolean {
  return event.status !== 'allowed' && !event.isUsingOverage
}
