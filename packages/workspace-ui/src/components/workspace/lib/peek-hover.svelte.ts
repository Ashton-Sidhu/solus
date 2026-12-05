import type { WorkspaceItem } from './workspace-items'

const REST_DELAY = 380
const CLOSE_GRACE = 120

export class PeekHover {
  item = $state<WorkspaceItem | null>(null)
  anchor = $state<HTMLElement | null>(null)
  pinned = $state(false)

  #openTimer: ReturnType<typeof setTimeout> | undefined
  #closeTimer: ReturnType<typeof setTimeout> | undefined

  get open(): boolean {
    return this.item !== null
  }

  enter(item: WorkspaceItem, anchor: HTMLElement): void {
    clearTimeout(this.#closeTimer)
    if (this.pinned) return
    if (this.open) {
      this.#show(item, anchor)
      return
    }
    clearTimeout(this.#openTimer)
    this.#openTimer = setTimeout(() => this.#show(item, anchor), REST_DELAY)
  }

  leave(): void {
    clearTimeout(this.#openTimer)
    if (this.pinned) return
    clearTimeout(this.#closeTimer)
    this.#closeTimer = setTimeout(() => this.close(), CLOSE_GRACE)
  }

  toggle(item: WorkspaceItem, anchor: HTMLElement): void {
    if (this.open) {
      this.close()
      return
    }
    this.#show(item, anchor)
    this.pinned = true
  }

  raise(item: WorkspaceItem): void {
    clearTimeout(this.#openTimer)
    clearTimeout(this.#closeTimer)
    this.item = item
    this.anchor = null
    this.pinned = true
  }

  follow(item: WorkspaceItem, anchor: HTMLElement | null): void {
    if (!this.open || !anchor) return
    this.#show(item, anchor)
  }

  pin(): void {
    if (this.open) this.pinned = true
  }

  close(): void {
    clearTimeout(this.#openTimer)
    clearTimeout(this.#closeTimer)
    this.item = null
    this.anchor = null
    this.pinned = false
  }

  #show(item: WorkspaceItem, anchor: HTMLElement): void {
    clearTimeout(this.#openTimer)
    clearTimeout(this.#closeTimer)
    this.item = item
    this.anchor = anchor
  }
}
