import { tick } from 'svelte'
import { TranscriptGeometry, type TranscriptRange } from './transcript-geometry'

interface ScrollAnchor { element: Element; top: number }

export interface TranscriptPosition { key: string; offset: number }

const READER_SCROLL_EVENTS = ['wheel', 'touchmove'] as const
const READER_SCROLL_IDLE_MS = 150

export class TranscriptVirtualizer {
  range = $state<TranscriptRange>({ start: 0, end: 0, before: 0, after: 0 })
  revision = $state(0)
  pinnedKeys = $state<string[]>([])
  readonly geometry = new TranscriptGeometry()
  private scroll: HTMLElement | null = null
  private content: HTMLElement | null = null
  private observer: ResizeObserver | null = null
  private nodes = new Map<HTMLElement, string>()
  private frame = 0
  private origin = 0
  private anchor: ScrollAnchor | null = null
  private pendingShift = 0
  private readerScrollUntil = 0
  private metrics: { scrollTop: number; clientHeight: number } | null = null
  private isOpeningAtEnd = false

  constructor(
    private readonly opensAtEnd: () => boolean = () => false,
    private readonly keptRows: () => readonly string[] = () => [],
  ) {}

  connect(scroll: HTMLElement, content: HTMLElement): () => void {
    this.scroll = scroll
    this.content = content
    this.observer = new ResizeObserver((entries) => {
      let changed = false
      let arrived = false
      for (const entry of entries) {
        if (!(entry.target instanceof HTMLElement)) continue
        const key = this.nodes.get(entry.target)
        if (key) {
          const isFirst = !this.geometry.isMeasured(key)
          const rowChanged = this.geometry.measure(key, entry.borderBoxSize[0]?.blockSize ?? entry.target.offsetHeight)
          changed = rowChanged || changed
          arrived = (isFirst && rowChanged) || arrived
        }
      }
      if (changed) {
        this.geometry.rebuild()
        this.revision++
      }
      this.holdAnchor(arrived)
      this.refresh()
    })
    for (const node of this.nodes.keys()) this.observer.observe(node)
    this.observer.observe(scroll)
    scroll.addEventListener('scroll', this.scrolled, { passive: true })
    for (const event of READER_SCROLL_EVENTS) scroll.addEventListener(event, this.readerScrolled, { passive: true })
    document.addEventListener('selectionchange', this.schedule)
    content.addEventListener('focusout', this.schedule)
    this.refresh()
    return () => {
      scroll.removeEventListener('scroll', this.scrolled)
      for (const event of READER_SCROLL_EVENTS) scroll.removeEventListener(event, this.readerScrolled)
      document.removeEventListener('selectionchange', this.schedule)
      content.removeEventListener('focusout', this.schedule)
      this.observer?.disconnect()
      this.observer = null
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.scroll = null
      this.content = null
      this.anchor = null
      this.pendingShift = 0
      this.readerScrollUntil = 0
      this.metrics = null
    }
  }

  setKeys(keys: string[]): void {
    if (keys.length === this.geometry.keys.length && keys.every((key, index) => key === this.geometry.keys[index])) return
    if (!this.geometry.keys.length && keys.length && this.opensAtEnd()) this.isOpeningAtEnd = true
    const anchorKey = this.anchorKey()
    const before = anchorKey === undefined ? undefined : this.geometry.top(anchorKey)
    this.geometry.setKeys(keys)
    const after = anchorKey === undefined ? undefined : this.geometry.top(anchorKey)
    if (before !== undefined && after !== undefined) this.pendingShift += after - before
    this.revision++
    this.rangeFromLastRead()
  }

  private rangeFromLastRead(): void {
    if (!this.metrics) {
      this.refresh()
      return
    }
    const { scrollTop, clientHeight } = this.metrics
    const top = this.isOpeningAtEnd
      ? Math.max(0, this.geometry.total - clientHeight)
      : scrollTop + this.pendingShift - this.origin
    const next = this.geometry.range(top, clientHeight)
    const current = this.range
    if (next.start !== current.start || next.end !== current.end
      || next.before !== current.before || next.after !== current.after) this.range = next
  }

