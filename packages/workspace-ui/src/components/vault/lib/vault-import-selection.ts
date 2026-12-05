import type { VaultImportItem } from '@solus/contracts/vault-items'
import type { ParsedVaultItem } from '@solus/client-core/vault-import'

/**
 * The list of an import file (docs/plans/password-vault.md §5.3): the items in
 * the groups of the file, each with a checkbox. An archived item starts
 * unchecked: the person put it away, so it is not a credential they use now.
 */

export interface ImportGroup {
  label: string
  /** Indexes into the parsed items, in file order. */
  indexes: number[]
}

const NO_GROUP = 'Other items'

/** The groups in the order that the file gives them; items with no group come last. */
export function importGroups(items: readonly ParsedVaultItem[]): ImportGroup[] {
  const groups = new Map<string, number[]>()
  const ungrouped: number[] = []
  items.forEach((item, index) => {
    const group = item.group?.trim()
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

/** The items that start checked. */
export function defaultSelection(items: readonly ParsedVaultItem[]): number[] {
  return items.flatMap((item, index) => (item.archived ? [] : [index]))
}

/** The checked items, in file order, as `vaultImport` takes them. */
export function chosenItems(items: readonly ParsedVaultItem[], selected: ReadonlySet<number>): VaultImportItem[] {
  return items.flatMap((item, index) => (selected.has(index) ? [{ name: item.name, fields: item.fields }] : []))
}

/** The result line after an import. */
export function importResultText(result: { imported: number; renamed: number }): string {
  const imported = `Imported ${result.imported} ${result.imported === 1 ? 'item' : 'items'}.`
  if (result.renamed === 0) return imported
  return `${imported} ${result.renamed} ${result.renamed === 1 ? 'name was' : 'names were'} taken, so ${result.renamed === 1 ? 'it got' : 'they got'} a number.`
}
