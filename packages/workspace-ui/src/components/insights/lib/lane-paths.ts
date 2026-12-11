import type { TimeSelection } from './volume'
import type { LaneMark } from './turn-steps'

const MIN_MARK_PX = 2
const FAILED_END_PX = 3
const NUMBER_MIN_PX = 16

export interface LanePaths {
  marks: string
  failures: string
  numbers: Array<{ x: number; value: number }>
}

function bar(x: number, width: number, height: number): string {
  return `M${x.toFixed(1)} 0h${width.toFixed(1)}v${height}h${(-width).toFixed(1)}z`
}

export function lanePaths(marks: LaneMark[], plotWidth: number, totalMs: number, height: number, numbers: ReadonlyMap<string, number>): LanePaths {
  const paths: LanePaths = { marks: '', failures: '', numbers: [] }
  if (plotWidth <= 0 || totalMs <= 0) return paths
  const scale = plotWidth / totalMs
  let drawnTo = -1
  for (const mark of marks) {
    const x = Math.min(mark.from * scale, plotWidth - MIN_MARK_PX)
    const width = Math.max(MIN_MARK_PX, (mark.to - mark.from) * scale - 1)
    if (x + width > drawnTo) paths.marks += bar(x, width, height)
    if (mark.failed) paths.failures += bar(x + Math.max(0, width - FAILED_END_PX), Math.min(width, FAILED_END_PX), height)
    const number = numbers.get(mark.stepId)
    if (number != null && width >= NUMBER_MIN_PX) paths.numbers.push({ x: x + 6, value: number })
    drawnTo = Math.max(drawnTo, x + width)
  }
  return paths
}

export function laneMarkAt(marks: LaneMark[], at: number, tolerance: number): LaneMark | null {
  let nearest: LaneMark | null = null
  let distance = tolerance
  for (const mark of marks) {
    const away = at < mark.from ? mark.from - at : at > mark.to ? at - mark.to : 0
    if (away > distance) continue
    nearest = mark
    distance = away
    if (away === 0) break
  }
  return nearest
}

export interface PlacedSegment {
  left: number
  width: number
}

export function placeSegment(from: number, to: number, domain: TimeSelection): PlacedSegment | null {
  const span = domain.to - domain.from
  const start = Math.max(from, domain.from)
  const end = Math.min(to, domain.to)
  if (span <= 0 || end < start) return null
  return { left: ((start - domain.from) / span) * 100, width: ((end - start) / span) * 100 }
}
