import { strFromU8, unzipSync } from 'fflate'
import { z } from 'zod'
import {
  VAULT_FIELD_NAME_MAX,
  VAULT_IMPORT_BATCH_MAX,
  VAULT_ITEM_FIELDS_MAX,
  VAULT_ITEM_NAME_MAX,
  VAULT_VALUE_MAX,
  type VaultFieldValue,
  type VaultImportItem,
} from '@solus/contracts/vault-items'

/**
 * Reads an export file in the client (docs/plans/password-vault.md §5.3): a
 * 1Password `.1pux` file (a zip with `export.data`) or a CSV file from a
 * password manager. The file never goes to the host; the person picks items
 * from what this gives, and the client sends them with `vaultImport`.
 *
 * A one-time password is not imported: a saved item has no codes, and its
 * seed is a credential that an agent must not get. Link the item from
 * 1Password to use its codes.
 */

export interface ParsedVaultItem extends VaultImportItem {
  /** The 1Password vault or the CSV folder, to group the list. */
  group: string | null
  archived: boolean
}

export interface ParsedVaultFile {
  source: '1password-import' | 'csv-import'
  items: ParsedVaultItem[]
  /** Items with no value to keep, for example a document. */
  skipped: number
}

export class VaultImportError extends Error {}

export function parseVaultFile(bytes: Uint8Array): ParsedVaultFile {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  return isZip ? parseOnePux(bytes) : parseCsv(strFromU8(bytes))
}

/** The items in groups that one `vaultImport` call takes. */
export function importBatches(items: readonly VaultImportItem[]): VaultImportItem[][] {
  const batches: VaultImportItem[][] = []
  for (let start = 0; start < items.length; start += VAULT_IMPORT_BATCH_MAX) {
    batches.push(items.slice(start, start + VAULT_IMPORT_BATCH_MAX).map(({ name, fields }) => ({ name, fields })))
  }
  return batches
}

/** Collects fields within the limits of an item: names unique without regard to case. */
class FieldList {
  readonly fields: VaultFieldValue[] = []

  add(name: string, value: string | undefined, qualifier?: string): void {
    if (!value || value.length > VAULT_VALUE_MAX || this.fields.length >= VAULT_ITEM_FIELDS_MAX) return
    const base = name.trim().slice(0, VAULT_FIELD_NAME_MAX) || 'value'
    const candidates = [base, qualifier ? `${qualifier.trim()} ${base}`.slice(0, VAULT_FIELD_NAME_MAX) : null].filter((candidate): candidate is string => Boolean(candidate))
    for (let number = 2; candidates.length < 34; number += 1) candidates.push(`${base.slice(0, VAULT_FIELD_NAME_MAX - 4)} ${number}`)
    const taken = new Set(this.fields.map((field) => field.name.toLowerCase()))
    const free = candidates.find((candidate) => !taken.has(candidate.toLowerCase()))
    if (free) this.fields.push({ name: free, value })
  }
}

function itemName(title: string | undefined): string {
  return (title?.trim() || 'Untitled').slice(0, VAULT_ITEM_NAME_MAX)
}

// ─── .1pux ───

/** A section field's value: one kind and its content. A one-time password, an address, and a file are not read. */
const puxValueSchema = z.object({
  concealed: z.string().optional(),
  string: z.string().optional(),
  url: z.string().optional(),
  phone: z.string().optional(),
  menu: z.string().optional(),
  creditCardNumber: z.string().optional(),
  creditCardType: z.string().optional(),
  date: z.number().optional(),
  monthYear: z.number().optional(),
  email: z.object({ email_address: z.string() }).partial().optional(),
  sshKey: z.object({ privateKey: z.string() }).partial().optional(),
})

const puxItemSchema = z.object({
  state: z.string().optional(),
  overview: z.object({ title: z.string().optional() }).optional(),
  details: z.object({
    loginFields: z.array(z.object({ value: z.string().optional(), designation: z.string().optional() })).optional(),
    password: z.string().optional(),
    notesPlain: z.string().optional(),
    sections: z.array(z.object({
      title: z.string().optional(),
      fields: z.array(z.object({ title: z.string().optional(), id: z.string().optional(), value: puxValueSchema.optional() })).optional(),
    })).optional(),
  }).optional(),
})

