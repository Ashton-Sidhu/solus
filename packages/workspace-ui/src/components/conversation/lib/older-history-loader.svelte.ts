import { tick } from 'svelte'
import { afterPaint } from '../../../lib/after-paint'
import { COLD_HISTORY_TURNS, OLDER_HISTORY_TURNS } from '@solus/client-core/session-history-page'
import { shouldReadOlderHistory } from './history-prefetch'
import type { EndFollow } from './response-scroll'

interface OlderHistoryLoaderOptions {
  scroll: () => HTMLElement | null
  follower: () => EndFollow | undefined
  hasOlder: () => boolean
  canLoad: () => boolean
  isPaused: () => boolean
  loadPage: (turnLimit: number) => Promise<void>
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
      atEnd: this.options.follower()?.isFollowing ?? false,
    })
  }

  backfill(): Promise<void> | undefined {
    const element = this.options.scroll()
    if (!element || !this.options.hasOlder() || element.clientHeight === 0 || element.scrollHeight > element.clientHeight) return
    return this.load()
  }

  async load(force = false): Promise<void> {
    const { scroll, hasOlder, canLoad, isPaused, loadPage } = this.options
    const element = scroll()
    if (!element || this.pending || !canLoad() || !hasOlder()) return
    if (!force && (element.clientHeight === 0 || isPaused() || this.error || !this.nearTop(element))) return
    this.pending = true
    this.error = ''
    const filling = element.clientHeight > 0 && element.scrollHeight <= element.clientHeight
    if (filling) this.fillsFromEnd = true
    try {
      this.loading = true
      await loadPage(filling ? COLD_HISTORY_TURNS : OLDER_HISTORY_TURNS)
      await tick()
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not load earlier messages.'
    } finally {
      this.loading = false
      this.pending = false
    }
    if (this.error) return
    if (!filling) await afterPaint()
    return this.load()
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
