import type { GroupedItem, Turn } from './turns'

export interface TranscriptRange { start: number; end: number; before: number; after: number }

const DEFAULT_TURN_HEIGHT = 240
const MIN_ESTIMATED_TURN_HEIGHT = 96
const MAX_ESTIMATED_TURN_HEIGHT = 2400

function estimateItemHeight(item: GroupedItem): number {
  if (item.kind === 'assistant' || item.kind === 'user') {
    const length = item.message.content.length
    const lines = Math.max(1, Math.ceil(length / 96))
    return 32 + Math.min(840, lines * 21)
  }
  if (item.kind === 'artifact' || item.kind === 'artifact-group' || item.kind === 'plan' || item.kind === 'document' || item.kind === 'review-guide' || item.kind === 'browser-snapshot') {
    return 260
  }
  return 56
}

export function estimateTurnHeight(turn: Turn): number {
  let height = 32
  if (turn.lead) height += Math.min(260, estimateItemHeight(turn.lead))
  if (turn.tools.length > 0 || turn.body.length > 0) height += 44
  for (const item of turn.visibleWhenCollapsed) height += estimateItemHeight(item)
  for (const item of turn.tail) height += estimateItemHeight(item)
  if (turn.images.length > 0) height += 160
  return Math.max(MIN_ESTIMATED_TURN_HEIGHT, Math.min(MAX_ESTIMATED_TURN_HEIGHT, height))
}

export class TranscriptGeometry {
  keys: string[] = []
  offsets: number[] = [0]
  private heights = new Map<string, number>()
  private estimates = new Map<string, number>()
  private firstChanged = 0
  private indices = new Map<string, number>()

  setKeys(keys: string[], estimateAt: (index: number) => number): void {
    const appended = keys.length > this.keys.length && this.keys.every((key, index) => key === keys[index])
    const start = appended ? Math.max(0, this.keys.length - 1) : 0
    this.keys = keys
    if (!appended) {
      this.indices.clear()
      this.estimates.clear()
    }
    for (let index = start; index < keys.length; index++) {
      const key = keys[index]!
      this.indices.set(key, index)
      if (!this.heights.has(key)) this.estimates.set(key, estimateAt(index))
    }
    if (!appended) {
      for (const key of this.heights.keys()) if (!this.indices.has(key)) this.heights.delete(key)
    }
    this.firstChanged = Math.min(this.firstChanged, start)
    this.rebuild()
  }

  private heightFor(key: string): number {
    return this.heights.get(key) ?? this.estimates.get(key) ?? DEFAULT_TURN_HEIGHT
  }

  isMeasured(key: string): boolean {
    return this.heights.has(key)
  }

  measure(key: string, height: number): boolean {
    const index = this.indices.get(key)
    if (index === undefined || !Number.isFinite(height) || height <= 0) return false
    const previous = this.heightFor(key)
    if (Math.abs(previous - height) < 0.5) {
      if (!this.heights.has(key)) this.heights.set(key, previous)
      return false
    }
    this.heights.set(key, height)
    this.firstChanged = Math.min(this.firstChanged, index)
    return true
  }

  rebuild(): void {
    this.offsets.length = this.keys.length + 1
    for (let index = this.firstChanged; index < this.keys.length; index++) {
      this.offsets[index + 1] = this.offsets[index] + this.heightFor(this.keys[index])
    }
    this.firstChanged = this.keys.length
  }

  get total(): number { return this.offsets[this.offsets.length - 1] }
  indexOf(key: string): number {
    return this.indices.get(key) ?? -1
  }

  top(key: string): number | undefined {
    const index = this.indices.get(key)
    return index === undefined ? undefined : this.offsets[index]
  }

  indexAt(offset: number): number {
    let low = 0
    let high = this.keys.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (this.offsets[mid + 1] <= offset) low = mid + 1
      else high = mid
    }
    return Math.min(low, Math.max(0, this.keys.length - 1))
  }

  range(top: number, height: number, overscan = 600): TranscriptRange {
    if (!this.keys.length) return { start: 0, end: 0, before: 0, after: 0 }
    const start = this.indexAt(Math.max(0, top - overscan))
    const end = Math.min(this.keys.length, this.indexAt(top + height + overscan) + 1)
    return { start, end, before: this.offsets[start], after: this.total - this.offsets[end] }
  }

  slots(range: TranscriptRange, pinnedKeys: string[]): Array<{ key: string; index: number; space: number }> {
    const indices = new Set<number>()
    for (let index = range.start; index < Math.min(range.end, this.keys.length); index++) indices.add(index)
    for (const key of pinnedKeys) {
      const index = this.indices.get(key)
      if (index !== undefined) indices.add(index)
    }
    let previousEnd = 0
    return [...indices].sort((a, b) => a - b).map((index) => {
      const slot = { key: this.keys[index], index, space: this.offsets[index] - previousEnd }
      previousEnd = this.offsets[index + 1]
      return slot
    })
  }
}
