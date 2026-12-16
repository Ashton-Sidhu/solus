import type { SecretField, SecretRequestPrompt } from '@solus/contracts/secret-request'
import { primaryFieldName, sameVaultItemName, type VaultItem } from '@solus/contracts/vault-items'

/**
 * The vault on a `request_secret` card (docs/plans/password-vault.md §6): the
 * machine owner picks an item, or types a value and may save it as an item.
 * Only names cross to the card; the host reads the value. Desktop, web, and
 * mobile use these rules.
 */

/** The item that the agent named, if the vault has one with that name. */
export function suggestedVaultItem(items: readonly VaultItem[], prompt: Pick<SecretRequestPrompt, 'item'>): VaultItem | null {
  const wanted = prompt.item
  return wanted ? items.find((item) => sameVaultItemName(item.name, wanted)) ?? null : null
}

/** Picks the suggested item for each field that the person has not touched. */
export function applySuggestedItems(fields: SecretField[], prompts: readonly SecretRequestPrompt[], items: readonly VaultItem[]): void {
  prompts.forEach((prompt, index) => {
    const field = fields[index]
    if (!prompt.vault || !field || field.item || field.value || field.isDeclined) return
    const item = suggestedVaultItem(items, prompt)
    if (item) field.item = { id: item.id }
  })
}

/** The field of an item that is used: the one chosen, else its secret part. */
export function chosenFieldName(item: VaultItem, field: string | undefined): string | null {
  return field ?? primaryFieldName(item.fieldNames)
}

/** How a typed value is saved when the person turns on "Save to vault": named as the agent named it, else the secret's label, and given to agents without a card. */
export function defaultSaveAs(prompt: Pick<SecretRequestPrompt, 'item' | 'name'>): NonNullable<SecretField['saveAs']> {
  return { name: (prompt.item ?? prompt.name).trim(), alwaysAllowAgents: true }
}

/** What "Always allow agents" does on a saved item. */
export const ALWAYS_ALLOW_AGENTS_HINT = 'Agents that ask for this item get it without a card.'

/** Why the save name cannot be used, or null. The host would keep the value for the agent and skip the save. */
export function saveNameProblem(items: readonly VaultItem[], field: SecretField): string | null {
  if (!field.saveAs || (field.optional && !field.value) || field.item || field.isDeclined) return null
  const { name } = field.saveAs
  if (!name.trim()) return 'Give the item a name.'
  return items.some((item) => sameVaultItemName(item.name, name)) ? 'The vault has an item with this name. Pick it above, or use another name.' : null
}
