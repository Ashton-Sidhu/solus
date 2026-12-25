const OUTLINE_ROOM_MIN_PX = 1408

export function hasOutlineMarginRoom(shellWidth: number): boolean {
  return shellWidth >= OUTLINE_ROOM_MIN_PX
}

const TICK_RAIL_MIN_PX = 720

export function hasOutlineTickRail(shellWidth: number): boolean {
  return shellWidth > TICK_RAIL_MIN_PX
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
