import { PROJECT_PANEL_SECTIONS, QUOTA_PROVIDER_IDS, usageProviderItemId, type PanelSectionId, type ProjectPanelItemId } from '@solus/client-core/project-panel'

export function inPanelOrder<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  const rank = (id: string) => {
    const index = order.indexOf(id)
    return index < 0 ? order.length : index
  }
  return [...items].sort((a, b) => rank(a.id) - rank(b.id))
}

type PanelItem = { id: ProjectPanelItemId }

const usageItems = QUOTA_PROVIDER_IDS.map((provider) => ({ id: usageProviderItemId(provider) }))
const rowGroups = PROJECT_PANEL_SECTIONS.map((section) => ({
  section: section.id,
  rows: section.rows.flatMap(({ id }): PanelItem[] =>
    id === 'environment.usage' ? [{ id }, ...usageItems] : [{ id }],
  ),
}))
const groups: readonly (readonly PanelItem[])[] = [PROJECT_PANEL_SECTIONS, ...rowGroups.map((group) => group.rows)]

export function panelRows(sectionId: PanelSectionId, order: readonly string[]) {
  return inPanelOrder(rowGroups.find((group) => group.section === sectionId)?.rows ?? [], order)
}

// Keep unavailable providers and hidden rows in the order when a visible sibling moves.
export function movePanelItem(order: readonly string[], source: string, target: string) {
  const group = groups.find((items) => items.some(({ id }) => id === source))
  if (!group || source === target) return null
  const peers = inPanelOrder(group, order)
  // Without available providers the chooser shows a single Usage row.
  const groupedUsage = source === 'environment.usage' || target === 'environment.usage'
  const ids: string[] = peers.map(({ id }) => id).filter((id) => !groupedUsage || !id.startsWith('environment.usage.'))
  const from = ids.indexOf(source)
  const to = ids.indexOf(target)
  if (from < 0 || to < 0) return null
  ids.splice(from, 1)
  ids.splice(to, 0, source)
  if (groupedUsage) ids.splice(ids.indexOf('environment.usage') + 1, 0, ...inPanelOrder(usageItems, order).map(({ id }) => id))
  return { order: [...order.filter((id) => !ids.includes(id)), ...ids], after: from < to }
}
