import { tick } from 'svelte'
import type { ConversationViewState } from './conversation-view-state.svelte'
import { settleScroll, type createEndFollow } from './response-scroll'
import { hasFrameWithoutHeightIn, waitForFrameHeightsIn } from '../../artifact/lib/artifact-view'

interface ConversationArrivalOptions {
  viewState: ConversationViewState
  scroll: () => HTMLElement | null
  follower: () => ReturnType<typeof createEndFollow> | undefined
  openingSearch: () => boolean
  pendingRowData: () => Promise<void> | undefined
  backfill: () => Promise<void> | undefined
}

const ROW_DATA_WAIT_MS = 20
const OPENING_HISTORY_WAIT_MS = 160

export class ConversationArrival {
  pending = $state(true)
  isAwayFromEnd = $state(false)
  jumpingToEnd = $state(false)

  constructor(private readonly options: ConversationArrivalOptions) {}

  open(): () => void {
    let cancelled = false
    const { viewState, follower } = this.options
    const position = viewState.position
    const needsHiddenSettle = position !== null || this.options.openingSearch()
    if (position) follower()?.release()
    void tick().then(async () => {
      if (cancelled) return
      const element = this.options.scroll()
      if (!element) return
      const rowData = this.options.pendingRowData()
      if (!needsHiddenSettle) {
        const end = Math.max(0, element.scrollHeight - element.clientHeight)
        if (Math.abs(element.scrollTop - end) > 1) follower()?.jump()
        const history = this.options.backfill()
        if (history || rowData || hasFrameWithoutHeightIn(element)) {
          await Promise.all([
            this.waitFor(history, OPENING_HISTORY_WAIT_MS),
            this.waitFor(rowData, ROW_DATA_WAIT_MS),
            waitForFrameHeightsIn(element, () => cancelled),
          ])
          if (cancelled) return
          follower()?.jump()
        }
      } else {
        await this.waitFor(rowData, ROW_DATA_WAIT_MS)
        if (cancelled) return
        const target = await this.resolveScrollTarget(element, position, () => cancelled)
        if (cancelled) return
        if (target) await settleScroll(element, target, () => cancelled)
        if (target && await waitForFrameHeightsIn(element, () => cancelled)) await settleScroll(element, target, () => cancelled)
      }
      if (cancelled) return
      this.isAwayFromEnd = !(follower()?.atEnd ?? true)
      this.pending = false
      if (needsHiddenSettle) void this.options.backfill()
    })
    return () => {
      cancelled = true
      this.pending = true
    }
  }

  private async waitFor(read: Promise<void> | undefined, timeoutMs: number): Promise<void> {
    if (!read) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([read.catch(() => undefined), new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) })])
    clearTimeout(timer)
    await tick()
  }

  private async resolveScrollTarget(
    element: HTMLElement,
    position: ConversationViewState['position'],
    isCancelled: () => boolean,
  ): Promise<(() => number | undefined) | undefined> {
    const { viewState, follower } = this.options
    if (this.options.openingSearch()) return undefined
    if (position && await viewState.virtualizer.restore(position, isCancelled)) {
      return () => {
        const top = viewState.virtualizer.top(position.key)
        return top === undefined ? undefined : top + position.offset
      }
    }
    if (isCancelled()) return undefined
    viewState.position = null
    follower()?.jump()
    return () => element.scrollHeight - element.clientHeight
  }

  async jumpToEnd(isVisible: () => boolean): Promise<void> {
    const element = this.options.scroll()
    if (!element) return
    this.isAwayFromEnd = false
    this.jumpingToEnd = true
    const readerInput = new AbortController()
    let readerMoved = false
    for (const event of ['wheel', 'touchstart', 'keydown']) {
      element.addEventListener(event, () => { readerMoved = true }, { passive: true, signal: readerInput.signal })
    }
    const end = () => element.scrollHeight - element.clientHeight
    try {
      if (end() - element.scrollTop > element.clientHeight) {
        element.scrollTop = end() - element.clientHeight
        await new Promise(requestAnimationFrame)
      }
      if (readerMoved || !isVisible()) return
      this.options.follower()?.jump(true)
      if (this.options.follower()?.moving) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            element.removeEventListener('scrollend', done)
            resolve()
          }
          const timer = setTimeout(done, 600)
          element.addEventListener('scrollend', done)
        })
      }
      await settleScroll(element, end, () => readerMoved || !isVisible())
    } finally {
      readerInput.abort()
      this.jumpingToEnd = false
    }
  }
}
