import type { ImportRow } from '@solus/client-core/vault-import'

export interface ImportGroup {
  label: string
  indexes: number[]
}

const NO_GROUP = 'Other items'

export function importGroups(rows: readonly ImportRow[]): ImportGroup[] {
  const groups = new Map<string, number[]>()
  const ungrouped: number[] = []
  rows.forEach((row, index) => {
    const group = row.group?.trim()
    if (!group) {
      ungrouped.push(index)
      return
    }
    const indexes = groups.get(group)
    if (indexes) indexes.push(index)
    else groups.set(group, [index])
  })
  const result = [...groups].map(([label, indexes]) => ({ label, indexes }))
  if (ungrouped.length > 0) result.push({ label: NO_GROUP, indexes: ungrouped })
  return result
}

export function chosenEntries<Entry>(entries: readonly Entry[], selected: ReadonlySet<number>): Entry[] {
  return entries.filter((_, index) => selected.has(index))
}
