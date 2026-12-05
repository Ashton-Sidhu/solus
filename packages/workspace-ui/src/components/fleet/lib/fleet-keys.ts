
export type FleetDirection = 'up' | 'down' | 'left' | 'right'

export function arrowDirection(key: string): FleetDirection | null {
  switch (key) {
    case 'ArrowUp': return 'up'
    case 'ArrowDown': return 'down'
    case 'ArrowLeft': return 'left'
    case 'ArrowRight': return 'right'
    default: return null
  }
}

export interface FleetStop {
  id: string
  x: number
  y: number
  w: number
  h: number
}

const SIDEWAYS_WEIGHT = 3

export function nextFleetStop(stops: readonly FleetStop[], fromId: string | null, direction: FleetDirection): string | null {
  const from = stops.find((stop) => stop.id === fromId)
  if (!from) return stops[0]?.id ?? null
  const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
  let best: { id: string; score: number } | null = null
  for (const stop of stops) {
    if (stop.id === from.id) continue
    const center = { x: stop.x + stop.w / 2, y: stop.y + stop.h / 2 }
    const along = direction === 'up' ? from.y - center.y
      : direction === 'down' ? center.y - (from.y + from.h)
        : direction === 'left' ? from.x - center.x
          : center.x - (from.x + from.w)
    if (along <= 0) continue
    const sideways = direction === 'up' || direction === 'down' ? Math.abs(center.x - fromCenter.x) : Math.abs(center.y - fromCenter.y)
    const score = along + sideways * SIDEWAYS_WEIGHT
    if (!best || score < best.score) best = { id: stop.id, score }
  }
  return best?.id ?? null
}

export function foundStop<T extends { label: string }>(matches: readonly T[], index: number): T | null {
  if (!matches.length) return null
  const sorted = [...matches].sort((a, b) => a.label.localeCompare(b.label))
  return sorted[((index % sorted.length) + sorted.length) % sorted.length]!
}
