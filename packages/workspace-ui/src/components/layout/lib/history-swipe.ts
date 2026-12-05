


export type SwipeDirection = 'back' | 'forward'

export const SWIPE_TRIGGER_DISTANCE = 120
const SWIPE_AXIS_LOCK_DISTANCE = 8
const SWIPE_HOLD_MS = 300
const MOMENTUM_SAMPLE_SIZE = 5

export interface SwipeWheel {
  deltaX: number
  deltaY: number
  ctrlKey: boolean
  isPixelDelta: boolean
  clientY: number
  timeStamp: number
}

export interface SwipeTarget {
  takesHorizontalWheel(deltaX: number): boolean
  canNavigate(direction: SwipeDirection): boolean
}

export interface SwipeIndicator {
  direction: SwipeDirection
  progress: number
  clientY: number
}

type SwipeGesture =
  | { kind: 'pending'; target: SwipeTarget; clientY: number; sumX: number; sumY: number }
  | {
      kind: 'tracking'
      direction: SwipeDirection
      distance: number
      deltas: number[]
      clientY: number
      lastAt: number
    }
  | { kind: 'ignored' }

export interface SwipeStep {
  indicator: SwipeIndicator | null
  navigate: SwipeDirection | null
}

export function isMomentumTail(deltas: readonly number[]): boolean {
  if (deltas.length < MOMENTUM_SAMPLE_SIZE) return false
  const recent = deltas.slice(-MOMENTUM_SAMPLE_SIZE)
  if (recent.some((delta) => delta <= 0)) return false
  const ratios = recent.slice(1).map((delta, index) => delta / recent[index])
  return ratios.every((ratio) => ratio >= 0.7 && ratio < 1) && Math.max(...ratios) - Math.min(...ratios) < 0.1
}

export class HistorySwipe {
  private gesture: SwipeGesture | null = null

  scrollBegin(): void {
    if (this.gesture?.kind === 'ignored') this.gesture = null
  }

  scrollEnd(now: number): SwipeStep {
    const step = this.gesture?.kind === 'tracking' ? this.release(now) : idle()
    this.gesture = null
    return step
  }

  wheel(event: SwipeWheel, target: () => SwipeTarget): SwipeStep {
    if (this.gesture === null) {
      this.gesture =
        event.ctrlKey || !event.isPixelDelta
          ? { kind: 'ignored' }
          : { kind: 'pending', target: target(), clientY: event.clientY, sumX: 0, sumY: 0 }
    }
    const gesture = this.gesture
    if (gesture.kind === 'ignored') return idle()
    if (gesture.kind === 'pending') {
      gesture.sumX += event.deltaX
      gesture.sumY += event.deltaY
      if (Math.abs(gesture.sumX) + Math.abs(gesture.sumY) < SWIPE_AXIS_LOCK_DISTANCE) return idle()
      this.gesture = lockAxis(gesture, target(), event.timeStamp)
      return this.show()
    }
    if (event.deltaX === 0 && event.deltaY === 0) return this.release(event.timeStamp)
    const delta = gesture.direction === 'back' ? -event.deltaX : event.deltaX
    gesture.deltas.push(delta)
    if (gesture.deltas.length > MOMENTUM_SAMPLE_SIZE) gesture.deltas.shift()
    if (isMomentumTail(gesture.deltas)) return this.release(event.timeStamp)
    gesture.lastAt = event.timeStamp
    gesture.distance = Math.max(0, gesture.distance + delta)
    return this.show()
  }

  private release(now: number): SwipeStep {
    const gesture = this.gesture
    this.gesture = { kind: 'ignored' }
    if (gesture?.kind !== 'tracking') return idle()
    const held = now - gesture.lastAt >= SWIPE_HOLD_MS
    const far = gesture.distance >= SWIPE_TRIGGER_DISTANCE
    return { indicator: null, navigate: far && !held ? gesture.direction : null }
  }

  private show(): SwipeStep {
    const gesture = this.gesture
    if (gesture?.kind !== 'tracking') return idle()
    return {
      indicator: {
        direction: gesture.direction,
        progress: Math.min(1, gesture.distance / SWIPE_TRIGGER_DISTANCE),
        clientY: gesture.clientY,
      },
      navigate: null,
    }
  }
}

function idle(): SwipeStep {
  return { indicator: null, navigate: null }
}

function lockAxis(
  pending: Extract<SwipeGesture, { kind: 'pending' }>,
  latest: SwipeTarget,
  now: number,
): SwipeGesture {
  const { target, sumX, sumY } = pending
  if (Math.abs(sumX) <= Math.abs(sumY)) return { kind: 'ignored' }
  if (target.takesHorizontalWheel(sumX) || latest.takesHorizontalWheel(sumX)) return { kind: 'ignored' }
  const direction: SwipeDirection = sumX < 0 ? 'back' : 'forward'
  if (!target.canNavigate(direction)) return { kind: 'ignored' }
  return { kind: 'tracking', direction, distance: Math.abs(sumX), deltas: [], clientY: pending.clientY, lastAt: now }
}

export interface ScrollableElement {
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
}

export function canScrollHorizontally<E extends ScrollableElement>(
  path: readonly E[],
  deltaX: number,
  overflowX: (element: E) => string,
): boolean {
  for (const current of path) {
    if (current.scrollWidth <= current.clientWidth) continue
    const overflow = overflowX(current)
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    const canScroll =
      deltaX < 0 ? current.scrollLeft > 0 : current.scrollLeft + current.clientWidth < current.scrollWidth - 1
    if (canScroll) return true
  }
  return false
}

export function swipeWheelOf(event: WheelEvent): SwipeWheel {
  return {
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    ctrlKey: event.ctrlKey,
    isPixelDelta: event.deltaMode === WheelEvent.DOM_DELTA_PIXEL,
    clientY: event.clientY,
    timeStamp: event.timeStamp,
  }
}

export function swipeTargetAt(
  path: readonly EventTarget[],
  canNavigate: (direction: SwipeDirection) => boolean,
): SwipeTarget {
  const elements = path.filter((node): node is Element => node instanceof Element)
  return {
    takesHorizontalWheel: (deltaX) =>
      elements.some((element) => element.matches('[role="dialog"]')) ||
      canScrollHorizontally(elements, deltaX, (current) => getComputedStyle(current).overflowX),
    canNavigate,
  }
}

export interface SwipeAreaBounds {
  left: number
  top: number
  width: number
  height: number
}

export function swipeAreaBounds(): SwipeAreaBounds {
  const area = document.querySelector('[data-history-swipe-area]') ?? document.documentElement
  const { left, top, width, height } = area.getBoundingClientRect()
  return { left, top, width, height }
}
