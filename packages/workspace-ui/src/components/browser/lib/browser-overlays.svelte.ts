import type { Snippet } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'

export class BrowserOverlays {
  snippets = new SvelteMap<string, Snippet<[number]>>()
  blocking = new SvelteMap<string, Snippet<[number]>>()
  #blockingOwners = new Map<string, Snippet<[number]>>()

  set(key: string, snippet: Snippet<[number]>, blocksSurface = false): void {
    this.snippets.set(key, snippet)
    if (blocksSurface) {
      this.#blockingOwners.set(key, snippet)
      this.blocking.set(key, snippet)
    } else {
      this.#blockingOwners.delete(key)
      this.blocking.delete(key)
    }
  }

  clear(key: string, snippet: Snippet<[number]>): void {
    if (this.snippets.get(key) !== snippet) return
    this.snippets.delete(key)
    if (this.#blockingOwners.get(key) === snippet) {
      this.#blockingOwners.delete(key)
      this.blocking.delete(key)
    }
  }
}

export const browserOverlays = new BrowserOverlays()
