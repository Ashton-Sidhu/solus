import { tick } from 'svelte'
import type { ConversationViewState } from './conversation-view-state.svelte'
import { AT_END_PX, settleScroll, type EndFollow } from './response-scroll'
import { hasFrameWithoutHeightIn, waitForFrameHeightsIn } from '../../artifact/lib/artifact-view'

interface ConversationArrivalOptions {
  viewState: ConversationViewState
  scroll: () => HTMLElement | null
  follower: () => EndFollow | undefined
  openingPrompt?: () => ConversationViewState['position']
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
  private hasOpened = false

  constructor(private readonly options: ConversationArrivalOptions) {}

  open(isSameTranscript = false): () => void {
    let cancelled = false
    const { viewState, follower } = this.options
    if (isSameTranscript && this.hasOpened && !this.options.openingSearch()) {
      this.pending = false
      void tick().then(() => {
        if (cancelled) return
        this.isAwayFromEnd = follower()?.isAwayFromEnd ?? false
        void this.options.backfill()
      })
      return () => {
        cancelled = true
        this.pending = true
      }
    }
    this.hasOpened = false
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
        await this.openAtPrompt(element, () => cancelled)
      } else {
        await this.waitFor(rowData, ROW_DATA_WAIT_MS)
        if (cancelled) return
        const target = await this.resolveScrollTarget(element, position, () => cancelled)
        if (cancelled) return
        if (target) await settleScroll(element, target, () => cancelled)
        if (target && await waitForFrameHeightsIn(element, () => cancelled)) await settleScroll(element, target, () => cancelled)
      }
      if (cancelled) return
      this.isAwayFromEnd = follower()?.isAwayFromEnd ?? false
      this.pending = false
      this.hasOpened = true
      if (needsHiddenSettle) void this.options.backfill()
    })
    return () => {
      cancelled = true
      this.pending = true
    }
  }

  private positionTarget(position: NonNullable<ConversationViewState['position']>) {
    return () => {
      const top = this.options.viewState.virtualizer.top(position.key)
      return top === undefined ? undefined : top + position.offset
    }
  }

  private async openAtPrompt(element: HTMLElement, isCancelled: () => boolean): Promise<void> {
    const prompt = this.options.openingPrompt?.()
    if (!prompt) return
    await new Promise(requestAnimationFrame)
    if (isCancelled()) return
    const { viewState, follower } = this.options
    const target = this.positionTarget(prompt)
    follower()?.release()
    await settleScroll(element, target, isCancelled)
    if (isCancelled()) return
    if (target() === undefined || element.scrollHeight - element.clientHeight - element.scrollTop < AT_END_PX) {
      follower()?.jump()
    } else {
      viewState.position = viewState.virtualizer.position()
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
      return this.positionTarget(position)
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
      if (this.options.follower()?.isGliding) {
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
