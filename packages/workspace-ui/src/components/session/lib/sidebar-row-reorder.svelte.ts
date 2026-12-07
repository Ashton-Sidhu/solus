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

export function dropMove(
  items: readonly SidebarListItem[],
  sourceKey: string | null,
  target: SidebarListItem,
  pointerY: number,
  bounds: Pick<DOMRect, 'top' | 'height'>,
): SidebarRowMove | null {
  const source = sourceKey === null ? undefined : rowItem(items, sourceKey)
  const section = source ? reorderSectionOf(source) : null
  if (!source || !section || target.kind !== 'session' || reorderSectionOf(target) !== section) return null
  if (target.session.key === source.session.key) return null
  const placement = pointerY < bounds.top + bounds.height / 2 ? 'before' : 'after'
  return { section, rowKey: source.session.key, destination: { targetKey: target.session.key, placement } }
}

export function keyboardMove(
  items: readonly SidebarListItem[],
  rowKey: string,
  direction: 'up' | 'down',
): SidebarRowMove | null {
  const item = rowItem(items, rowKey)
  const section = item ? reorderSectionOf(item) : null
  if (!section) return null
  const orderedKeys = items.flatMap((candidate) =>
    candidate.kind === 'session' && reorderSectionOf(candidate) === section ? [candidate.session.key] : [])
  const destination = adjacentDestination(orderedKeys, rowKey, direction)
  return destination ? { section, rowKey, destination } : null
}

export class SidebarRowReorder {
  sourceKey = $state<string | null>(null)
  pending = $state<SidebarRowMove | null>(null)

  begin(rowKey: string | null): void {
    this.sourceKey = rowKey
    this.pending = null
  }

  end(): void {
    this.sourceKey = null
    this.pending = null
  }
}
