
export interface AnchorRect {
  x: number
  y: number
  width: number
  height: number
}

export interface FrameSize {
  width: number
  height: number
}

export interface PopupSize {
  width: number
  height: number
}

export interface AnchorPosition {
  left: number
  top: number
}

const EDGE = 6
const GAP = 8

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

export function commentAnchorPosition(
  mark: AnchorRect,
  scale: number,
  frame: FrameSize,
  popup: PopupSize,
): AnchorPosition {
  const markLeft = mark.x * scale
  const markTop = mark.y * scale
  const markBottom = (mark.y + mark.height) * scale

  const left = clamp(markLeft, EDGE, frame.width - popup.width - EDGE)

  const below = markBottom + GAP
  const above = markTop - popup.height - GAP
  const top =
    below + popup.height + EDGE <= frame.height
      ? below
      : clamp(above, EDGE, frame.height - popup.height - EDGE)

  return { left: Math.round(left), top: Math.round(top) }
}
