
export const DRAG_LIFT_PX = 2
export const DRAG_LIFT_MS = 120
export const DRAG_SPRING_MS = 180
export const DRAG_SETTLE_MS = 160
export const DRAG_THRESHOLD_PX = 3

export interface Band {
  index: number
  start: number
  size: number
}

export function dropIndexFor(
  bands: Band[],
  pointer: number,
  firstMovableIndex = 0,
): number {
  const movable = bands.filter((band) => band.index >= firstMovableIndex)
  if (movable.length === 0) return firstMovableIndex
  for (const band of movable) {
    if (pointer < band.start + band.size / 2) return band.index
  }
  return movable[movable.length - 1].index
}

export function landingShift(bands: Band[], fromIndex: number, toIndex: number): number {
  const from = bands.find((band) => band.index === fromIndex)
  const to = bands.find((band) => band.index === toIndex)
  if (!from || !to) return 0
  if (fromIndex <= toIndex) return to.start + to.size - from.size - from.start
  return to.start - from.start
}

export function siblingShift(
  index: number,
  fromIndex: number,
  toIndex: number,
  draggedSize: number,
): number {
  if (index === fromIndex || fromIndex === toIndex) return 0
  if (fromIndex < toIndex) {
    return index > fromIndex && index <= toIndex ? -draggedSize : 0
  }
  return index >= toIndex && index < fromIndex ? draggedSize : 0
}
