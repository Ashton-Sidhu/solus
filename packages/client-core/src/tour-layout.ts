export interface TourRect {
  left: number
  top: number
  width: number
  height: number
}

export function tourLayout(bounds: TourRect, target: TourRect | null, card: Pick<TourRect, 'width' | 'height'>) {
  const right = bounds.left + bounds.width
  const bottom = bounds.top + bounds.height
  const place = (left: number, top: number) => ({
    left: Math.max(bounds.left, Math.min(left, right - card.width)),
    top: Math.max(bounds.top, Math.min(top, bottom - card.height)),
  })
  const centered = place(bounds.left + (bounds.width - card.width) / 2, bounds.top + (bounds.height - card.height) / 2)
  if (!target || target.width <= 0 || target.height <= 0) return { spot: null, card: centered }

  const gap = 16
  const spot = { ...target }
  const middleX = spot.left + (spot.width - card.width) / 2
  const middleY = spot.top + (spot.height - card.height) / 2
  const after = spot.left + spot.width + gap
  const before = spot.left - gap - card.width
  const below = spot.top + spot.height + gap
  const above = spot.top - gap - card.height

  if (after + card.width <= right) return { spot, card: place(after, middleY) }
  if (before >= bounds.left) return { spot, card: place(before, middleY) }
  if (below + card.height <= bottom) return { spot, card: place(middleX, below) }
  if (above >= bounds.top) return { spot, card: place(middleX, above) }

  if (middleY <= centered.top) {
    spot.height = Math.min(spot.height, bottom - card.height - gap - spot.top)
    return { spot: spot.height > 0 ? spot : null, card: place(middleX, bottom - card.height) }
  }
  const clipped = Math.max(0, bounds.top + card.height + gap - spot.top)
  spot.top += clipped
  spot.height -= clipped
  return { spot: spot.height > 0 ? spot : null, card: place(middleX, bounds.top) }
}
