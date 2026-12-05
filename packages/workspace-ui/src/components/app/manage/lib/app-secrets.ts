import type { AppSecretState } from '@solus/contracts/apps'
import type { VaultItem } from '@solus/contracts/vault-items'


export function secretVaultSummary(secrets: readonly Pick<AppSecretState, 'isSet'>[], hostLabel: string): string {
  const set = secrets.filter((secret) => secret.isSet).length
  return `${set} of ${secrets.length} ${secrets.length === 1 ? 'has' : 'have'} a value · in the secret store on ${hostLabel}`
}

export function missingSecretNames(secrets: readonly Pick<AppSecretState, 'name' | 'isSet'>[]): string[] {
  return secrets.filter((secret) => !secret.isSet).map((secret) => secret.name)
}

/** One choice of the vault menu of a secret: an item and one of its fields. */
export interface VaultSecretChoice {
  key: string
  label: string
  item: { id: string; field: string }
}

/** Every field of every vault item; the item's name alone when it has one field (docs/plans/password-vault.md §7.1). */
export function vaultSecretChoices(items: readonly VaultItem[]): VaultSecretChoice[] {
  return items.flatMap((item) => item.fieldNames.map((field) => ({
    key: `${item.id}\u0000${field}`,
    label: item.fieldNames.length > 1 ? `${item.name} › ${field}` : item.name,
    item: { id: item.id, field },
  })))
}

/** What a bound row shows in place of the dots. */
export function boundItemLabel(item: NonNullable<AppSecretState['item']>): string {
  return `${item.name} › ${item.field}${item.kind === 'linked' ? ' (1Password)' : ''}`
}
