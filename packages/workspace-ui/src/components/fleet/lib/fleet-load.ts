import type { LoadPoint } from './fleet-model'

/** Dots closer than this, in px on the plot, are one group: they would overlap. */
const GROUP_PX = 14

/** How many of the busiest groups are named on the plot, when their names fit. */
const NAMED_GROUPS = 4

/** An estimate of the plot's 11px label font: px per character, the gap from the dot, and the height. */
const CHAR_PX = 6.2
const NAME_GAP_PX = 10
const NAME_HEIGHT_PX = 14

/** One mark of the load plot: one host, or the hosts whose dots would overlap there. */
export interface LoadGroup {
  /** The busiest member's id: stable while that host stays the busiest there. */
  key: string
  /** The members, the busiest first. */
  points: LoadPoint[]
  /** In % of the plot: where the busiest member is. */
  cpu: number
  memory: number
  /** In px. */
  radius: number
  hasSessions: boolean
  /** The tooltip and accessible name: the host's numbers, or the group's ranges. */
  label: string
  /** The words beside the mark, and on which side; null when they do not fit. */
  name: { text: string; side: 'left' | 'right' } | null
}

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

function range(values: number[]): string {
  const low = Math.min(...values)
  const high = Math.max(...values)
  return low === high ? `${low}%` : `${low}–${high}%`
}

function groupLabel(points: LoadPoint[]): string {
  if (points.length === 1) return points[0]!.label
  const sessions = points.reduce((sum, point) => sum + point.machine.sessions, 0)
  const sessionText = sessions ? `${sessions} ${sessions === 1 ? 'session' : 'sessions'}` : 'idle'
  return `${points.length} hosts · CPU ${range(points.map((point) => point.cpu))} · memory ${range(points.map((point) => point.memory))} · ${sessionText}`
}

interface Anchor {
  /** In px on the plot: the busiest member's place. */
  x: number
  y: number
  /** The busiest first. */
  points: LoadPoint[]
}

/** A group's bubble: a lone host keeps its dot, a group grows with the digits of its count. */
function radiusOf(points: LoadPoint[]): number {
  return points.length === 1 ? points[0]!.radius : points.length < 10 ? 8 : points.length < 100 ? 10 : 12
}

/** Each dot joins the first busier dot within `GROUP_PX`. A bubble is bigger than a dot, so groups can
 *  still touch: then the quieter one joins the busier one, until no two touch. */
function groupDots(points: readonly LoadPoint[], width: number, height: number): Anchor[] {
  const anchors: Anchor[] = []
  for (const point of points) {
    const x = (point.cpu / 100) * width
    const y = (1 - point.memory / 100) * height
    const anchor = anchors.find((candidate) => Math.hypot(candidate.x - x, candidate.y - y) < GROUP_PX)
    if (anchor) anchor.points.push(point)
    else anchors.push({ x, y, points: [point] })
  }
  const order = new Map(points.map((point, index) => [point, index]))
  const touching = (): [Anchor, number] | null => {
    for (const [i, a] of anchors.entries()) {
      for (let j = i + 1; j < anchors.length; j++) {
        const b = anchors[j]!
        if (Math.hypot(a.x - b.x, a.y - b.y) < radiusOf(a.points) + radiusOf(b.points) + 2) return [a, j]
      }
    }
    return null
  }
  for (let pair = touching(); pair; pair = touching()) {
    const [busier, quieterIndex] = pair
    busier.points = [...busier.points, ...anchors[quieterIndex]!.points].sort((p, q) => order.get(p)! - order.get(q)!)
    anchors.splice(quieterIndex, 1)
  }
  return anchors
}

/** Names the busiest groups where the words cover no other mark or name; else on the other side; else not at all. */
function placeNames(anchors: Anchor[], groups: LoadGroup[], width: number, height: number): void {
  const marks: Box[] = anchors.map(({ x, y }, index) => {
    const radius = groups[index]!.radius
    return { left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }
  })
  const names: Box[] = []
  for (const [index, { x, y }] of anchors.slice(0, NAMED_GROUPS).entries()) {
    const group = groups[index]!
    const first = group.points[0]!.machine.label
    const text = group.points.length === 1 ? first : `${first} +${group.points.length - 1}`
    const textWidth = NAME_GAP_PX + text.length * CHAR_PX
    const top = y - NAME_HEIGHT_PX / 2
    const sides: ('left' | 'right')[] = group.cpu > 70 ? ['left', 'right'] : ['right', 'left']
    const side = sides.find((candidate) => {
      const box = { left: candidate === 'right' ? x : x - textWidth, right: candidate === 'right' ? x + textWidth : x, top, bottom: top + NAME_HEIGHT_PX }
      const fits = box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height
      const isClear = names.every((name) => !overlaps(name, box)) && marks.every((mark, other) => other === index || !overlaps(mark, box))
      if (fits && isClear) names.push(box)
      return fits && isClear
    })
    if (side) group.name = { text, side }
  }
}

/**
 * The marks of the load plot at its size in px: dots that would overlap become one
 * group with a count, at the busiest member's place, and no two marks touch. The
 * busiest marks are named when their words cover no other mark or name. `points`
 * come the busiest first, as `loadPoints` gives them.
 */
export function loadGroups(points: readonly LoadPoint[], width: number, height: number): LoadGroup[] {
  if (width <= 0 || height <= 0) return []
  const anchors = groupDots(points, width, height)
  const groups = anchors.map(({ points: members }): LoadGroup => ({
    key: members[0]!.machine.serverId,
    points: members,
    cpu: members[0]!.cpu,
    memory: members[0]!.memory,
    radius: radiusOf(members),
    hasSessions: members.some((point) => point.machine.sessions > 0),
    label: groupLabel(members),
    name: null,
  }))
  placeNames(anchors, groups, width, height)
  return groups
}
