import { SvelteMap } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import { importBatches, type ParsedVaultFile } from '@solus/client-core/vault-import'
import type {
  OnePasswordItemSummary,
  VaultImportItem,
  VaultItem,
  VaultItemSaveRequest,
  VaultOnePasswordConnectRequest,
  VaultState,
} from '@solus/contracts/vault-items'

/**
 * The vault of each host on desktop and web (docs/plans/password-vault.md §10):
 * its items with names only, the key protection, and the 1Password state. A
 * `vault.changed` event loads a host's vault again. No value is kept here: a
 * reveal answers its caller and nothing else.
 */

export type HostVault =
  | { status: 'loading'; value: VaultState | null }
  | { status: 'ready'; value: VaultState }
  /** The host refused: only its machine owner has a vault there. */
  | { status: 'refused'; value: null; error: string }
  | { status: 'error'; value: VaultState | null; error: string }

type VaultApi = Pick<HostApi, 'vaultList' | 'vaultItemSave' | 'vaultItemDelete' | 'vaultItemReveal' | 'vaultOnePasswordConnect' | 'vaultOnePasswordDisconnect' | 'vaultOnePasswordItems' | 'vaultImport'>

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

class VaultStore {
  /** By server id. */
  readonly hosts = new SvelteMap<string, HostVault>()
  private readonly sequences = new Map<string, number>()
  private stopWatching: (() => void) | null = null

  private api(serverId: string): VaultApi {
    return serverConnections.apiFor(serverId)
  }

  /** Loads once; `force` loads again. A load that a newer one passed is dropped. */
  async load(serverId: string, options: { force?: boolean } = {}): Promise<void> {
    this.watch()
    const current = this.hosts.get(serverId)
    if (current && !options.force && current.status !== 'error') return
    const sequence = (this.sequences.get(serverId) ?? 0) + 1
    this.sequences.set(serverId, sequence)
    this.hosts.set(serverId, { status: 'loading', value: current?.value ?? null })
    try {
      const value = await this.api(serverId).vaultList()
      if (this.sequences.get(serverId) === sequence) this.hosts.set(serverId, { status: 'ready', value })
    } catch (error) {
      if (this.sequences.get(serverId) !== sequence) return
      const text = errorText(error)
      this.hosts.set(serverId, /owner of this machine/i.test(text) ? { status: 'refused', value: null, error: text } : { status: 'error', value: current?.value ?? null, error: text })
    }
  }

  /** The items of a host that is loaded, else none. */
  items(serverId: string): VaultItem[] {
    return this.hosts.get(serverId)?.value?.items ?? []
  }

  private watch(): void {
    if (this.stopWatching) return
    this.stopWatching = subscribeAllHosts('vault.changed', (serverId) => {
      if (this.hosts.has(serverId)) void this.load(serverId, { force: true })
    })
  }

  private adopt(serverId: string, value: VaultState): void {
    this.hosts.set(serverId, { status: 'ready', value })
  }

  save(serverId: string, request: VaultItemSaveRequest): Promise<VaultItem> {
    return this.api(serverId).vaultItemSave(request)
  }

  delete(serverId: string, itemId: string): Promise<void> {
    return this.api(serverId).vaultItemDelete(itemId)
  }

  /** Puts a saved item in the list at once; the `vault.changed` load follows. */
  showSaved(serverId: string, item: VaultItem): void {
    const value = this.hosts.get(serverId)?.value
    if (!value) return
    const items = value.items.some((existing) => existing.id === item.id)
      ? value.items.map((existing) => (existing.id === item.id ? item : existing))
      : [...value.items, item]
    this.adopt(serverId, { ...value, items })
  }

  /** Takes a deleted item out of the list at once; the `vault.changed` load follows. */
  showDeleted(serverId: string, itemId: string): void {
    const value = this.hosts.get(serverId)?.value
    if (value) this.adopt(serverId, { ...value, items: value.items.filter((item) => item.id !== itemId) })
  }

  /** One value, for its caller only: it is not kept. */
  reveal(serverId: string, itemId: string, field: string): Promise<string> {
    return this.api(serverId).vaultItemReveal({ id: itemId, field })
  }

  async connectOnePassword(serverId: string, request: VaultOnePasswordConnectRequest): Promise<void> {
    this.adopt(serverId, await this.api(serverId).vaultOnePasswordConnect(request))
  }

  async disconnectOnePassword(serverId: string): Promise<void> {
    this.adopt(serverId, await this.api(serverId).vaultOnePasswordDisconnect())
  }

  onePasswordItems(serverId: string): Promise<OnePasswordItemSummary[]> {
    return this.api(serverId).vaultOnePasswordItems()
  }

  /** Sends the chosen items in batches; `onProgress` gets the count sent so far. */
  async import(serverId: string, source: ParsedVaultFile['source'], items: readonly VaultImportItem[], onProgress: (sent: number) => void): Promise<{ imported: number; renamed: number }> {
    const total = { imported: 0, renamed: 0 }
    for (const batch of importBatches(items)) {
      const result = await this.api(serverId).vaultImport({ source, items: batch })
      total.imported += result.imported
      total.renamed += result.renamed
      onProgress(total.imported)
    }
    return total
  }
}

export const vaultStore = new VaultStore()
