import { tick } from 'svelte'
import type { ConversationViewState } from './conversation-view-state.svelte'
import { settleScroll, type createEndFollow } from './response-scroll'
import { hasFrameWithoutHeightIn, waitForFrameHeightsIn } from '../../artifact/lib/artifact-view'

interface ConversationArrivalOptions {
  viewState: ConversationViewState
  scroll: () => HTMLElement | null
  follower: () => ReturnType<typeof createEndFollow> | undefined
  openingSearch: () => boolean
  pendingRowData: () => Promise<unknown> | undefined
  onSettled: () => void
}

const ROW_DATA_WAIT_MS = 20

export class ConversationArrival {
  pending = $state(false)
  isAwayFromEnd = $state(false)
  jumpingToEnd = $state(false)

  constructor(private readonly options: ConversationArrivalOptions) {
    this.pending = options.viewState.position !== null
  }

  private settleAtEndImmediately(element: HTMLElement): void {
    this.options.viewState.position = null
    const end = Math.max(0, element.scrollHeight - element.clientHeight)
    if (Math.abs(element.scrollTop - end) > 1) this.options.follower()?.jump()
    this.isAwayFromEnd = false
    this.pending = false
    this.options.onSettled()
  }

  open(): () => void {
    let cancelled = false
    const { viewState, follower } = this.options
    const position = viewState.position
    const needsHiddenSettle = position !== null || this.options.openingSearch()
    this.pending = needsHiddenSettle
    if (position) follower()?.release()
    void tick().then(async () => {
      if (cancelled) return
      const element = this.options.scroll()
      if (!element) return
      if (!needsHiddenSettle && !hasFrameWithoutHeightIn(element)) {
        this.settleAtEndImmediately(element)
        return
      }
      this.pending = true
      await this.waitForRowData()
      if (cancelled) return
      const target = await this.resolveScrollTarget(element, position, () => cancelled)
      if (cancelled) return
      if (target) await settleScroll(element, target, () => cancelled)
      if (target && await waitForFrameHeightsIn(element, () => cancelled)) await settleScroll(element, target, () => cancelled)
      if (cancelled) return
      this.isAwayFromEnd = !(follower()?.atEnd ?? true)
      this.pending = false
      this.options.onSettled()
    })
    return () => {
      cancelled = true
      this.pending = this.options.viewState.position !== null || this.options.openingSearch()
    }
  }

  private async waitForRowData(): Promise<void> {
    const rowData = this.options.pendingRowData()
    if (!rowData) return
    await Promise.race([rowData.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, ROW_DATA_WAIT_MS))])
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
