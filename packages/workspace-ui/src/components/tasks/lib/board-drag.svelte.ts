export interface DropTarget {
  columnId: string
  index: number
}

export interface DragState {
  taskId: string
  from: string
  width: number
  height: number
  offsetX: number
  offsetY: number
  x: number
  y: number
}

interface Wiring {
  columns: () => string[]
  idsIn: (columnId: string) => string[]
  onDrop: (taskId: string, from: string, target: DropTarget) => void
}


const DRAG_THRESHOLD_PX = 5

export class BoardDrag {
  drag = $state<DragState | null>(null)
  target = $state<DropTarget | null>(null)
  flashId = $state<string | null>(null)

  #wiring: Wiring
  #cards = new Map<string, HTMLElement>()
  #columns = new Map<string, HTMLElement>()
  #pending: { taskId: string; from: string; startX: number; startY: number; rect: DOMRect } | null = null
  #onMove?: (event: PointerEvent) => void
  #onUp?: () => void
  #flashTimer?: ReturnType<typeof setTimeout>
  #justDragged = false

  constructor(wiring: Wiring) {
    this.#wiring = wiring
  }

  card = (node: HTMLElement, taskId: string) => {
    this.#cards.set(taskId, node)
    return { destroy: () => this.#cards.delete(taskId) }
  }

  column = (node: HTMLElement, columnId: string) => {
    this.#columns.set(columnId, node)
    return { destroy: () => this.#columns.delete(columnId) }
  }

  press(event: PointerEvent, taskId: string, from: string): void {
    if (event.button !== 0) return
    const node = this.#cards.get(taskId)
    if (!node) return
    this.#pending = { taskId, from, startX: event.clientX, startY: event.clientY, rect: node.getBoundingClientRect() }
    this.#onMove = (moveEvent: PointerEvent) => this.#move(moveEvent)
    this.#onUp = () => this.#release()
    window.addEventListener('pointermove', this.#onMove)
    window.addEventListener('pointerup', this.#onUp)
    window.addEventListener('pointercancel', this.#onUp)
  }

  swallowsClick(): boolean {
    if (!this.#justDragged) return false
    this.#justDragged = false
    return true
  }

  flash(taskId: string): void {
    this.flashId = taskId
    clearTimeout(this.#flashTimer)
    this.#flashTimer = setTimeout(() => {
      if (this.flashId === taskId) this.flashId = null
    }, 650)
  }

  destroy(): void {
    this.#detach()
    clearTimeout(this.#flashTimer)
  }

  #move(event: PointerEvent): void {
    const pending = this.#pending
    if (!pending) return

    if (!this.drag) {
      const travelled =
        Math.abs(event.clientX - pending.startX) + Math.abs(event.clientY - pending.startY)
      if (travelled < DRAG_THRESHOLD_PX) return
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'grabbing'
      this.drag = {
        taskId: pending.taskId,
        from: pending.from,
        width: pending.rect.width,
        height: pending.rect.height,
        offsetX: pending.startX - pending.rect.left,
        offsetY: pending.startY - pending.rect.top,
        x: event.clientX,
        y: event.clientY,
      }
      this.target = {
        columnId: pending.from,
        index: Math.max(0, this.#wiring.idsIn(pending.from).indexOf(pending.taskId)),
      }
      return
    }

    this.drag.x = event.clientX
    this.drag.y = event.clientY
    this.target = this.#hitTest(event.clientX, event.clientY) ?? this.target
  }

  #hitTest(x: number, y: number): DropTarget | null {
    const drag = this.drag
    if (!drag) return null

    let inside: string | null = null
    let nearest: string | null = null
    let bestDistance = Infinity
    for (const columnId of this.#wiring.columns()) {
      const node = this.#columns.get(columnId)
      if (!node) continue
      const rect = node.getBoundingClientRect()
      if (x >= rect.left && x <= rect.right) inside = columnId
      const distance = Math.abs(x - (rect.left + rect.right) / 2)
      if (distance < bestDistance) {
        bestDistance = distance
        nearest = columnId
      }
    }

    const columnId = inside ?? nearest
    if (columnId === null) return null

    const ids = this.#wiring.idsIn(columnId).filter((id) => id !== drag.taskId)
    let index = ids.length
    for (let i = 0; i < ids.length; i++) {
      const node = this.#cards.get(ids[i])
      if (!node) continue
      const rect = node.getBoundingClientRect()
      if (y < rect.top + rect.height / 2) {
        index = i
        break
      }
    }
    return { columnId, index }
  }

  #release(): void {
    this.#detach()
    const drag = this.drag
    const target = this.target
    this.#pending = null
    this.drag = null
    this.target = null
    if (!drag || !target) return
    this.#justDragged = true
    this.#wiring.onDrop(drag.taskId, drag.from, target)
    this.flash(drag.taskId)
  }

  #detach(): void {
    if (this.#onMove) window.removeEventListener('pointermove', this.#onMove)
    if (this.#onUp) {
      window.removeEventListener('pointerup', this.#onUp)
      window.removeEventListener('pointercancel', this.#onUp)
    }
    this.#onMove = undefined
    this.#onUp = undefined
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }
}
