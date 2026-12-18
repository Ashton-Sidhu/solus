import { wideRenderRoom } from './html-block-origin'

export class TranscriptSize {
  width = $state(0)
  height = $state(0)
  columnWidth = $state(0)
  readonly wideRoom = $derived(wideRenderRoom(this.width, this.columnWidth))
  readonly gutter = $derived(Math.max(0, (this.width - this.columnWidth) / 2))

  observe(scroll: HTMLElement | null, column: HTMLElement | null): () => void {
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect
        if (width <= 0) continue
        if (entry.target === scroll) {
          this.width = width
          this.height = height
        } else if (entry.target === column) {
          this.columnWidth = width
        }
      }
    })
    if (scroll) observer.observe(scroll)
    if (column) observer.observe(column)
    return () => observer.disconnect()
  }
}
