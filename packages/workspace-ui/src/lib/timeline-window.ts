



export const TIMELINE_WINDOW_THRESHOLD = 60
export const TIMELINE_WINDOW_OLDEST = 10
export const TIMELINE_WINDOW_NEWEST = 30
export const TIMELINE_WINDOW_PAGE = 50

export interface TimelineWindow<T> {
  before: T[]
  hiddenCount: number
  after: T[]
}

export interface TimelineWindowOptions<T> {
  threshold: number
  oldest: number
  newest: number
  textBudget: number
  textSize: (event: T) => number
}

export function windowTimeline<T>(
  events: readonly T[],
  revealedCount: number,
  options?: TimelineWindowOptions<T>,
): TimelineWindow<T> {
  const threshold = options?.threshold ?? TIMELINE_WINDOW_THRESHOLD
  const sizes = options ? events.map(options.textSize) : []
  const totalSize = sizes.reduce((sum, size) => sum + size, 0)
  if (events.length <= threshold && (!options || totalSize <= options.textBudget)) {
    return { before: [...events], hiddenCount: 0, after: [] }
  }
  let oldest = Math.min(events.length, options?.oldest ?? TIMELINE_WINDOW_OLDEST)
  let newest = Math.min(events.length - oldest, options?.newest ?? TIMELINE_WINDOW_NEWEST)
  if (options) {
    let size = sizes[0] ?? 0
    let count = Math.min(1, oldest)
    while (count < oldest && size + sizes[count]! <= options.textBudget / 2) {
      size += sizes[count++]!
    }
    oldest = count
    size = sizes[events.length - 1] ?? 0
    count = Math.min(1, newest)
    while (count < newest && size + sizes[events.length - 1 - count]! <= options.textBudget / 2) {
      size += sizes[events.length - 1 - count++]!
    }
    newest = count
  }
  const afterStart = events.length - newest
  const beforeEnd = Math.min(afterStart, oldest + Math.max(0, revealedCount))
  if (beforeEnd === afterStart) return { before: [...events], hiddenCount: 0, after: [] }
  return {
    before: events.slice(0, beforeEnd),
    hiddenCount: afterStart - beforeEnd,
    after: events.slice(afterStart),
  }
}
