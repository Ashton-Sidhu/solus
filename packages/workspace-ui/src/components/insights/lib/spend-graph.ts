import { area, curveMonotoneX, line } from 'd3-shape'
import type { SpendBucket, SpendProvider } from './spend'
import { TICK_SPACING_PX } from './time-ticks'

const MOST_COST_TICKS = 4
const ROUND_STEPS = [1, 2, 5, 10]

export interface SpendFrame {
  width: number
  height: number
  topUsd: number
}

export interface SpendLine {
  id: SpendProvider
  stroke: string
  fill: string
}

export function spendTicks(highestUsd: number): number[] {
  if (highestUsd <= 0) return []
  const wanted = highestUsd / MOST_COST_TICKS
  const power = 10 ** Math.floor(Math.log10(wanted))
  const step = power * (ROUND_STEPS.find((choice) => choice * power >= wanted) ?? 10)
  return Array.from({ length: Math.ceil(highestUsd / step - 1e-9) }, (_, index) => (index + 1) * step)
}

export function bucketX(index: number, count: number, width: number): number {
  return count < 2 ? width / 2 : (index / (count - 1)) * width
}

export function bucketAt(x: number, count: number, width: number): number {
  return Math.min(count - 1, Math.max(0, Math.round((x / width) * (count - 1))))
}

export function costY(usd: number, frame: SpendFrame): number {
  return frame.height * (1 - usd / frame.topUsd)
}

export function spendLines(buckets: SpendBucket[], providers: SpendProvider[], frame: SpendFrame): SpendLine[] {
  return providers.map((id) => {
    const x = (_: SpendBucket, index: number) => bucketX(index, buckets.length, frame.width)
    const y = (bucket: SpendBucket) => costY(bucket.costs[id], frame)
    return {
      id,
      stroke: line<SpendBucket>().x(x).y(y).curve(curveMonotoneX)(buckets) ?? '',
      fill: area<SpendBucket>().x(x).y0(frame.height).y1(y).curve(curveMonotoneX)(buckets) ?? '',
    }
  })
}

export function labelledBuckets(count: number, width: number): number[] {
  if (count < 2) return [0]
  const room = Math.max(2, Math.floor(width / TICK_SPACING_PX))
  const stride = Math.max(1, Math.ceil((count - 1) / room))
  return Array.from({ length: Math.floor((count - 1) / stride) + 1 }, (_, index) => count - 1 - index * stride).reverse()
}
