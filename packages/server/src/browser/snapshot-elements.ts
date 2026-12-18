import type { BrowserElement } from '@solus/contracts/browser-types'
import type { Page } from 'playwright-core'

type FrameRect = BrowserElement['rect'] & { clipped: boolean }
type MeasuredElement = BrowserElement & { rect: FrameRect }
type SnapshotTarget = Pick<BrowserElement, 'ref' | 'role' | 'label' | 'disabled'> & {
  indent: number
  children: SnapshotTarget[]
  elements: MeasuredElement[]
}

const TREE_ENTRY = /^( *)- (')?([a-z][\w-]*)(?: ("(?:[^"\\\n]|\\.)*"|\/.*?\/))?((?: \[[\w-]+(?:=[\w-]+)?\])*) \[ref=((?:f\d+)?e\d+)\](?: \[cursor=pointer\])?(?: \[box=-?\d+,-?\d+,\d+,\d+\])?\2(?=:|$)/gm

function treeLabel(name: string | undefined, quoted: boolean): string {
  if (!name) return ''
  const value = quoted ? name.replaceAll("''", "'") : name
  try {
    const label: string = value.startsWith('"') ? JSON.parse(value) : value
    return label.slice(0, 120).replace(/[\uD800-\uDBFF]$/, '')
  } catch {
    return ''
  }
}

function frameLevels(tree: string, limit: number): SnapshotTarget[][] {
  const levels: SnapshotTarget[][] = [[]]
  const frames: SnapshotTarget[] = []
  const seen = new Set<string>()
  for (const [, spaces, quote, role, name, states, ref] of tree.matchAll(TREE_ENTRY)) {
    if (seen.size >= limit) break
    if (seen.has(ref)) continue
    seen.add(ref)
    const indent = spaces.length
    while (frames.length && frames[frames.length - 1].indent >= indent) frames.pop()
    const target: SnapshotTarget = {
      ref,
      role,
      label: treeLabel(name, !!quote),
      indent,
      children: [],
      elements: [],
    }
    if (states.includes('[disabled]')) target.disabled = true
    frames.at(-1)?.children.push(target)
    const level = (levels[frames.length] ??= [])
    level.push(target)
    if (role === 'iframe') frames.push(target)
  }
  return levels
}

function inspectElement(
  element: Element & { __svelte_meta?: { loc?: BrowserElement['source'] } },
  children: FrameRect[],
) {
  // Method syntax keeps esbuild's name helpers out of code serialized by Playwright.
  const hitTest = {
    contains(ancestor: Element, node: Element | null): boolean {
      while (node) {
        if (node === ancestor) return true
        const root = node.getRootNode()
        node = node.assignedSlot ?? node.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
      }
      return false
    },
    coveredBy(rect: FrameRect): string | undefined {
      if (rect.clipped) return
      const x = rect.x + rect.width / 2
      const y = rect.y + rect.height / 2
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
        rect.clipped = true
        return
      }
      let hit = document.elementFromPoint(x, y)
      while (hit?.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(x, y)
        if (!inner || inner === hit) break
        hit = inner
      }
      if (!hit || this.contains(element, hit) || this.contains(hit, element)) return
      const id = hit.getAttribute('id')
      const firstClass = hit.classList.item(0)
      const suffix = id ? '#' + id : firstClass ? '.' + firstClass : ''
      return (hit.localName + suffix).slice(0, 60)
    },
  }

  const { x, y, width, height } = element.getBoundingClientRect()
  if (!element.isConnected || width <= 0 || height <= 0) return null
  const rect = { x, y, width, height, clipped: false }
  const details: Omit<MeasuredElement, 'ref' | 'role' | 'label' | 'value'> = { rect }
  const identifier = element.getAttribute('data-testid') || element.getAttribute('id')
  if (identifier) details.identifier = identifier.slice(0, 256)
  if (element.matches(':disabled, [aria-disabled="true"]')) details.disabled = true
  const loc = element.__svelte_meta?.loc
  if (loc?.file) {
    details.source = {
      file: loc.file.slice(0, 1024),
      line: Number.isInteger(loc.line) ? loc.line : 0,
      column: Number.isInteger(loc.column) ? loc.column : 0,
    }
  }
  const cover = hitTest.coveredBy(rect)
  if (cover) details.coveredBy = cover

  const projected = []
  if (children.length && (element instanceof HTMLIFrameElement || element instanceof HTMLFrameElement)) {
    const style = getComputedStyle(element)
    const left = element.clientLeft + parseFloat(style.paddingLeft)
    const top = element.clientTop + parseFloat(style.paddingTop)
    const scaleX = width / (element.offsetWidth || width)
    const scaleY = height / (element.offsetHeight || height)
    for (const child of children) {
      const rect = {
        x: x + (left + child.x) * scaleX,
        y: y + (top + child.y) * scaleY,
        width: child.width * scaleX,
        height: child.height * scaleY,
        clipped: child.clipped,
      }
      projected.push({ rect, coveredBy: hitTest.coveredBy(rect) })
    }
  }
  return { details, projected }
}

async function readTarget(page: Page, target: SnapshotTarget, signal: AbortSignal): Promise<void> {
  const { ref, role, label } = target
  const children = target.children.flatMap(child => child.elements)
  const result = await page.locator(`aria-ref=${ref}`).evaluate(
    inspectElement, children.map(child => child.rect), { timeout: 350, signal },
  ).catch(() => null)
  if (!result) return
  const entry: MeasuredElement = { ref, role, label, ...result.details }
  if (target.disabled) entry.disabled = true
  target.elements.push(entry)
  for (const [index, projection] of result.projected.entries()) {
    const child = children[index]
    child.rect = projection.rect
    if (projection.coveredBy) child.coveredBy = projection.coveredBy
    target.elements.push(child)
  }
}

export async function snapshotElements(page: Page, tree: string, maxElements = 120): Promise<BrowserElement[]> {
  const limit = Number.isFinite(maxElements) ? Math.min(Math.trunc(maxElements), 500) : 120
  const levels = frameLevels(tree, limit)
  const signal = AbortSignal.timeout(2000)
  for (let depth = levels.length - 1; depth >= 0; depth--) {
    const targets = levels[depth]
    for (let i = 0; i < targets.length && !signal.aborted; i += 16) {
      await Promise.all(targets.slice(i, i + 16).map(target => readTarget(page, target, signal)))
    }
  }
  return levels[0].flatMap(target => target.elements).map(({ rect, ...element }) => ({
    ...element,
    rect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
  }))
}
