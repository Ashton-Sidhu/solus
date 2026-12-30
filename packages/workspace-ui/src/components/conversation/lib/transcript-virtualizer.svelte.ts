import { tick } from 'svelte'
import { afterPaint } from '../../../lib/after-paint'
import { holdScrollTop, type EndFollow } from './response-scroll'
import type { Turn } from './turns'
import { estimateTurnHeight, TranscriptGeometry, type TranscriptRange } from './transcript-geometry'

interface ScrollAnchor { element: Element; top: number }

export interface TranscriptPosition { key: string; offset: number }

const OPENING_OVERSCAN_PX = 320
const DEFAULT_OVERSCAN_PX = 600

export class TranscriptVirtualizer {
  range = $state<TranscriptRange>({ start: 0, end: 0, before: 0, after: 0 })
  revision = $state(0)
  pinnedKeys = $state<string[]>([])
  readonly geometry = new TranscriptGeometry()
  private scroll: HTMLElement | null = null
  private content: HTMLElement | null = null
  private observer: ResizeObserver | null = null
  private nodes = new Map<Element, string>()
  private rowWidth = 0
  private frame = 0
  private origin = 0
  private anchor: ScrollAnchor | null = null
  private pendingShift = 0
  private endDistance: number | null = null
  private metrics: { scrollTop: number; clientHeight: number } | null = null
  private isOpeningAtEnd = false
  private paintPending = false
  private endFollow: () => EndFollow | undefined = () => undefined

  constructor(
    private readonly openingPosition: () => TranscriptPosition | null,
    private readonly keptRows: (ownerDocument: Document) => readonly string[] = () => [],
  ) {}

  connect(scroll: HTMLElement, content: HTMLElement, endFollow: () => EndFollow | undefined = () => undefined): () => void {
    this.scroll = scroll
    this.content = content
    this.endFollow = endFollow
    this.observer = new ResizeObserver((entries) => {
      let changed = false
      let scrollHeightFromObserver: number | undefined
      for (const entry of entries) {
        if (!(entry.target instanceof HTMLElement)) continue
        if (entry.target === this.scroll) {
          scrollHeightFromObserver = entry.contentRect.height
          continue
        }
        const key = this.nodes.get(entry.target)
        if (key) {
          if (entry.contentRect.width > 0) this.rowWidth = entry.contentRect.width
          const rowChanged = this.geometry.measure(key, entry.borderBoxSize[0]?.blockSize ?? entry.target.offsetHeight)
          changed = rowChanged || changed
        }
      }
      if (!this.geometry.keys.length) {
        if (scrollHeightFromObserver !== undefined && scrollHeightFromObserver > 0) {
          this.metrics = { scrollTop: 0, clientHeight: scrollHeightFromObserver }
        }
        return
      }
      if (changed) {
        this.geometry.rebuild()
        this.applyGeometry()
      }
      this.holdPlace()
      if (!this.paintPending) this.refresh()
    })
    for (const node of this.nodes.keys()) this.observer.observe(node)
    this.observer.observe(scroll)
    scroll.addEventListener('scroll', this.schedule, { passive: true })
    content.ownerDocument.addEventListener('selectionchange', this.schedule)
    content.addEventListener('focusout', this.schedule)
    content.style.minHeight = `${this.geometry.total}px`
    if (this.geometry.keys.length && !(this.isOpeningAtEnd && this.nodes.size > 0)) {
      const position = this.openingPosition()
      const top = position && this.geometry.top(position.key)
      if (position && top != null) scroll.scrollTop = this.contentTop(content) + top + position.offset
      else scroll.scrollTop = scroll.scrollHeight
      this.refresh()
    }
    return () => {
      scroll.removeEventListener('scroll', this.schedule)
      content.ownerDocument.removeEventListener('selectionchange', this.schedule)
      content.removeEventListener('focusout', this.schedule)
      this.observer?.disconnect()
      this.observer = null
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.paintPending = false
      this.scroll = null
      this.content = null
      this.endFollow = () => undefined
      this.anchor = null
      this.pendingShift = 0
      this.endDistance = null
      this.metrics = null
    }
  }

  setTurns(turns: Turn[]): void {
    const keys = this.geometry.keys
    if (turns.length === keys.length && turns.every((turn, index) => turn.id === keys[index])) return
    this.paintPending = false
    if (!keys.length && turns.length && this.openingPosition() === null) this.isOpeningAtEnd = true
    const anchorKey = this.anchorKey()
    const before = anchorKey === undefined ? undefined : this.geometry.top(anchorKey)
    const anchorFromEnd = keys.length - (anchorKey === undefined ? 0 : this.geometry.indexOf(anchorKey))
    const total = this.geometry.total
    const startChanged = keys.length > 0 && keys[0] !== turns[0]?.id
    this.geometry.setKeys(turns.map((turn) => turn.id), (index) => estimateTurnHeight(turns[index], this.rowWidth))
    const after = anchorKey === undefined ? undefined : this.geometry.top(anchorKey)
    const anchorJoinedLastTurn = anchorKey !== undefined && after === undefined && !!turns.at(-1)?.parts?.some((part) => part.id === anchorKey)
    if (startChanged || anchorJoinedLastTurn) this.readEndDistance()
    if (before !== undefined && after !== undefined) this.pendingShift += after - before
    else if (this.endDistance !== null) {
      this.pendingShift += this.geometry.total - total
      const replacement = turns[turns.length - anchorFromEnd]?.id
      if (replacement !== undefined && !this.pinnedKeys.includes(replacement)) this.pinnedKeys = [...this.pinnedKeys, replacement]
    }
    this.applyGeometry()
    this.rangeFromLastRead()
  }

