export interface TourRect {
  left: number
  top: number
  width: number
  height: number
}

export function tourLayout(
  bounds: TourRect,
  target: TourRect | null,
  card: Pick<TourRect, 'width' | 'height'>,
  spaceBelow = 0,
) {
  const right = bounds.left + bounds.width
  const bottom = bounds.top + bounds.height
  const place = (left: number, top: number, height = card.height) => ({
    left: Math.max(bounds.left, Math.min(left, right - card.width)),
    top: Math.max(bounds.top, Math.min(top, bottom - height)),
  })
  const centered = place(bounds.left + (bounds.width - card.width) / 2, bounds.top + (bounds.height - card.height) / 2)
  const fallback = { spot: null, card: centered, pointer: null, maxHeight: bounds.height }
  if (!target || target.width <= 0 || target.height <= 0) return fallback

  const gap = 18
  const spot = target
  const centerX = spot.left + spot.width / 2
  const centerY = spot.top + Math.min(spot.height / 2, 160)
  const after = spot.left + spot.width + gap
  const before = spot.left - gap - card.width
  const below = spot.top + spot.height + gap + spaceBelow
  const roomAbove = spot.top - gap - bounds.top
  const roomBelow = bottom - below
  const inset = (offset: number, size: number) => Math.max(24, Math.min(offset, size - 24))

  const fitsRight = after + card.width <= right
  if (fitsRight || before >= bounds.left) {
    const position = place(fitsRight ? after : before, centerY - card.height / 2)
    const pointer = { left: fitsRight ? 0 : card.width, top: inset(centerY - position.top, card.height) }
    return { spot, card: position, pointer, maxHeight: bounds.height }
  }

  // Keep the entire target visible. Short windows can scroll the tip instead.
  const maxHeight = Math.max(roomAbove, roomBelow)
  if (maxHeight < 128) return fallback
  const height = Math.min(card.height, maxHeight)
  const isBelow = height <= roomBelow
  const position = place(centerX - card.width / 2, isBelow ? below : spot.top - gap - height, height)
  const pointer = { left: inset(centerX - position.left, card.width), top: isBelow ? 0 : height }
  return { spot, card: position, pointer, maxHeight }
}
