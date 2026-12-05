import type { Edge } from '@xyflow/svelte'


export function flowEdge(source: string, target: string, isDashed: boolean): Edge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    type: 'default',
    selectable: false,
    focusable: false,
    style: isDashed ? 'stroke: var(--hairline-strongest); stroke-dasharray: 4 5;' : undefined,
  }
}

export function canvasTakesTouch(touchCount: number, isTouchDevice: boolean): boolean {
  return !isTouchDevice || touchCount >= 2
}
