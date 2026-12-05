
const ANCHOR_LIFT = 2
export const MIN_GAP = 10
export const CONNECTOR_THRESHOLD = 24
export const STICKY_INSET = 16

export const DRAWER_WIDTH_REM = 20
export const DRAWER_FULL_BELOW_REM = 30

export interface PaneBox {
  left: number
  top: number
  width: number
  height: number
}

export function drawerFrame(pane: PaneBox, remPx = 16): PaneBox {
  const width =
    pane.width < DRAWER_FULL_BELOW_REM * remPx ? pane.width : Math.min(DRAWER_WIDTH_REM * remPx, pane.width)
  return { left: pane.left + pane.width - width, top: pane.top, width, height: pane.height }
}

export interface ThreadAnchor {
  id: string
  anchorTop: number
  height: number
}

export interface RailViewport {
  top: number
  bottom: number
}

export interface RailLayout {
  tops: Map<string, number>
  connectors: Set<string>
  above: number
  below: number
  nearestAboveId: string | null
  nearestBelowId: string | null
  hidden: Set<string>
  stickyEdge: 'top' | 'bottom' | null
}

function packDown(items: ThreadAnchor[], from: number, tops: Map<string, number>): number {
  let cursor = from
  for (const item of items) {
    const top = Math.max(item.anchorTop - ANCHOR_LIFT, cursor)
    tops.set(item.id, top)
    cursor = top + item.height + MIN_GAP
  }
  return cursor
}

function packUp(items: ThreadAnchor[], until: number, tops: Map<string, number>): void {
  let ceiling = until
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    const top = Math.min(item.anchorTop - ANCHOR_LIFT, ceiling - item.height)
    tops.set(item.id, top)
    ceiling = top - MIN_GAP
  }
}

export function layoutThreads(
  items: ThreadAnchor[],
  opts: { focusedId?: string | null; viewport?: RailViewport } = {},
): RailLayout {
  const ordered = [...items].sort((a, b) => a.anchorTop - b.anchorTop)
  const tops = new Map<string, number>()

  const focusedIndex = opts.focusedId
    ? ordered.findIndex((item) => item.id === opts.focusedId)
    : -1

  let stickyEdge: RailLayout['stickyEdge'] = null
  if (focusedIndex === -1) {
    packDown(ordered, Number.NEGATIVE_INFINITY, tops)
  } else {
    const focused = ordered[focusedIndex]
    const viewport = opts.viewport
    if (viewport && focused.anchorTop < viewport.top) stickyEdge = 'top'
    else if (viewport && focused.anchorTop > viewport.bottom) stickyEdge = 'bottom'

    const focusedTop =
      stickyEdge === 'top'
        ? viewport!.top + STICKY_INSET
        : stickyEdge === 'bottom'
          ? viewport!.bottom - STICKY_INSET - focused.height
          : focused.anchorTop - ANCHOR_LIFT
    tops.set(focused.id, focusedTop)
    packUp(ordered.slice(0, focusedIndex), focusedTop - MIN_GAP, tops)
    packDown(ordered.slice(focusedIndex + 1), focusedTop + focused.height + MIN_GAP, tops)
  }

  const connectors = new Set<string>()
  for (const item of ordered) {
    if (stickyEdge && item.id === opts.focusedId) continue
    const top = tops.get(item.id)!
    if (Math.abs(top - (item.anchorTop - ANCHOR_LIFT)) > CONNECTOR_THRESHOLD) {
      connectors.add(item.id)
    }
  }

  return {
    tops,
    connectors,
    stickyEdge,
    ...countEdges(ordered, tops, stickyEdge ? opts.focusedId : null, opts.viewport),
  }
}

function countEdges(
  ordered: ThreadAnchor[],
  tops: Map<string, number>,
  stuckId: string | null | undefined,
  viewport?: RailViewport,
) {
  let above = 0
  let below = 0
  let nearestAboveId: string | null = null
  let nearestBelowId: string | null = null
  const hidden = new Set<string>()
  if (!viewport) return { above, below, nearestAboveId, nearestBelowId, hidden }
  for (const item of ordered) {
    if (item.id === stuckId) continue
    if (item.anchorTop < viewport.top) {
      above++
      nearestAboveId = item.id
      continue
    }
    const crowdedOut = tops.get(item.id)! + item.height > viewport.bottom
    if (item.anchorTop <= viewport.bottom && !crowdedOut) continue
    below++
    nearestBelowId ??= item.id
    if (crowdedOut) hidden.add(item.id)
  }
  return { above, below, nearestAboveId, nearestBelowId, hidden }
}