  private readEndDistance(): void {
    if (!this.scroll?.clientHeight || !this.content || this.isOpeningAtEnd || this.endFollow()?.isFollowing) return
    this.endDistance ??= this.origin + this.content.getBoundingClientRect().height - this.scroll.scrollTop
  }

  private applyGeometry(): void {
    if (this.content) this.content.style.minHeight = `${this.geometry.total}px`
    this.revision++
  }

  private desiredRange(scrollTop: number, clientHeight: number): TranscriptRange {
    const top = this.isOpeningAtEnd || this.pinsEnd()
      ? Math.max(0, this.geometry.total - clientHeight)
      : scrollTop + this.pendingShift - this.origin
    const overscan = this.isOpeningAtEnd ? OPENING_OVERSCAN_PX : DEFAULT_OVERSCAN_PX
    return this.geometry.range(top, clientHeight, overscan)
  }

  private rangeFromLastRead(): void {
    const clientHeight = this.metrics?.clientHeight ?? (this.isOpeningAtEnd ? Math.max(500, (globalThis.innerHeight || 900) - 160) : 0)
    if (clientHeight === 0) {
      this.refresh()
      return
    }
    const next = this.desiredRange(this.metrics?.scrollTop ?? 0, clientHeight)
    const current = this.range
    if (next.start !== current.start || next.end !== current.end
      || next.before !== current.before || next.after !== current.after) this.range = next
  }

  rendered(): void {
    if (!this.scroll) return
    if (this.paintPending) {
      if (this.pinsEnd()) this.holdPlace()
      return
    }
    this.measureRows()
    this.pendingShift = 0
    const endDistance = this.endDistance
    this.endDistance = null
    if (this.isOpeningAtEnd) {
      this.anchor = null
      this.scroll.scrollTop = this.scroll.scrollHeight
      if (this.coversViewport()) {
        this.isOpeningAtEnd = false
        this.growAfterPaint()
        return
      }
      this.rangeFromLastRead()
      return
    }
    if (endDistance !== null && this.content && !this.anchor?.element.isConnected && !this.endFollow()?.isFollowing) {
      holdScrollTop(this.scroll, this.contentTop(this.content) + this.content.getBoundingClientRect().height - endDistance)
    }
    this.holdPlace()
    this.refresh()
  }

  private measureRows(): void {
    let changed = false
    for (const [node, key] of this.nodes) {
      if (this.geometry.measure(key, node.getBoundingClientRect().height)) changed = true
    }
    if (changed) {
      this.geometry.rebuild()
      this.applyGeometry()
    }
  }

  private growAfterPaint(): void {
    this.paintPending = true
    void afterPaint().then(() => {
      if (!this.paintPending) return
      this.paintPending = false
      this.schedule()
    })
  }

  private coversViewport(): boolean {
    if (!this.scroll) return false
    const clientHeight = this.metrics?.clientHeight || this.scroll.clientHeight
    if (clientHeight === 0) return false
    if (this.range.end < this.geometry.keys.length) return false
    if (this.range.start === 0) return true
    const mountedHeight = this.geometry.offsets[this.range.end] - this.geometry.offsets[this.range.start]
    return mountedHeight >= clientHeight
  }

  private pinsEnd(): boolean {
    const follow = this.endFollow()
    return !!follow?.isFollowing && !follow.isGliding
  }