const puxExportSchema = z.object({
  accounts: z.array(z.object({
    vaults: z.array(z.object({ attrs: z.object({ name: z.string().optional() }).optional(), items: z.array(puxItemSchema).optional() })).optional(),
  })).optional(),
})

type PuxValue = z.infer<typeof puxValueSchema>
type PuxItem = z.infer<typeof puxItemSchema>

function puxFieldValue(value: PuxValue | undefined): string | undefined {
  if (!value) return undefined
  const number = value.date ?? value.monthYear
  return value.concealed ?? value.string ?? value.url ?? value.phone ?? value.menu ?? value.creditCardNumber ?? value.creditCardType
    ?? value.email?.email_address ?? value.sshKey?.privateKey ?? (number === undefined ? undefined : String(number))
}

function puxFields(item: PuxItem): VaultFieldValue[] {
  const list = new FieldList()
  const details = item.details ?? {}
  for (const field of details.loginFields ?? []) {
    if (field.designation === 'username' || field.designation === 'password') list.add(field.designation, field.value)
  }
  list.add('password', details.password)
  for (const section of details.sections ?? []) {
    for (const field of section.fields ?? []) list.add(field.title || field.id || 'value', puxFieldValue(field.value), section.title)
  }
  list.add('notes', details.notesPlain)
  return list.fields
}

function readPuxExport(bytes: Uint8Array): z.infer<typeof puxExportSchema> {
  let exported: Uint8Array | undefined
  try {
    exported = unzipSync(bytes, { filter: (file) => file.name === 'export.data' })['export.data']
  } catch {
    throw new VaultImportError('This file is not a 1Password export that Solus can read.')
  }
  if (!exported) throw new VaultImportError('This zip file is not a 1Password export: it has no export.data.')
  let json: unknown
  try {
    json = JSON.parse(strFromU8(exported))
  } catch {
    throw new VaultImportError('The export.data of this file is not JSON.')
  }
  const parsed = puxExportSchema.safeParse(json)
  if (!parsed.success) throw new VaultImportError('This file is not a 1Password export that Solus can read.')
  return parsed.data
}

function parseOnePux(bytes: Uint8Array): ParsedVaultFile {
  const items: ParsedVaultItem[] = []
  let skipped = 0
  for (const vault of readPuxExport(bytes).accounts?.flatMap((account) => account.vaults ?? []) ?? []) {
    for (const item of vault.items ?? []) {
      const fields = puxFields(item)
      if (fields.length === 0) skipped += 1
      else items.push({ name: itemName(item.overview?.title), fields, group: vault.attrs?.name ?? null, archived: item.state === 'archived' })
    }
  }
  return { source: '1password-import', items, skipped }
}

// ─── CSV ───

/** RFC 4180 rows: quoted cells may hold commas, quotes, and line breaks. */
export function csvRows(text: string): string[][] {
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

/** The header names of 1Password, Bitwarden, LastPass, Chrome, and Safari exports. */
const CSV_COLUMNS = {
  name: ['title', 'name'],
  username: ['username', 'login_username', 'user name', 'login'],
  password: ['password', 'login_password'],
  notes: ['notes', 'note', 'extra'],
  website: ['url', 'login_uri', 'website'],
  group: ['folder', 'grouping', 'vault'],
  archived: ['archived'],
} satisfies Record<CsvColumn, readonly string[]>

function parseCsv(text: string): ParsedVaultFile {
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
    const list = new FieldList()
    list.add('username', cell(row, at.username))
    list.add('password', row[at.password] ?? '')
    list.add('notes', cell(row, at.notes))
    if (list.fields.length === 0) {
      skipped += 1
      continue
    }
    const fallback = cell(row, at.website).replace(/^https?:\/\//, '').split('/')[0] || cell(row, at.username)
    items.push({ name: itemName(cell(row, at.name) || fallback), fields: list.fields, group: cell(row, at.group) || null, archived: /^(true|1|yes)$/i.test(cell(row, at.archived)) })
  }
  return { source: 'csv-import', items, skipped }
}
