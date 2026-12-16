import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  primaryFieldName,
  sameVaultItemName,
  vaultImportRequestSchema,
  vaultItemSaveRequestSchema,
  type VaultChangedEvent,
  type VaultFieldValue,
  type OnePasswordItemRef,
  type VaultImportItem,
  type VaultImportRequest,
  type VaultImportResult,
  type VaultItem,
  type VaultItemSaveRequest,
  type VaultItemSource,
  type VaultItemUse,
  type VaultOnePasswordState,
} from '@solus/contracts/vault-items'
import { AgenticItems } from './agentic-items'
import { getDb, withTx } from '../db'
import { createLogger } from '../logger'
import { dataDir } from '../platform/paths'
import { secretStore, type SecretStore } from '../platform/secrets'

const log = createLogger('vault', 'vault.ts')

/**
 * The vault (docs/plans/password-vault.md): the credentials that the machine
 * owner keeps on this host, for agents and apps. This class owns the
 * `vault_items` rows and the values of saved items; it never decides who may
 * call it. The RPC handlers and `request_secret` check that the caller is the
 * machine owner first.
 */

/** An app secret bound to an item, with the item it names. */
export interface VaultBinding extends VaultItemUse {
  itemId: string
}

/** What the vault reads from 1Password (§5). The values stay in memory for one use. */
export interface OnePasswordSource {
  state(): VaultOnePasswordState
  /** One item's title, field names, and `updatedAt`. The SDK returns values too; they stop here. */
  itemFields(vaultId: string, itemId: string): Promise<{ title: string; fieldNames: string[]; updatedAt: number }>
  /** One field's value, read at the moment of use. */
  resolve(reference: string, field: string): Promise<string>
  itemValues(vaultId: string, itemId: string): Promise<VaultImportItem | null>
}

export interface VaultDeps {
  agentic?: AgenticItems
  secrets?: () => SecretStore
  now?: () => number
  /** Every app binding, for "used by" and a refused delete (§7). */
  bindings?: () => Promise<VaultBinding[]>
  onePassword?: () => OnePasswordSource | null
}

const rowSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['saved', 'linked']),
  reference: z.string().nullable(),
  field_names: z.string(),
  always_allow_agents: z.number(),
  source: z.enum(['manual', 'request', '1password-link', '1password-import', 'csv-import']),
  source_updated_at: z.number().nullable(),
  created_at: z.number(),
  updated_at: z.number(),
})
type ItemRow = z.infer<typeof rowSchema>

const storedValuesSchema = z.object({ fields: z.array(z.object({ name: z.string(), value: z.string() })) })

const COLUMNS = 'id, name, kind, reference, field_names, always_allow_agents, source, source_updated_at, created_at, updated_at'

function secretKey(id: string): string {
  return `vault-item-${id}`
}

function electronPath(id: string): string {
  const dir = join(dataDir(), 'vault-items')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return join(dir, `${id}.bin`)
}

export function onePasswordReference(vaultId: string, itemId: string): string {
  return `op://${vaultId}/${itemId}`
}

/** The person's words for a failure that names no value. */
export class VaultError extends Error {}

export class Vault {
  private stopWatching?: () => void
  private readonly listeners = new Set<(event: VaultChangedEvent) => void>()
  private readonly agentic: AgenticItems | null
  private readonly secrets: () => SecretStore
  private readonly now: () => number
  private readonly bindings: () => Promise<VaultBinding[]>
  private readonly onePassword: () => OnePasswordSource | null

  constructor(deps: VaultDeps = {}) {
    this.agentic = deps.agentic ?? (process.env.SOLUS_VAULT_ITEMS !== undefined
      ? new AgenticItems(process.env.SOLUS_VAULT_PROFILE ?? '', process.env.SOLUS_VAULT_ITEMS)
      : null)
    this.secrets = deps.secrets ?? secretStore
    this.now = deps.now ?? Date.now
    this.bindings = deps.bindings ?? (async () => [])
    this.onePassword = deps.onePassword ?? (() => null)
  }

  get canCacheValues(): boolean {
    return !this.agentic
  }

