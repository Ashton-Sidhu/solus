import { tick } from 'svelte'
import { shouldReadOlderHistory } from './history-prefetch'
import type { createEndFollow } from './response-scroll'

interface OlderHistoryLoaderOptions {
  scroll: () => HTMLElement | null
  follower: () => ReturnType<typeof createEndFollow> | undefined
  hasOlder: () => boolean
  canLoad: () => boolean
  isPaused: () => boolean
  loadPage: () => Promise<void>
}

export class OlderHistoryLoader {
  error = $state('')
  loading = $state(false)
  fillsFromEnd = $state(false)
  private pending = false

  constructor(private readonly options: OlderHistoryLoaderOptions) {}

  private nearTop(element: HTMLElement): boolean {
    return shouldReadOlderHistory({
      scrollTop: element.scrollTop,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      atEnd: this.options.follower()?.atEnd ?? false,
    })
  }

  backfill(): void {
    const element = this.options.scroll()
    if (!element || element.clientHeight === 0 || element.scrollHeight > element.clientHeight) return
    void this.load()
  }

  async load(force = false): Promise<void> {
    const { scroll, follower, hasOlder, canLoad, isPaused, loadPage } = this.options
    const element = scroll()
    if (!element || this.pending || !canLoad() || !hasOlder()) return
    if (!force && (element.clientHeight === 0 || isPaused() || this.error || !this.nearTop(element))) return
    this.pending = true
    this.error = ''
    if (element.clientHeight > 0 && element.scrollHeight <= element.clientHeight) this.fillsFromEnd = true
    else follower()?.hold()
    try {
      this.loading = true
      await loadPage()
      await tick()
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not load earlier messages.'
    } finally {
      this.loading = false
      this.pending = false
    }
    if (!this.error) void this.load()
  }

  async loadAll(loadRest: () => Promise<void>): Promise<void> {
    this.loading = true
    try {
      await loadRest()
    } finally {
      this.loading = false
    }
    await tick()
  }
}
