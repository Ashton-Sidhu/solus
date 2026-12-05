import type { AppSecretState } from '@solus/contracts/apps'
import type { VaultItem } from '@solus/contracts/vault-items'

/**
 * The words of the Secrets section (docs/plans/apps.md §4.4, §9.2). A value
 * is write-only: the client knows only whether a secret has one.
 */

/** The line beside the section's title: how many secrets have a value, and where the values are. */
export function secretVaultSummary(secrets: readonly Pick<AppSecretState, 'isSet'>[], hostLabel: string): string {
  const set = secrets.filter((secret) => secret.isSet).length
  return `${set} of ${secrets.length} ${secrets.length === 1 ? 'has' : 'have'} a value · in the secret store on ${hostLabel}`
}

/**
 * The names of the secrets the code reads that have no value, for the
 * warning above the table. Every declared secret is one the code reads, so
 * each one without a value makes the calls that read it fail.
 */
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
