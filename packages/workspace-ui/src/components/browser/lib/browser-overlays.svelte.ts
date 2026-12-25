import type { Snippet } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'

export class BrowserOverlays {
  snippets = new SvelteMap<string, Snippet<[number]>>()
  blocking = new SvelteMap<string, Snippet<[number]>>()

  set(key: string, snippet: Snippet<[number]>, blocksSurface = false): void {
    this.snippets.set(key, snippet)
    if (blocksSurface) {
      this.blocking.set(key, snippet)
    } else {
      this.blocking.delete(key)
    }
  }

  clear(key: string, snippet: Snippet<[number]>): void {
    if (this.snippets.get(key) !== snippet) return
    this.snippets.delete(key)
    this.blocking.delete(key)
  }
}

export const browserOverlays = new BrowserOverlays()
