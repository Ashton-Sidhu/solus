import { SvelteSet } from 'svelte/reactivity'

export class ListSelection {
  readonly ids = new SvelteSet<string>()
  #lastSelectedId: string | null = null
  #order: string[] = []

  get size(): number {
    return this.ids.size
  }
  get active(): boolean {
    return this.ids.size > 0
  }
  has(id: string): boolean {
    return this.ids.has(id)
  }

  setOrder(ids: string[]): void {
    this.#order = ids
  }

  toggle(id: string, e: MouseEvent | KeyboardEvent): void {
    if (e.shiftKey && this.#lastSelectedId && this.#lastSelectedId !== id) {
      const a = this.#order.indexOf(this.#lastSelectedId)
      const b = this.#order.indexOf(id)
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a < b ? [a, b] : [b, a]
        for (let i = lo; i <= hi; i++) this.ids.add(this.#order[i])
        this.#lastSelectedId = id
        return
      }
    }
    if (this.ids.has(id)) this.ids.delete(id)
    else this.ids.add(id)
    this.#lastSelectedId = id
  }

  selectAllVisible(): void {
    for (const id of this.#order) this.ids.add(id)
  }

  retainVisible(): void {
    const visible = new Set(this.#order)
    for (const id of this.ids) if (!visible.has(id)) this.ids.delete(id)
  }

  clear(): void {
    this.ids.clear()
    this.#lastSelectedId = null
  }
}
