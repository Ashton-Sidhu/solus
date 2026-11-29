import { chipInsertionIndex, SIDEBAR_ROW_LINES, type SidebarRowLine } from './sidebar-row-layout'

/** Pointer travel before a press on a chip becomes a drag, in px. */
const DRAG_THRESHOLD = 4

function lineOf(value: string | undefined): SidebarRowLine | null {
  return SIDEBAR_ROW_LINES.find((line) => line === value) ?? null
}

/**
 * The drag of one chip in the row layout editor. Pointer events, so a mouse,
 * a pen, and a finger drag the same way. Lanes carry `data-row-lane` with
 * their line, and chips `data-row-chip` with their key.
 */
export class SidebarRowLayoutDrag {
  /** The chip being dragged, once the pointer has moved far enough. */
  draggedKey = $state<string | null>(null)
  /** The gap the chip would drop into now. */
  target = $state<{ line: SidebarRowLine; insertion: number } | null>(null)
  private press: { key: string; pointerId: number; x: number; y: number } | null = null

  constructor(
    private readonly root: () => HTMLElement | null,
    private readonly onDrop: (key: string, line: SidebarRowLine, insertion: number) => void,
  ) {}

  down(event: PointerEvent, key: string): void {
    if (event.button !== 0 || this.press) return
    this.press = { key, pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    if (event.currentTarget instanceof Element) event.currentTarget.setPointerCapture(event.pointerId)
  }

  move(event: PointerEvent): void {
    const press = this.press
    if (!press || press.pointerId !== event.pointerId) return
    if (!this.draggedKey && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) return
    this.draggedKey = press.key
    this.target = this.gapAt(event.clientX, event.clientY)
  }

  /** True when the press was a drag, so the click that follows does nothing. */
  up(event: PointerEvent): boolean {
    const press = this.press
    if (!press || press.pointerId !== event.pointerId) return false
    const wasDrag = this.draggedKey !== null
    const target = this.target
    this.cancel()
    if (wasDrag && target) this.onDrop(press.key, target.line, target.insertion)
    return wasDrag
  }

  /** True when a drag was in flight, so its Escape stops here. */
  cancel(): boolean {
    const wasDragging = this.draggedKey !== null
    this.press = null
    this.draggedKey = null
    this.target = null
    return wasDragging
  }

  private gapAt(x: number, y: number): { line: SidebarRowLine; insertion: number } | null {
    for (const lane of this.root()?.querySelectorAll<HTMLElement>('[data-row-lane]') ?? []) {
      const box = lane.getBoundingClientRect()
      if (y < box.top || y > box.bottom || x < box.left || x > box.right) continue
      const line = lineOf(lane.dataset.rowLane)
      if (!line) return null
      const chips = [...lane.querySelectorAll<HTMLElement>('[data-row-chip]')].map((chip) => chip.getBoundingClientRect())
      return { line, insertion: chipInsertionIndex(chips, x, y) }
    }
    return null
  }
}
