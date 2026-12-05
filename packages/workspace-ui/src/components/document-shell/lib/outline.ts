export const OUTLINE_DWELL_MS = 2000

export type OutlineReason = 'top' | 'hover' | 'focus' | 'jump' | 'pinned'

export function isOutlineOpen(reasons: Set<OutlineReason>): boolean {
  return reasons.size > 0
}

export function isOutlineVisible(
  reasons: Set<OutlineReason>,
  atTop: boolean,
  canRevealPanel = true,
): boolean {
  if (!canRevealPanel) return false
  if (reasons.size === 1 && reasons.has('top') && !atTop) return false
  return isOutlineOpen(reasons)
}

const OUTLINE_ROOM_MIN_PX = 1408

export function hasOutlineMarginRoom(shellWidth: number): boolean {
  return shellWidth >= OUTLINE_ROOM_MIN_PX
}

const TICK_RAIL_MIN_PX = 720

export function hasOutlineTickRail(shellWidth: number): boolean {
  return shellWidth > TICK_RAIL_MIN_PX
}

const STICKY: OutlineReason[] = ['top', 'pinned', 'focus']

export function isSticky(reason: OutlineReason): boolean {
  return STICKY.includes(reason)
}

export function holdsWithoutDwell(reasons: Set<OutlineReason>): boolean {
  return STICKY.some((reason) => reasons.has(reason))
}

export function afterDwell(reasons: Set<OutlineReason>): Set<OutlineReason> {
  return new Set([...reasons].filter(isSticky))
}

export function sectionJumpIndex(code: string, sectionCount: number): number | null {
  const match = /^Digit([1-9])$/.exec(code)
  if (!match) return null
  const index = Number(match[1]) - 1
  return index < sectionCount ? index : null
}

export function outlineTickRanges(headingCount: number): { start: number; end: number }[] {
  const count = Math.min(12, headingCount)
  return Array.from({ length: count }, (_, index) => ({
    start: Math.floor(index * headingCount / count),
    end: Math.floor((index + 1) * headingCount / count),
  }))
}
