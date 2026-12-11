import { afterPaint } from '../../../lib/after-paint'
import { wideRenderRoom } from './html-block-origin'

export class TranscriptSize {
  width = $state(0)
  height = $state(0)
  columnWidth = $state(0)
  readonly wideRoom = $derived(wideRenderRoom(this.width, this.columnWidth))
  readonly gutter = $derived(Math.max(0, (this.width - this.columnWidth) / 2))

  observe(scroll: HTMLElement | null, column: HTMLElement | null): () => void {
    let hasPainted = false
    let pendingWidth: number | undefined
    let pendingHeight: number | undefined
    let pendingColumnWidth: number | undefined
    let cancelled = false
    const flush = () => {
      if (pendingWidth !== undefined) this.width = pendingWidth
      if (pendingHeight !== undefined) this.height = pendingHeight
      if (pendingColumnWidth !== undefined) this.columnWidth = pendingColumnWidth
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === scroll) {
          pendingWidth = entry.contentRect.width
          pendingHeight = entry.contentRect.height
        } else if (entry.target === column) {
          pendingColumnWidth = entry.contentRect.width
        }
      }
      if (hasPainted) flush()
    })
    if (scroll) observer.observe(scroll)
    if (column) observer.observe(column)
    void afterPaint().then(() => {
      if (cancelled) return
      hasPainted = true
      flush()
    })
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }
}