  onChange(listener: (event: VaultChangedEvent) => void): () => void {
    this.listeners.add(listener)
    if (!this.stopWatching && this.agentic) this.stopWatching = this.agentic.watch(() => this.changed([]))
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        this.stopWatching?.()
        this.stopWatching = undefined
      }
    }
  }

  /** Tells every listener; also for a 1Password change, with no item ids. */
  changed(itemIds: string[]): void {
    for (const listener of this.listeners) {
      try {
        listener({ itemIds })
      } catch (error) {
        log.warn('vault_listener_failed', { error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  async list(): Promise<VaultItem[]> {
    const rows = rowSchema.array().parse(getDb().prepare(`SELECT ${COLUMNS} FROM vault_items ORDER BY name COLLATE NOCASE`).all())
    const bindings = await this.bindings()
    if (!this.agentic) return rows.map((row) => this.toItem(row, bindings))
    const linked = rows.filter(row => row.kind === 'linked').map(row => this.toItem(row, bindings))
    const saved = (await this.agentic.list()).map((item): VaultItem => ({
      id: item.id, name: item.name, kind: 'saved', fieldNames: item.fieldNames,
      alwaysAllowAgents: false, source: item.source, reference: null,
      usedBy: bindings.filter(binding => binding.itemId === item.id).map(({ itemId: _itemId, ...use }) => use),
      createdAt: item.createdAt, updatedAt: item.updatedAt,
    }))
    return [...linked, ...saved].sort((a, b) => a.name.localeCompare(b.name))
  }

  async item(id: string): Promise<VaultItem | null> {
    if (this.agentic) return (await this.list()).find(item => item.id === id) ?? null
    const row = this.row(id)
    return row ? this.toItem(row, await this.bindings()) : null
  }

  async itemNamed(name: string): Promise<VaultItem | null> {
    if (this.agentic) {
      const matches = (await this.list()).filter(item => sameVaultItemName(item.name, name))
      if (matches.length > 1) throw new VaultError('Two vault items have the same name. Rename one before use.')
      return matches[0] ?? null
    }
    const row = this.rowNamed(name)
    return row ? this.toItem(row, await this.bindings()) : null
  }

  /** Linked items with the `updatedAt` of their last read, for the watcher (§8.2). */
  linkedItems(): { id: string; reference: string; sourceUpdatedAt: number | null }[] {
    return rowSchema.array().parse(getDb().prepare(`SELECT ${COLUMNS} FROM vault_items WHERE kind = 'linked'`).all())
      .map((row) => ({ id: row.id, reference: row.reference ?? '', sourceUpdatedAt: row.source_updated_at }))
  }

  /** Records a newer 1Password `updatedAt`; the caller then tells the listeners. */
  markLinkedUpdated(id: string, sourceUpdatedAt: number): void {
    getDb().prepare('UPDATE vault_items SET source_updated_at = ?, updated_at = ? WHERE id = ?').run(sourceUpdatedAt, this.now(), id)
  }

  async save(input: VaultItemSaveRequest, source: VaultItemSource = 'manual'): Promise<VaultItem> {
    const request = vaultItemSaveRequestSchema.parse(input)
    const existing = request.id ? this.row(request.id) : null
    if (this.agentic && request.alwaysAllowAgents) throw new VaultError('Use an Agentic Vault route to grant agent access.')
    const named = this.agentic ? await this.itemNamed(request.name) : this.rowNamed(request.name)
    if (named && named.id !== request.id) throw new VaultError(`An item named "${named.name}" is already in the vault.`)
    if (this.agentic && !request.link && existing?.kind !== 'linked') {
      const current = request.id ? (await this.agentic.list()).find(item => item.id === request.id) : undefined
      const id = await this.agentic.save(request, source, current, this.now())
      this.changed([id])
      const result = await this.item(id)
      if (!result) throw new VaultError('Vault item changed during save.')
      return result
    }
    if (request.id && !existing) throw new VaultError('This item is not in the vault.')
    return this.saveLocal(request, existing, source)
  }

  private async saveLocal(request: VaultItemSaveRequest, existing: ItemRow | null, source: VaultItemSource): Promise<VaultItem> {
    const now = this.now()

    if (existing) {
      if (request.link) throw new VaultError('A link is set when the item is made.')
      if (request.fields && existing.kind === 'linked') throw new VaultError('A linked item keeps its values in 1Password.')
      if (request.fields) this.writeValues(existing.id, request.fields)
      const fieldNames = request.fields ? request.fields.map((field) => field.name) : parseFieldNames(existing.field_names)
      const alwaysAllowAgents = request.alwaysAllowAgents ?? existing.always_allow_agents === 1
      getDb().prepare('UPDATE vault_items SET name = ?, field_names = ?, always_allow_agents = ?, updated_at = ? WHERE id = ?')
        .run(request.name, JSON.stringify(fieldNames), alwaysAllowAgents ? 1 : 0, now, existing.id)
      log.info('vault_item_changed', { itemId: existing.id, values: !!request.fields })
      this.changed([existing.id])
      return (await this.item(existing.id))!
    }

    const id = randomUUID()
    if (request.link) {
      const onePassword = this.onePassword()
      if (!onePassword || onePassword.state().status === 'not-connected') throw new VaultError('Connect 1Password first.')
      const reference = onePasswordReference(request.link.vaultId, request.link.itemId)
      const fields = await onePassword.itemFields(request.link.vaultId, request.link.itemId)
      if (!fields.fieldNames.length) throw new VaultError('This 1Password item has no fields with a value.')
      this.insert({ id, name: request.name, kind: 'linked', reference, fieldNames: fields.fieldNames, alwaysAllowAgents: request.alwaysAllowAgents ?? false, source: '1password-link', sourceUpdatedAt: fields.updatedAt, now })
    } else {
      if (!request.fields) throw new VaultError('Give the item at least one value.')
      this.writeValues(id, request.fields)
      this.insert({ id, name: request.name, kind: 'saved', reference: null, fieldNames: request.fields.map((field) => field.name), alwaysAllowAgents: request.alwaysAllowAgents ?? false, source, sourceUpdatedAt: null, now })
    }
    log.info('vault_item_made', { itemId: id, source })
    this.changed([id])
    return (await this.item(id))!
  }

  async delete(id: string): Promise<void> {
    const row = this.row(id)
    const saved = this.agentic && row?.kind !== 'linked' ? (await this.agentic.list()).find(item => item.id === id) : undefined
    if (!saved && (!row || this.agentic && row.kind !== 'linked')) return
    const users = (await this.bindings()).filter((binding) => binding.itemId === id)
    if (users.length) {
      const apps = [...new Set(users.map((binding) => binding.appName))].join(', ')
      throw new VaultError(`${saved?.name ?? row?.name} is used by ${apps}. Change those app secrets first.`)
    }
    if (this.agentic && saved) {
      await this.agentic.remove(saved)
    } else if (row) {
      getDb().prepare('DELETE FROM vault_items WHERE id = ?').run(id)
      if (row.kind === 'saved') this.secrets().remove(secretKey(id), electronPath(id))
    }
    log.info('vault_item_deleted', { itemId: id })
    this.changed([id])
  }

  /** Every field's value of one item, for one use. A linked item is read from 1Password now. */
  async values(id: string): Promise<VaultFieldValue[]> {
    const row = this.row(id)
    if (this.agentic && row?.kind !== 'linked') {
      const item = (await this.agentic.list()).find(item => item.id === id)
      if (!item) throw new VaultError('This item is not in the vault.')
      return this.agentic.fields(item)
    }
    if (!row) throw new VaultError('This item is not in the vault.')
    if (row.kind === 'saved') {
      const stored = this.secrets().loadJson(secretKey(id), electronPath(id), storedValuesSchema)
      if (!stored) throw new VaultError(`The values of ${row.name} cannot be read on this host.`)
      return stored.fields
    }
    const onePassword = this.onePassword()
    if (!onePassword || onePassword.state().status === 'not-connected') throw new VaultError(`${row.name} is in 1Password, and 1Password is not connected.`)
    const fields: VaultFieldValue[] = []
    for (const name of parseFieldNames(row.field_names)) fields.push({ name, value: await onePassword.resolve(row.reference ?? '', name) })
    return fields
  }

  /** One field's value; with no field named, the secret part of the item (`primaryFieldName`). */
  async value(id: string, field?: string): Promise<string> {
    const row = this.row(id)
    if (this.agentic && row?.kind !== 'linked') {
      const fields = await this.values(id)
      const name = field ?? primaryFieldName(fields.map(entry => entry.name))
      const found = fields.find(entry => entry.name.toLowerCase() === name?.toLowerCase())
      if (!found) throw new VaultError('This field is not in the vault.')
      return found.value
    }
    if (!row) throw new VaultError('This item is not in the vault.')
    const names = parseFieldNames(row.field_names)
    const name = field ? names.find((candidate) => candidate.toLowerCase() === field.toLowerCase()) : primaryFieldName(names)
    if (!name) throw new VaultError(`${row.name} has no field named ${field ?? 'value'}.`)
    if (row.kind === 'linked') {
      const onePassword = this.onePassword()
      if (!onePassword || onePassword.state().status === 'not-connected') throw new VaultError(`${row.name} is in 1Password, and 1Password is not connected.`)
      return await onePassword.resolve(row.reference ?? '', name)
    }
    const found = (await this.values(id)).find((candidate) => candidate.name === name)
    if (!found) throw new VaultError(`${row.name} has no value for ${name}.`)
    return found.value
  }

  async import(input: VaultImportRequest): Promise<VaultImportResult> {
    const request = vaultImportRequestSchema.parse(input)
    const items = request.source === 'csv-import' ? request.items : await this.onePasswordValues(request.items)
    if (this.agentic) {
      const { ids, renamed } = await this.agentic.import(items, request.source, await this.list(), this.now())
      this.changed(ids)
      return { imported: ids.length, renamed, skipped: request.items.length - ids.length }
    }
    let renamed = 0
    const ids: string[] = []
    const now = this.now()
    withTx(() => {
      for (const item of items) {
        const name = this.freeName(item.name)
        if (name !== item.name) renamed += 1
        const id = randomUUID()
        this.insert({ id, name, kind: 'saved', reference: null, fieldNames: item.fields.map((field) => field.name), alwaysAllowAgents: false, source: request.source, sourceUpdatedAt: null, now })
        ids.push(id)
      }
    })
    items.forEach((item, index) => this.writeValues(ids[index], item.fields))
    const skipped = request.items.length - items.length
    log.info('vault_items_imported', { source: request.source, imported: ids.length, renamed, skipped })
    this.changed(ids)
    return { imported: ids.length, renamed, skipped }
  }

  private async onePasswordValues(refs: OnePasswordItemRef[]): Promise<VaultImportItem[]> {
    const onePassword = this.onePassword()
    if (!onePassword || onePassword.state().status === 'not-connected') throw new VaultError('Connect 1Password first.')
    const items: VaultImportItem[] = []
    for (const ref of refs) {
      const item = await onePassword.itemValues(ref.vaultId, ref.itemId)
      if (item) items.push(item)
    }
    return items
  }

  private freeName(name: string): string {
    if (!this.rowNamed(name)) return name
    for (let number = 2; ; number += 1) {
      const candidate = `${name.slice(0, 90)} (${number})`
      if (!this.rowNamed(candidate)) return candidate
    }
  }

  private writeValues(id: string, fields: VaultFieldValue[]): void {
    this.secrets().saveJson(secretKey(id), electronPath(id), { fields })
  }

  private insert(item: { id: string; name: string; kind: 'saved' | 'linked'; reference: string | null; fieldNames: string[]; alwaysAllowAgents: boolean; source: VaultItemSource; sourceUpdatedAt: number | null; now: number }): void {
    getDb().prepare(`INSERT INTO vault_items (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      item.id, item.name, item.kind, item.reference, JSON.stringify(item.fieldNames), item.alwaysAllowAgents ? 1 : 0, item.source, item.sourceUpdatedAt, item.now, item.now,
    )
  }

  private row(id: string): ItemRow | null {
    const row = getDb().prepare(`SELECT ${COLUMNS} FROM vault_items WHERE id = ?`).get(id)
    return row ? rowSchema.parse(row) : null
  }

  private rowNamed(name: string): ItemRow | null {
    const rows = rowSchema.array().parse(getDb().prepare(`SELECT ${COLUMNS} FROM vault_items WHERE name = ? COLLATE NOCASE`).all(name.trim()))
    return rows.find((row) => sameVaultItemName(row.name, name)) ?? null
  }

  private toItem(row: ItemRow, bindings: VaultBinding[]): VaultItem {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      fieldNames: parseFieldNames(row.field_names),
      alwaysAllowAgents: !this.agentic && row.always_allow_agents === 1,
      source: row.source,
      reference: row.reference,
      usedBy: bindings.filter((binding) => binding.itemId === row.id).map(({ itemId: _itemId, ...use }) => use),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}

function parseFieldNames(text: string): string[] {
  const parsed = z.array(z.string()).safeParse(JSON.parse(text))
  return parsed.success ? parsed.data : []
}

let installed: Vault | null = null

/** Installs this process's vault; null removes it (tests). */
export function useVault(next: Vault | null): void {
  installed = next
}

export function vault(): Vault {
  installed ??= new Vault()
  return installed
}
