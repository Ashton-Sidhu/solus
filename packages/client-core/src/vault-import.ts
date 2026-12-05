import {
  VAULT_ITEM_NAME_MAX,
  VAULT_VALUE_MAX,
  type OnePasswordItemSummary,
  type VaultFieldValue,
  type VaultImportItem,
  type VaultImportResult,
} from '@solus/contracts/vault-items'

export interface ParsedVaultItem extends VaultImportItem {
  group: string | null
  archived: boolean
}

export interface ParsedVaultFile {
  items: ParsedVaultItem[]
  skipped: number
}

export class VaultImportError extends Error {}

export function importBatches<Item>(items: readonly Item[], size: number): Item[][] {
  const batches: Item[][] = []
  for (let start = 0; start < items.length; start += size) batches.push(items.slice(start, start + size))
  return batches
}

export interface ImportRow {
  name: string
  detail: string
  group: string | null
  startsChecked: boolean
}

export function csvImportRows(items: readonly ParsedVaultItem[]): ImportRow[] {
  return items.map((item) => ({
    name: item.name,
    detail: [item.fields.map((field) => field.name).join(' · '), item.archived ? 'archived' : null].filter(Boolean).join(' · '),
    group: item.group,
    startsChecked: !item.archived,
  }))
}

export function onePasswordImportRows(items: readonly OnePasswordItemSummary[]): ImportRow[] {
  return items.map((item) => ({
    name: item.title,
    detail: [item.vaultName, item.website ?? item.category, item.linkedItemId ? 'linked' : null].filter(Boolean).join(' · '),
    group: item.vaultName,
    startsChecked: item.linkedItemId === null,
  }))
}

export function initialImportSelection(rows: readonly ImportRow[]): Set<number> {
  return new Set(rows.flatMap((row, index) => (row.startsChecked ? [index] : [])))
}

export function importResultText(result: VaultImportResult): string {
  const parts = [`Imported ${result.imported} ${result.imported === 1 ? 'item' : 'items'}.`]
  if (result.renamed > 0) parts.push(`${result.renamed} ${result.renamed === 1 ? 'name was' : 'names were'} taken, so ${result.renamed === 1 ? 'it got' : 'they got'} a number.`)
  if (result.skipped > 0) parts.push(`${result.skipped} ${result.skipped === 1 ? 'item had' : 'items had'} no value to keep.`)
  return parts.join(' ')
}

function itemName(title: string): string {
  return (title.trim() || 'Untitled').slice(0, VAULT_ITEM_NAME_MAX)
}

function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((cells) => cells.some((value) => value.trim()))
}

type CsvColumn = 'name' | 'username' | 'password' | 'notes' | 'website' | 'group' | 'archived'

const CSV_COLUMNS = {
  name: ['title', 'name'],
  username: ['username', 'login_username', 'user name', 'login'],
  password: ['password', 'login_password'],
  notes: ['notes', 'note', 'extra'],
  website: ['url', 'login_uri', 'website'],
  group: ['folder', 'grouping', 'vault'],
  archived: ['archived'],
} satisfies Record<CsvColumn, readonly string[]>

export function parseCsvFile(text: string): ParsedVaultFile {
  const [header, ...rows] = csvRows(text)
  if (!header) throw new VaultImportError('This file is empty.')
  const names = header.map((cell) => cell.trim().toLowerCase())
  const column = (key: CsvColumn) => names.findIndex((name) => CSV_COLUMNS[key].some((header) => header === name))
  const at = { name: column('name'), username: column('username'), password: column('password'), notes: column('notes'), website: column('website'), group: column('group'), archived: column('archived') }
  if (at.password < 0 && at.username < 0) throw new VaultImportError('This CSV file has no password or username column. Export it from your password manager as CSV.')
  const cell = (row: string[], index: number) => (index < 0 ? '' : (row[index] ?? '').trim())
  const items: ParsedVaultItem[] = []
  let skipped = 0
  for (const row of rows) {
    const values: VaultFieldValue[] = [
      { name: 'username', value: cell(row, at.username) },
      { name: 'password', value: row[at.password] ?? '' },
      { name: 'notes', value: cell(row, at.notes) },
    ]
    const fields = values.filter((field) => field.value && field.value.length <= VAULT_VALUE_MAX)
    if (fields.length === 0) {
      skipped += 1
      continue
    }
    const fallback = cell(row, at.website).replace(/^https?:\/\//, '').split('/')[0] || cell(row, at.username)
    items.push({ name: itemName(cell(row, at.name) || fallback), fields, group: cell(row, at.group) || null, archived: /^(true|1|yes)$/i.test(cell(row, at.archived)) })
  }
  return { items, skipped }
}
