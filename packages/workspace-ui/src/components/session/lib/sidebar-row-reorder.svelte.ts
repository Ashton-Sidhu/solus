import type { SidebarListItem } from './sidebar-list-items'
import { adjacentDestination, type SidebarOrderSection, type SidebarRowDestination } from './sidebar-order-keys'

export interface SidebarRowMove {
  section: SidebarOrderSection
  rowKey: string
  destination: SidebarRowDestination
}

export interface SidebarRowDragLayout {
  section: SidebarOrderSection
  sourceKey: string
  sourceIndex: number
  sourceHeight: number
  otherKeys: string[]
  slotTops: number[]
  spanTop: number
  spanBottom: number
  grabOffset: number
  container: HTMLElement
}

export interface SidebarRowDragOver {
  isOverSection: boolean
  move: SidebarRowMove | null
}

export function reorderSectionOf(item: SidebarListItem): SidebarOrderSection | null {
  if (item.kind !== 'session' || item.folderKey !== undefined) return null
  return item.section === 'pinned' || item.section === 'sessions' ? item.section : null
}

function rowItem(items: readonly SidebarListItem[], rowKey: string) {
  return items.find((item): item is Extract<SidebarListItem, { kind: 'session' }> =>
    item.kind === 'session' && item.session.key === rowKey)
}

function sectionKeys(items: readonly SidebarListItem[], section: SidebarOrderSection): string[] {
  return items.flatMap((item) => item.kind === 'session' && reorderSectionOf(item) === section ? [item.session.key] : [])
}

export function measureRowDrag(
  items: readonly SidebarListItem[],
  sourceKey: string,
  root: HTMLElement,
  grabClientY: number,
): SidebarRowDragLayout | null {
  const source = rowItem(items, sourceKey)
  const section = source ? reorderSectionOf(source) : null
  if (!section) return null
  const keys = sectionKeys(items, section)
  const sourceIndex = keys.indexOf(sourceKey)
  const rows = keys.map((key) => root.querySelector<HTMLElement>(`[data-sidebar-row-key="${CSS.escape(key)}"]`))
  const container = rows[0]?.parentElement
  if (keys.length < 2 || !container || !rows.every((row): row is HTMLElement => row?.parentElement === container)) return null
  const tops = rows.map((row) => row.offsetTop)
  const sourceHeight = rows[sourceIndex]!.offsetHeight
  const pitch = sourceIndex + 1 < rows.length ? tops[sourceIndex + 1]! - tops[sourceIndex]! : 0
  const spanBottom = tops.at(-1)! + rows.at(-1)!.offsetHeight
  return {
    section,
    sourceKey,
    sourceIndex,
    sourceHeight,
    otherKeys: keys.filter((_, index) => index !== sourceIndex),
    slotTops: [
      ...tops.flatMap((top, index) => index === sourceIndex ? [] : [index < sourceIndex ? top : top - pitch]),
      spanBottom - sourceHeight,
    ],
    spanTop: tops[0]!,
    spanBottom,
    grabOffset: grabClientY - rows[sourceIndex]!.getBoundingClientRect().top,
    container,
  }
}

export function dragMoveAt(layout: SidebarRowDragLayout, clientY: number): SidebarRowDragOver {
  const top = clientY - layout.container.getBoundingClientRect().top - layout.grabOffset
  const center = top + layout.sourceHeight / 2
  const isOverSection = center >= layout.spanTop - layout.sourceHeight / 2 && center <= layout.spanBottom + layout.sourceHeight / 2
  if (!isOverSection) return { isOverSection, move: null }
  let slot = 0
  for (let index = 1; index < layout.slotTops.length; index += 1) {
    if (Math.abs(top - layout.slotTops[index]!) < Math.abs(top - layout.slotTops[slot]!)) slot = index
  }
  if (slot === layout.sourceIndex) return { isOverSection, move: null }
  const destination: SidebarRowDestination = slot < layout.otherKeys.length
    ? { targetKey: layout.otherKeys[slot]!, placement: 'before' }
    : { targetKey: layout.otherKeys.at(-1)!, placement: 'after' }
  return { isOverSection, move: { section: layout.section, rowKey: layout.sourceKey, destination } }
}

export function isSameMove(a: SidebarRowMove | null, b: SidebarRowMove | null): boolean {
  return a?.rowKey === b?.rowKey &&
    a?.destination.targetKey === b?.destination.targetKey &&
    a?.destination.placement === b?.destination.placement
}

export function previewRowMove(items: readonly SidebarListItem[], move: SidebarRowMove): readonly SidebarListItem[] {
  const isRow = (key: string) => (item: SidebarListItem) =>
    item.kind === 'session' && item.session.key === key && reorderSectionOf(item) === move.section
  const from = items.findIndex(isRow(move.rowKey))
  if (from < 0) return items
  const rest = items.toSpliced(from, 1)
  const at = rest.findIndex(isRow(move.destination.targetKey))
  if (at < 0) return items
  return rest.toSpliced(move.destination.placement === 'before' ? at : at + 1, 0, items[from]!)
}

export function keyboardMove(
  items: readonly SidebarListItem[],
  rowKey: string,
  direction: 'up' | 'down',
): SidebarRowMove | null {
  const item = rowItem(items, rowKey)
  const section = item ? reorderSectionOf(item) : null
  if (!section) return null
  const destination = adjacentDestination(sectionKeys(items, section), rowKey, direction)
  return destination ? { section, rowKey, destination } : null
}

export function landRow(root: HTMLElement, rowKey: string): void {
  const row = root.querySelector<HTMLElement>(`[data-sidebar-row-key="${CSS.escape(rowKey)}"] [role="treeitem"]`)
  if (!row || root.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  row.animate(
    [
      { opacity: 0.5, transform: 'scale(1.03)', boxShadow: '0 8px 20px color-mix(in oklch, var(--foreground) 16%, transparent)' },
      { opacity: 1, transform: 'scale(1)' },
    ],
    { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
  )
}

export class SidebarRowReorder {
  folderKey = $state<string | null>(null)
  sourceKey = $state<string | null>(null)
  pending = $state<SidebarRowMove | null>(null)
  isPlacing = $state(false)
  grabClientY = 0
  layout: SidebarRowDragLayout | null = null

  begin(rowKey: string | null, grabClientY: number): void {
    this.folderKey = null
    this.sourceKey = rowKey
    this.pending = null
    this.isPlacing = false
    this.grabClientY = grabClientY
    this.layout = null
  }

  end(): void {
    this.folderKey = null
    this.sourceKey = null
    this.pending = null
    this.isPlacing = false
    this.layout = null
  }
}
