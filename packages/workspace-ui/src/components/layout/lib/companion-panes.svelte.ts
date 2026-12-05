import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { PaneEntry, PaneId } from '../../../contexts/workspace/routing/location'

export const COMPANION_EXIT_MS = 140
export const COMPANION_CONTENT_DELAY_MS = 90

export class CompanionPanes {
  ids = $state<PaneId[]>([])
  readonly settled = new SvelteSet<PaneId>()
  private readonly closing = new SvelteSet<PaneId>()
  private readonly retained = new SvelteMap<PaneId, PaneEntry>()
  private readonly timers = new Map<PaneId, ReturnType<typeof setTimeout>>()

  constructor(private readonly reduceMotion: () => boolean) {}

  isClosing(paneId: PaneId): boolean {
    return this.closing.has(paneId)
  }

  entry(paneId: PaneId): PaneEntry | undefined {
    return this.retained.get(paneId)
  }

  sync(live: readonly PaneEntry[]): void {
    const liveIds = new Set(live.map((pane) => pane.id))

    for (const pane of live) {
      this.retained.set(pane.id, pane)
      const isNew = !this.ids.includes(pane.id)
      const isReopened = this.closing.delete(pane.id)
      if (isNew) this.ids.push(pane.id)
      if (isNew || isReopened) this.schedule(pane.id, COMPANION_CONTENT_DELAY_MS, () => this.settled.add(pane.id))
    }

    for (const id of this.ids) {
      if (liveIds.has(id) || this.closing.has(id)) continue
      this.closing.add(id)
      this.settled.delete(id)
      this.schedule(id, COMPANION_EXIT_MS, () => this.remove(id))
    }
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private remove(paneId: PaneId): void {
    const index = this.ids.indexOf(paneId)
    if (index !== -1) this.ids.splice(index, 1)
    this.closing.delete(paneId)
    this.settled.delete(paneId)
    this.retained.delete(paneId)
  }

  private schedule(paneId: PaneId, delay: number, run: () => void): void {
    this.clearTimer(paneId)
    if (this.reduceMotion()) {
      run()
      return
    }
    this.timers.set(
      paneId,
      setTimeout(() => {
        this.timers.delete(paneId)
        run()
      }, delay),
    )
  }

  private clearTimer(paneId: PaneId): void {
    const timer = this.timers.get(paneId)
    if (timer) {
      clearTimeout(timer)
      this.timers.delete(paneId)
    }
  }
}
