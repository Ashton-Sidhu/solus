import { verticalReorder } from '../../../lib/vertical-reorder'
import type { SidebarListItem } from './sidebar-list-items'
import { adjacentDestination, type SidebarOrderSection, type SidebarRowDestination } from './sidebar-order-keys'

export interface SidebarRowMove {
  section: SidebarOrderSection
  rowKey: string
  destination: SidebarRowDestination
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

export function sidebarReorder(
  root: HTMLElement,
  scroller: () => HTMLElement | undefined,
  durationMs: () => number,
  move: (change: SidebarRowMove) => void,
) {
  return verticalReorder(root, {
    nativeDrag: true,
    durationMs,
    source(target, event) {
      if (event.pointerType === 'touch' || target.closest('button, [role="button"], [data-multi-drag]')) return null
      const row = target.closest<HTMLElement>('[role="treeitem"]')
      if (!row || (!row.draggable && row.hasAttribute('data-row-key'))) return null
      return row.closest<HTMLElement>('[data-reorder-section]')
    },
    siblings(source) {
      return Array.from(source.parentElement!.querySelectorAll<HTMLElement>(':scope > [data-reorder-section]'))
        .filter((row) => row.dataset.reorderSection === source.dataset.reorderSection)
    },
    scroller: () => scroller() ?? root,
    move(source, target, placement) {
      const section = source.dataset.reorderSection
      const rowKey = source.dataset.sidebarRowKey
      const targetKey = target.dataset.sidebarRowKey
      if (!rowKey || !targetKey || (section !== 'sessions' && section !== 'pinned') || target.dataset.reorderSection !== section) return
      move({ section, rowKey, destination: { targetKey, placement } })
    },
  })
}

export class SidebarRowReorder {
  folderKey = $state<string | null>(null)
  sourceKey = $state<string | null>(null)

  end(): void {
    this.folderKey = null
    this.sourceKey = null
  }
}
