import type { OnePasswordItemSummary, OnePasswordMode, VaultItem, VaultItemSource, VaultOnePasswordState, VaultProtection } from '@solus/contracts/vault-items'
import { matchesSearch } from '../../../lib/search-match'

/** The words of the Vault page (docs/plans/password-vault.md §10). */

export function protectionText(protection: VaultProtection): string {
  switch (protection) {
    case 'app': return "Values are encrypted with this computer's key store."
    case 'keychain': return 'Values are kept in the macOS keychain.'
    case 'libsecret': return 'Values are kept in the system keyring.'
    case 'file': return 'Values are kept in a file that only your user can read. This host has no system keyring.'
  }
}

/** A file is the one protection that the person can make stronger, so it shows as a warning. */
export function isWeakProtection(protection: VaultProtection): boolean {
  return protection === 'file'
}

export function itemKindLabel(item: Pick<VaultItem, 'kind'>): string {
  return item.kind === 'linked' ? '1Password' : 'Saved'
}

export function itemSourceText(source: VaultItemSource): string {
  switch (source) {
    case 'manual': return 'Added here'
    case 'request': return 'Saved from an agent request'
    case '1password-link': return 'Linked from 1Password'
    case '1password-import': return 'Imported from 1Password'
    case 'csv-import': return 'Imported from a CSV file'
  }
}

/** The apps that bind the item, each once. */
export function usedByText(item: Pick<VaultItem, 'usedBy'>): string | null {
  const names = [...new Set(item.usedBy.map((use) => use.appName))]
  return names.length > 0 ? `Used by ${names.join(', ')}` : null
}

function modeText(mode: OnePasswordMode): string {
  return mode === 'service-account' ? 'a service account' : 'the 1Password app'
}

/** The 1Password state line. Not connected is an option, not an error. */
export function onePasswordStateText(state: VaultOnePasswordState): string {
  switch (state.status) {
    case 'not-connected': return 'Not connected. Connect to link items from 1Password. Their values stay in 1Password.'
    case 'connected': return `Connected with ${modeText(state.mode)}${state.account ? ` · ${state.account}` : ''}.`
    case 'unreachable': return `Cannot reach 1Password: ${state.reason}`
  }
}

/** The second line of a 1Password item in the picker. */
export function onePasswordItemDetail(item: OnePasswordItemSummary): string {
  return [item.vaultName, item.website].filter(Boolean).join(' · ')
}

/** The picker filters its own rows by title, vault, and website. */
export function filterOnePasswordItems(items: readonly OnePasswordItemSummary[], query: string): OnePasswordItemSummary[] {
  if (!query.trim()) return [...items]
  return items.filter((item) => matchesSearch(`${item.title} ${item.vaultName} ${item.website ?? ''}`, query))
}