  private schedule = (): void => {
    if (this.frame || this.paintPending) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.holdPlace()
      this.refresh()
    })
  }

  private contentTop(element: Element): number {
    return element.getBoundingClientRect().top - this.scroll!.getBoundingClientRect().top + this.scroll!.scrollTop
  }

  holdPlace(): void {
    if (!this.scroll) return
    const follow = this.endFollow()
    if (follow?.isGliding) return
    if (follow?.isFollowing) {
      this.anchor = null
      if (follow.isReaderScrolling) return
      const end = Math.max(0, this.scroll.scrollHeight - this.scroll.clientHeight)
      if (Math.abs(this.scroll.scrollTop - end) >= 0.5) holdScrollTop(this.scroll, end)
      return
    }
    const anchor = this.anchor
    if (!anchor) return
    if (!anchor.element.isConnected) {
      this.anchor = null
      return
    }
    const top = this.contentTop(anchor.element)
    if (!Number.isFinite(top)) return
    const shift = top - anchor.top
    if (Math.abs(shift) >= 0.5) holdScrollTop(this.scroll, this.scroll.scrollTop + shift)
    anchor.top = top
  }

  private pickAnchor(): ScrollAnchor | null {
    if (!this.scroll || !this.content) return null
    const viewportTop = this.scroll.getBoundingClientRect().top
    let partlyVisibleParent: Element | null = null
    const findLeaf = (parent: Element): Element | null => {
      for (const child of parent.children) {
        if (parent === this.content && !this.nodes.has(child)) continue
        if (!(child.getBoundingClientRect().bottom > viewportTop)) continue
        if (!child.children.length) return child
        const leaf = findLeaf(child)
        if (leaf) return leaf
        partlyVisibleParent ??= child
      }
      return null
    }
    const element = findLeaf(this.content) ?? partlyVisibleParent
    return element ? this.anchorAt(element) : null
  }

  private anchorAt(element: Element): ScrollAnchor | null {
    const top = this.contentTop(element)
    return Number.isFinite(top) ? { element, top } : null
  }

  private anchorKey(): string | undefined {
    const element = this.anchor?.element
    const row = element?.closest<HTMLElement>('[data-transcript-turn-id]')
    return row ? this.nodes.get(row) : undefined
  }

  private refresh(): void {
    if (!this.scroll || !this.content) return
    const { clientHeight, scrollTop } = this.scroll
    if (!clientHeight) return
    this.origin = this.content.getBoundingClientRect().top - this.scroll.getBoundingClientRect().top + scrollTop
    this.metrics = { scrollTop, clientHeight }
    const next = this.desiredRange(scrollTop, clientHeight)
    this.updatePinnedKeys(this.content, next)
    const current = this.range
    if (next.start !== current.start || next.end !== current.end
      || next.before !== current.before || next.after !== current.after) this.range = next
    if (!this.pendingShift) this.anchor = this.isOpeningAtEnd || this.endFollow()?.isFollowing ? null : this.pickAnchor()
  }

  private updatePinnedKeys(content: HTMLElement, next: TranscriptRange): void {
    const keyFor = (node: Node | null): string | undefined => {
      const element = node instanceof HTMLElement ? node : node?.parentElement
      return element?.closest<HTMLElement>('[data-transcript-turn-id]')?.dataset.transcriptTurnId
    }
    const pins = new Set<string>(this.keptRows(content.ownerDocument).filter((key) => this.geometry.top(key) !== undefined))
    if (content.contains(content.ownerDocument.activeElement)) {
      const key = keyFor(content.ownerDocument.activeElement)
      if (key) pins.add(key)
    }
    const selection = content.ownerDocument.getSelection()
    if (selection && !selection.isCollapsed &&
      (content.contains(selection.anchorNode) || content.contains(selection.focusNode))) {
      const anchor = keyFor(selection.anchorNode)
      const focus = keyFor(selection.focusNode)
      const start = anchor ? this.geometry.indexOf(anchor) : next.start
      const end = focus ? this.geometry.indexOf(focus) : next.end - 1
      for (let index = Math.max(0, Math.min(start, end)); index <= Math.max(start, end); index++) {
        const key = this.geometry.keys[index]
        if (key) pins.add(key)
      }
    }
    const anchorKey = this.anchorKey()
    if (anchorKey) pins.add(anchorKey)
    const pinnedKeys = [...pins]
    if (pinnedKeys.length !== this.pinnedKeys.length || pinnedKeys.some((key, index) => key !== this.pinnedKeys[index])) {
      this.pinnedKeys = pinnedKeys
    }
  }

  row = (node: HTMLElement, key: string) => {
    this.nodes.set(node, key)
    this.observer?.observe(node)
    return { destroy: () => { this.observer?.unobserve(node); this.nodes.delete(node) } }
  }

  top(key: string): number | undefined {
    const top = this.geometry.top(key)
    return top === undefined ? undefined : this.origin + top
  }

  position(): TranscriptPosition | null {
    if (!this.scroll || !this.geometry.keys.length) return null
    const top = Math.max(0, this.scroll.scrollTop - this.origin)
    const index = this.geometry.indexAt(top)
    return { key: this.geometry.keys[index], offset: top - this.geometry.offsets[index] }
  }

  async restore(position: TranscriptPosition, isCancelled: () => boolean = () => false): Promise<boolean> {
    if (this.geometry.top(position.key) === undefined) return false
    await this.reveal(position.key, position.offset, isCancelled)
    return !isCancelled()
  }

  async reveal(key: string, offset = 0, isCancelled: () => boolean = () => false): Promise<void> {
    if (!this.scroll || isCancelled()) return
    const top = this.top(key)
    if (top === undefined) return
    this.scroll.scrollTop = top + offset
    this.refresh()
    await tick()
    if (isCancelled()) return
    const measured = this.top(key)
    if (measured !== undefined && this.scroll) this.scroll.scrollTop = measured + offset
    this.refresh()
    await tick()
  }
}
