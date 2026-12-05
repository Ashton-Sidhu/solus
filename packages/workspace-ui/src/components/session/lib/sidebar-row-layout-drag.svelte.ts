import { chipInsertionIndex, type SidebarRowLane } from './sidebar-row-layout'

const DRAG_THRESHOLD = 4

function laneOf(value: string | undefined): SidebarRowLane | null {
  if (value === 'hidden') return 'hidden'
  const line = Number(value)
  return value !== undefined && value !== '' && Number.isInteger(line) && line >= 0 ? line : null
}

export class SidebarRowLayoutDrag {
  draggedKey = $state<string | null>(null)
  target = $state<{ lane: SidebarRowLane; insertion: number } | null>(null)
  private press: { key: string; pointerId: number; x: number; y: number } | null = null

  constructor(
    private readonly root: () => HTMLElement | null,
    private readonly onDrop: (key: string, lane: SidebarRowLane, insertion: number) => void,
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
    const gap = this.gapAt(event.clientX, event.clientY)
    if (gap?.lane !== this.target?.lane || gap?.insertion !== this.target?.insertion) this.target = gap
  }

  up(event: PointerEvent): boolean {
    const press = this.press
    if (!press || press.pointerId !== event.pointerId) return false
    const wasDrag = this.draggedKey !== null
    const target = this.target
    this.cancel()
    if (wasDrag && target) this.onDrop(press.key, target.lane, target.insertion)
    return wasDrag
  }

  cancel(): boolean {
    const wasDragging = this.draggedKey !== null
    this.press = null
    this.draggedKey = null
    this.target = null
    return wasDragging
  }

  private gapAt(x: number, y: number): { lane: SidebarRowLane; insertion: number } | null {
    for (const element of this.root()?.querySelectorAll<HTMLElement>('[data-row-lane]') ?? []) {
      const box = element.getBoundingClientRect()
      if (y < box.top || y > box.bottom || x < box.left || x > box.right) continue
      const lane = laneOf(element.dataset.rowLane)
      if (lane === null) return null
      const chips = [...element.querySelectorAll<HTMLElement>('[data-row-chip]')].map((chip) => chip.getBoundingClientRect())
      return { lane, insertion: chipInsertionIndex(chips, x, y) }
    }
    return null
  }
}
