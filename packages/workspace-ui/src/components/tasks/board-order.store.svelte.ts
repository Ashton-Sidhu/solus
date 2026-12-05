import { SvelteMap } from 'svelte/reactivity'
import { z } from 'zod'
import type { BoardRanks } from './lib/board-order'

const STORAGE_KEY = 'solus.tasks.board-ranks'

export class BoardOrderStore {
  #byBoard = new SvelteMap<string, BoardRanks>()

  constructor() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const storedRanks = z.record(z.string(), z.record(z.string(), z.number())).parse(JSON.parse(raw))
        for (const [boardKey, ranks] of Object.entries(storedRanks)) {
          this.#byBoard.set(boardKey, ranks)
        }
      }
    } catch {
    }
  }

  ranksFor(boardKey: string | null): BoardRanks {
    if (!boardKey) return {}
    return this.#byBoard.get(boardKey) ?? {}
  }

  setColumnOrder(boardKey: string | null, orderedIds: string[]): void {
    if (!boardKey) return
    const next = { ...this.ranksFor(boardKey) }
    orderedIds.forEach((id, index) => {
      next[id] = index
    })
    this.#byBoard.set(boardKey, next)
    this.#persist()
  }

  #persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this.#byBoard)))
    } catch {
    }
  }
}

export const boardOrder = new BoardOrderStore()
