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
  const place = (left: number, top: number) => ({
    left: Math.max(bounds.left, Math.min(left, right - card.width)),
    top: Math.max(bounds.top, Math.min(top, bottom - card.height)),
  })
  const centered = place(bounds.left + (bounds.width - card.width) / 2, bounds.top + (bounds.height - card.height) / 2)
  const fallback = { spot: null, card: centered, pointer: null }
  if (!target || target.width <= 0 || target.height <= 0) return fallback

  const gap = 18
  const spot = { ...target }
  const centerX = spot.left + spot.width / 2
  const centerY = spot.top + Math.min(spot.height / 2, 160)
  const after = spot.left + spot.width + gap
  const before = spot.left - gap - card.width
  const below = spot.top + spot.height + gap + spaceBelow
  const above = spot.top - gap - card.height
  const inset = (offset: number, size: number) => Math.max(20, Math.min(offset, size - 20))

  function vertical(top: number, isBelow: boolean) {
    const position = place(centerX - card.width / 2, top)
    const pointer = { left: inset(centerX - position.left, card.width), top: isBelow ? 0 : card.height }
    return { spot, card: position, pointer }
  }

  const fitsBelow = below + card.height <= bottom
  const fitsAbove = above >= bounds.top
  if (spot.width >= card.width && (fitsBelow || fitsAbove)) return vertical(fitsBelow ? below : above, fitsBelow)

  const fitsRight = after + card.width <= right
  if (fitsRight || before >= bounds.left) {
    const position = place(fitsRight ? after : before, centerY - card.height / 2)
    const pointer = { left: fitsRight ? 0 : card.width, top: inset(centerY - position.top, card.height) }
    return { spot, card: position, pointer }
  }
  if (fitsBelow || fitsAbove) return vertical(fitsBelow ? below : above, fitsBelow)

  if (spot.top + spot.height / 2 <= bounds.top + bounds.height / 2) {
    spot.height = bottom - card.height - gap - spot.top
    return spot.height > 0 ? vertical(bottom - card.height, true) : fallback
  }
  const clipped = bounds.top + card.height + gap - spot.top
  spot.top += clipped
  spot.height -= clipped
  return spot.height > 0 ? vertical(bounds.top, false) : fallback
}
