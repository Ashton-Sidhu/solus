import type { OnePasswordApp, OnePasswordItemSummary, OnePasswordMode, VaultItem, VaultItemSource, VaultItemUse, VaultOnePasswordState, VaultProtection } from '@solus/contracts/vault-items'
import { DAY } from '../../../lib/duration'
import { relativeTime } from '../../../lib/relative-time'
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

export function onePasswordCardText(state: VaultOnePasswordState, linkedCount: number, app: OnePasswordApp | null): string {
  switch (state.status) {
    case 'not-connected': return app?.installed ? 'The 1Password app is on this computer. Connect it, and agents can use your items. The values stay in 1Password.' : 'Link items, and their values stay in 1Password.'
    case 'connected': return [`Connected with ${modeText(state.mode)}`, state.account, `${linkedCount} linked ${linkedCount === 1 ? 'item' : 'items'}`].filter(Boolean).join(' · ')
    case 'unreachable': return `Cannot reach 1Password: ${state.reason}`
  }
}

export function protectionTitle(protection: VaultProtection): string {
  switch (protection) {
    case 'app': return 'Encrypted on this host'
    case 'keychain': return 'macOS keychain'
    case 'libsecret': return 'System keyring'
    case 'file': return 'A private file'
  }
}

export function changedText(timestamp: number, now = Date.now()): string {
  return now - timestamp < 7 * DAY ? `Changed ${relativeTime(timestamp, now)}` : `Changed ${new Date(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

export function itemSheetDetail(item: Pick<VaultItem, 'kind' | 'updatedAt'>, protection: VaultProtection, now = Date.now()): string {
  return `${item.kind === 'linked' ? 'In 1Password, read at each use' : protectionTitle(protection)} · ${changedText(item.updatedAt, now)}`
}

export function itemUseText(use: Pick<VaultItemUse, 'secret' | 'field'>): string {
  return `Gives ${use.secret} from ${use.field}`
}

export function deleteBlockedText(item: Pick<VaultItem, 'usedBy'>): string | null {
  const names = [...new Set(item.usedBy.map((use) => use.appName))]
  if (names.length === 0) return null
  return `${names.join(', ')} ${names.length === 1 ? 'uses' : 'use'} this item, so you cannot delete it.`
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
