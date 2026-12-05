import type { IntroduceAction } from './fleet-reach'
import type { SceneRect } from './fleet-view'


export interface DragPoint { x: number; y: number }

export interface DragNormal { x: -1 | 0 | 1; y: -1 | 0 | 1 }

export interface DragSnap {
  point: DragPoint
  normal: DragNormal
}

export function snapPoint(from: DragPoint, rect: SceneRect): DragSnap {
  const edges: DragSnap[] = [
    { point: { x: rect.x, y: rect.y + rect.h / 2 }, normal: { x: -1, y: 0 } },
    { point: { x: rect.x + rect.w, y: rect.y + rect.h / 2 }, normal: { x: 1, y: 0 } },
    { point: { x: rect.x + rect.w / 2, y: rect.y }, normal: { x: 0, y: -1 } },
    { point: { x: rect.x + rect.w / 2, y: rect.y + rect.h }, normal: { x: 0, y: 1 } },
  ]
  const distance = (edge: DragSnap) => Math.hypot(edge.point.x - from.x, edge.point.y - from.y)
  return edges.reduce((nearest, edge) => (distance(edge) < distance(nearest) ? edge : nearest))
}

export function dragStart(source: SceneRect, handleSide: 'left' | 'bottom', toward: DragPoint): DragSnap {
  const middle = source.y + source.h / 2
  if (toward.x > source.x + source.w) return { point: { x: source.x + source.w, y: middle }, normal: { x: 1, y: 0 } }
  if (toward.x < source.x || handleSide === 'left') return { point: { x: source.x, y: middle }, normal: { x: -1, y: 0 } }
  return { point: { x: source.x + source.w / 2, y: source.y + source.h }, normal: { x: 0, y: 1 } }
}

export function dragCurve(from: DragPoint, exit: DragNormal, to: DragPoint, entry: DragNormal | null): string {
  const reach = Math.min(120, Math.max(28, Math.hypot(to.x - from.x, to.y - from.y) * 0.4))
  const c1 = { x: from.x + exit.x * reach, y: from.y + exit.y * reach }
  const c2 = entry ? { x: to.x + entry.x * reach, y: to.y + entry.y * reach } : to
  const n = (value: number) => Math.round(value * 10) / 10
  return `M ${n(from.x)} ${n(from.y)} C ${n(c1.x)} ${n(c1.y)}, ${n(c2.x)} ${n(c2.y)}, ${n(to.x)} ${n(to.y)}`
}

export type DragTone = 'ok' | 'no' | 'none'

export interface DragHint {
  text: string
  tone: DragTone
}

export function dragHint(input: {
  action: IntroduceAction | null
  foundName: string | null
  labelOf: (serverId: string) => string
}): DragHint {
  const { action, foundName, labelOf } = input
  if (foundName) return { text: `Add ${foundName}`, tone: 'ok' }
  if (action?.kind === 'introduce') {
    const names = action.targetIds.map(labelOf)
    const text = names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`
    return { text: `Introduce to ${text}`, tone: 'ok' }
  }
  if (action?.kind === 'explain') return { text: 'Cannot introduce here', tone: 'no' }
  return { text: 'Drop on a host or a found machine', tone: 'none' }
}