  rendered(): void {
    const keysMoved = this.pendingShift !== 0
    this.pendingShift = 0
    let changed = false
    let arrived = false
    for (const [node, key] of this.nodes) {
      const isFirst = !this.geometry.isMeasured(key)
      const rowChanged = this.geometry.measure(key, node.getBoundingClientRect().height)
      changed = rowChanged || changed
      arrived = (isFirst && rowChanged) || arrived
    }
    if (changed) {
      this.geometry.rebuild()
      this.revision++
    }
    if (this.isOpeningAtEnd && this.scroll) {
      this.isOpeningAtEnd = false
      this.anchor = null
      this.scroll.scrollTop = this.scroll.scrollHeight
    } else this.holdAnchor(keysMoved || arrived)
    this.refresh()
  }

  private readerScrolled = (): void => {
    this.readerScrollUntil = performance.now() + READER_SCROLL_IDLE_MS
  }

  private scrolled = (): void => {
    if (performance.now() < this.readerScrollUntil) this.readerScrolled()
    this.schedule()
  }

  private schedule = (): void => {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.holdAnchor()
      this.refresh()
    })
  }

  private contentTop(element: Element): number {
    return element.getBoundingClientRect().top - this.scroll!.getBoundingClientRect().top + this.scroll!.scrollTop
  }

  private holdAnchor(isNewContent = false): void {
    const anchor = this.anchor
    if (!anchor || !this.scroll) return
    if (!anchor.element.isConnected) {
      this.anchor = null
      return
    }
    const top = this.contentTop(anchor.element)
    if (!Number.isFinite(top)) return
    const shift = top - anchor.top
    const readerScrolling = performance.now() < this.readerScrollUntil
    if (Math.abs(shift) >= 0.5 && (isNewContent || !readerScrolling)) this.scroll.scrollTop += shift
    anchor.top = top
  }

  private pickAnchor(): ScrollAnchor | null {
    if (!this.scroll || !this.content) return null
    const viewportTop = this.scroll.getBoundingClientRect().top
    const find = (parent: Element): Element | null => {
      for (const child of parent.children) {
        if (parent === this.content && !this.nodes.has(child as HTMLElement)) continue
        const rect = child.getBoundingClientRect()
        if (!(rect.bottom > viewportTop)) continue
        if (rect.top >= viewportTop || !child.children.length) return child
        const inner = find(child)
        if (inner) return inner
      }
      return null
    }
    const element = find(this.content)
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
    if (!this.scroll || !this.content || this.scroll.clientHeight === 0) return
    this.origin = this.content.getBoundingClientRect().top - this.scroll.getBoundingClientRect().top + this.scroll.scrollTop
    this.metrics = { scrollTop: this.scroll.scrollTop, clientHeight: this.scroll.clientHeight }
    const next = this.geometry.range(this.scroll.scrollTop + this.pendingShift - this.origin, this.scroll.clientHeight)
    const keyFor = (node: Node | null): string | undefined => {
      const element = node instanceof HTMLElement ? node : node?.parentElement
      return element?.closest<HTMLElement>('[data-transcript-turn-id]')?.dataset.transcriptTurnId
    }
    const pins = new Set<string>(this.keptRows().filter((key) => this.geometry.top(key) !== undefined))
    if (this.content.contains(document.activeElement)) {
      const key = keyFor(document.activeElement)
      if (key) pins.add(key)
    }
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed &&
      (this.content.contains(selection.anchorNode) || this.content.contains(selection.focusNode))) {
      const anchor = keyFor(selection.anchorNode)
      const focus = keyFor(selection.focusNode)
      const start = anchor ? this.geometry.keys.indexOf(anchor) : next.start
      const end = focus ? this.geometry.keys.indexOf(focus) : next.end - 1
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
    const current = this.range
    if (next.start !== current.start || next.end !== current.end
      || next.before !== current.before || next.after !== current.after) this.range = next
    if (!this.pendingShift) this.anchor = this.pickAnchor()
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
