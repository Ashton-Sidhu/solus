
export const PAGE_FILL_MAX_READS = 5
export const PAGE_FILL_MIN_ROWS = 25

export interface PageFillState {
  rows: number
  hasMore: boolean
  reading: boolean
}

export class BoundedPageFill {
  private key: string | null = null
  private reads = 0

  next(key: string, state: PageFillState): boolean {
    if (key !== this.key) {
      this.key = key
      this.reads = 0
    }
    if (state.reading || !state.hasMore || state.rows >= PAGE_FILL_MIN_ROWS) return false
    if (this.reads >= PAGE_FILL_MAX_READS) return false
    this.reads += 1
    return true
  }
}
