export const THREAD_CARD_WIDTH = 400

export interface ThreadCardPlacement {
  left: number
  top: number
  detached: boolean
}

export interface ThreadCardAnchor {
  x: number
  y: number
}

export interface ThreadCardBox {
  width: number
  height: number
}

export interface PlaceThreadCardArgs {
  anchor: ThreadCardAnchor
  card: ThreadCardBox
  pane: ThreadCardBox
  inspectorFootprint: number
  inset?: number
  gap?: number
}

export function placeThreadCard({
  anchor,
  card,
  pane,
  inspectorFootprint,
  inset = 16,
  gap = 14,
}: PlaceThreadCardArgs): ThreadCardPlacement {
  const rightLimit = pane.width - Math.max(inspectorFootprint, inset) - card.width
  const bottomLimit = pane.height - inset - card.height

  const preferred = anchor.x + gap
  const flipped = anchor.x - gap - card.width
  const left = preferred <= rightLimit ? preferred : flipped >= inset ? flipped : rightLimit

  const clampedLeft = Math.min(Math.max(left, inset), Math.max(rightLimit, inset))
  const clampedTop = Math.min(Math.max(anchor.y, inset), Math.max(bottomLimit, inset))

  return {
    left: clampedLeft,
    top: clampedTop,
    detached: clampedLeft !== left || clampedTop !== anchor.y,
  }
}
