import type { VaultItem } from '@solus/contracts/vault-items'
import { matchesSearch } from '../../../lib/search-match'

export type VaultFilter = 'all' | 'saved' | 'linked' | 'used' | 'always'
export type VaultSort = 'name' | 'updated'

export const VAULT_FILTERS: readonly { value: VaultFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'saved', label: 'Saved' },
  { value: 'linked', label: '1Password' },
  { value: 'used', label: 'Used by apps' },
  { value: 'always', label: 'Always allowed' },
]

function isInFilter(item: VaultItem, filter: VaultFilter): boolean {
  switch (filter) {
    case 'all': return true
    case 'saved': return item.kind === 'saved'
    case 'linked': return item.kind === 'linked'
    case 'used': return item.usedBy.length > 0
    case 'always': return item.alwaysAllowAgents
  }
}

function matchesItem(item: VaultItem, query: string): boolean {
  if (!query.trim()) return true
  const uses = item.usedBy.map((use) => `${use.appName} ${use.secret}`)
  return matchesSearch([item.name, ...item.fieldNames, ...uses].join(' '), query)
}

const nameOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

export function shownItems(items: readonly VaultItem[], filter: VaultFilter, query: string, sort: VaultSort): VaultItem[] {
  const shown = items.filter((item) => isInFilter(item, filter) && matchesItem(item, query))
  return sort === 'name'
    ? shown.sort((a, b) => nameOrder.compare(a.name, b.name))
    : shown.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function filterCounts(items: readonly VaultItem[], query: string) {
  const counts = { all: 0, saved: 0, linked: 0, used: 0, always: 0 } satisfies Record<VaultFilter, number>
  for (const item of items) {
    if (!matchesItem(item, query)) continue
    for (const { value } of VAULT_FILTERS) if (isInFilter(item, value)) counts[value] += 1
  }
  return counts
}

export function usedByCell(item: Pick<VaultItem, 'usedBy'>): string | null {
  const apps = new Set(item.usedBy.map((use) => use.appName))
  if (apps.size === 0) return null
  return apps.size === 1 ? [...apps][0] : `${apps.size} apps`
}

export function itemCountText(shown: number, total: number): string {
  const noun = total === 1 ? 'item' : 'items'
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`
}

export function bulkDeleteParts(items: readonly VaultItem[]) {
  return {
    deletable: items.filter((item) => item.usedBy.length === 0),
    kept: items.filter((item) => item.usedBy.length > 0),
  }
}
