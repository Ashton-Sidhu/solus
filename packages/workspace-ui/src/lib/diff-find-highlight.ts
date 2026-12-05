import type { DiffFindMatch } from './diff-state.svelte'


const ALL_HIGHLIGHT = 'solus-diff-find'
const ACTIVE_HIGHLIGHT = 'solus-diff-find-active'

export const CSS_HIGHLIGHT_SUPPORTED =
  'highlights' in CSS &&
  'Highlight' in globalThis &&
  'Range' in globalThis



let registrationCount = 0
let allHighlight: Highlight | null = null
let activeHighlight: Highlight | null = null
let ownerId: number | null = null
let nextOwnerId = 0

function acquireHighlights(): void {
  if (!CSS_HIGHLIGHT_SUPPORTED) return
  if (registrationCount === 0) {
    allHighlight = new Highlight()
    activeHighlight = new Highlight()
    CSS.highlights.set(ALL_HIGHLIGHT, allHighlight)
    CSS.highlights.set(ACTIVE_HIGHLIGHT, activeHighlight)
  }
  registrationCount++
}

function releaseHighlights(): void {
  if (!CSS_HIGHLIGHT_SUPPORTED) return
  registrationCount = Math.max(0, registrationCount - 1)
  if (registrationCount === 0) {
    allHighlight?.clear()
    activeHighlight?.clear()
    CSS.highlights.delete(ALL_HIGHLIGHT)
    CSS.highlights.delete(ACTIVE_HIGHLIGHT)
    allHighlight = null
    activeHighlight = null
    ownerId = null
  }
}

interface RenderedHost {
  id: string
  element: HTMLElement
}

function sameMatch(a: DiffFindMatch | null, b: DiffFindMatch | null): boolean {
  return (
    a !== null &&
    b !== null &&
    a.path === b.path &&
    a.side === b.side &&
    a.lineNo === b.lineNo &&
    a.matchStart === b.matchStart
  )
}



function resolveLineEl(
  shadow: ShadowRoot,
  match: DiffFindMatch,
  diffStyle: 'unified' | 'split',
): HTMLElement | null {
  const sideCol = match.side === 'old' ? '[data-deletions]' : '[data-additions]'
  if (diffStyle === 'split') {
    const col = shadow.querySelector(sideCol) ?? shadow.querySelector('[data-unified]')
    return col?.querySelector<HTMLElement>(`[data-content] [data-line="${match.lineNo}"]`) ?? null
  }
  const col = shadow.querySelector('[data-unified]') ?? shadow.querySelector(sideCol)
  if (!col) return null
  const candidates = col.querySelectorAll<HTMLElement>(`[data-content] [data-line="${match.lineNo}"]`)
  for (const el of candidates) {
    const isDeletion = el.getAttribute('data-line-type') === 'change-deletion'
    if (match.side === 'old' ? isDeletion : !isDeletion) return el
  }
  return candidates.item(0)
}



function buildRange(
  shadow: ShadowRoot,
  match: DiffFindMatch,
  diffStyle: 'unified' | 'split',
): Range | null {
  const lineEl = resolveLineEl(shadow, match, diffStyle)
  if (!lineEl) return null

  const start = match.matchStart
  const end = match.matchStart + match.matchLength
  const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT)

  let acc = 0
  let startNode: Text | null = null
  let startOffset = 0
  let endNode: Text | null = null
  let endOffset = 0

  const firstNode = walker.nextNode()
  let node = firstNode instanceof Text ? firstNode : null
  while (node) {
    const len = node.data.length
    if (startNode === null && start < acc + len) {
      startNode = node
      startOffset = start - acc
    }
    if (end <= acc + len) {
      endNode = node
      endOffset = end - acc
      break
    }
    acc += len
    const nextNode = walker.nextNode()
    node = nextNode instanceof Text ? nextNode : null
  }

  if (!startNode || !endNode) return null
  try {
    const range = new Range()
    range.setStart(startNode, startOffset)
    range.setEnd(endNode, endOffset)
    return range
  } catch {
    return null
  }
}

export class DiffFindHighlighter {
  private readonly ownerId = ++nextOwnerId
  private matchesByPath = new Map<string, DiffFindMatch[]>()
  private activeMatch: DiffFindMatch | null = null

  constructor() {
    acquireHighlights()
  }

  setMatches(matches: DiffFindMatch[]): void {
    const byPath = new Map<string, DiffFindMatch[]>()
    for (const m of matches) {
      const arr = byPath.get(m.path)
      if (arr) arr.push(m)
      else byPath.set(m.path, [m])
    }
    this.matchesByPath = byPath
  }

  setActive(match: DiffFindMatch | null): void {
    this.activeMatch = match
  }

  repaint(renderedItems: RenderedHost[], diffStyle: 'unified' | 'split'): void {
    if (!CSS_HIGHLIGHT_SUPPORTED || !allHighlight || !activeHighlight) return
    if (this.matchesByPath.size === 0 && ownerId !== this.ownerId) return

    ownerId = this.ownerId
    allHighlight.clear()
    activeHighlight.clear()

    for (const host of renderedItems) {
      const matches = this.matchesByPath.get(host.id)
      if (!matches || matches.length === 0) continue
      const shadow = host.element.shadowRoot
      if (!shadow) continue
      for (const match of matches) {
        const range = buildRange(shadow, match, diffStyle)
        if (!range) continue
        if (sameMatch(match, this.activeMatch)) activeHighlight.add(range)
        else allHighlight.add(range)
      }
    }
  }

  clear(): void {
    this.matchesByPath = new Map()
    this.activeMatch = null
    if (ownerId === this.ownerId) {
      allHighlight?.clear()
      activeHighlight?.clear()
      ownerId = null
    }
  }

  destroy(): void {
    this.clear()
    releaseHighlights()
  }
}
