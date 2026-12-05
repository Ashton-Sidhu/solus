import { z } from 'zod'

/**
 * The vault (docs/plans/password-vault.md): the credentials that the machine
 * owner keeps on one host, for agents and apps. A **saved** item keeps its values
 * in the host's secret store; a **linked** item names a 1Password item and the
 * host reads it at each use. No value crosses the client connection except a
 * reveal, a typed value, or an imported value.
 *
 * Not the cloud vault of `./vault.ts`, which keeps connection credentials in a
 * person's Solus account.
 */

export const VAULT_ITEM_NAME_MAX = 100
export const VAULT_FIELD_NAME_MAX = 64
export const VAULT_VALUE_MAX = 8192
export const VAULT_ITEM_FIELDS_MAX = 32
export const VAULT_IMPORT_BATCH_MAX = 100
export const VAULT_ONE_PASSWORD_IMPORT_BATCH_MAX = 20

export const vaultItemNameSchema = z.string().trim().min(1).max(VAULT_ITEM_NAME_MAX)
export const vaultFieldNameSchema = z.string().trim().min(1).max(VAULT_FIELD_NAME_MAX)
export const vaultValueSchema = z.string().min(1).max(VAULT_VALUE_MAX)

export const vaultItemKindSchema = z.enum(['saved', 'linked'])
export type VaultItemKind = z.infer<typeof vaultItemKindSchema>

export const vaultItemSourceSchema = z.enum(['manual', 'request', '1password-link', '1password-import', 'csv-import'])
export type VaultItemSource = z.infer<typeof vaultItemSourceSchema>

/** One field with its value: only on a save, an import, or a reveal. */
export const vaultFieldValueSchema = z.object({ name: vaultFieldNameSchema, value: vaultValueSchema })
export type VaultFieldValue = z.infer<typeof vaultFieldValueSchema>

const vaultFieldValuesSchema = z.array(vaultFieldValueSchema).min(1).max(VAULT_ITEM_FIELDS_MAX)
  .refine((fields) => new Set(fields.map((field) => field.name.toLowerCase())).size === fields.length, 'Two fields have the same name.')

/** An app secret bound to an item (§7). */
export interface VaultItemUse {
  appId: string
  appName: string
  secret: string
  field: string
}

/** One item as a client sees it: names only, never a value. */
export interface VaultItem {
  id: string
  name: string
  kind: VaultItemKind
  fieldNames: string[]
  alwaysAllowAgents: boolean
  source: VaultItemSource
  /** A linked item: its 1Password item, as `op://<vault>/<item>`. */
  reference: string | null
  usedBy: VaultItemUse[]
  createdAt: number
  updatedAt: number
}

/** What keeps the saved values on this host (§4.2). */
export type VaultProtection = 'app' | 'keychain' | 'libsecret' | 'file'

export type OnePasswordMode = 'service-account' | 'desktop'

export const ONE_PASSWORD_SERVICE_ACCOUNT_URL = 'https://my.1password.com/developer-tools/infrastructure-secrets/serviceaccount/'

export function isOnePasswordServiceAccountToken(text: string): boolean {
  return /^ops_\S{20,}$/.test(text.trim())
}

export type VaultOnePasswordState =
  | { status: 'not-connected' }
  | { status: 'connected'; mode: OnePasswordMode; account: string | null }
  /** Connected before, but 1Password does not answer now; `reason` is for the person. */
  | { status: 'unreachable'; mode: OnePasswordMode; account: string | null; reason: string }

export interface OnePasswordAppAccount {
  id: string
  address: string
  email: string
}

export interface OnePasswordApp {
  installed: boolean
  accounts: OnePasswordAppAccount[]
}

export const ONE_PASSWORD_DOWNLOAD_URL = 'https://1password.com/downloads/'

export interface VaultState {
  items: VaultItem[]
  protection: VaultProtection
  onePassword: VaultOnePasswordState
  onePasswordApp: OnePasswordApp | null
}

/**
 * Makes an item, or changes the one that `id` names. A saved item takes
 * `fields`: they replace its values; left out, they stay. A linked item takes
 * `link` when it is made. `name` and `alwaysAllowAgents` change either kind.
 */
export const vaultItemSaveRequestSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: vaultItemNameSchema,
  fields: vaultFieldValuesSchema.optional(),
  link: z.object({ vaultId: z.string().min(1).max(128), itemId: z.string().min(1).max(128) }).strict().optional(),
  alwaysAllowAgents: z.boolean().optional(),
}).strict().refine((request) => !(request.fields && request.link), 'An item has values or a link, not both.')
export type VaultItemSaveRequest = z.infer<typeof vaultItemSaveRequestSchema>

export const vaultItemRevealRequestSchema = z.object({ id: z.string().min(1).max(64), field: vaultFieldNameSchema }).strict()
export type VaultItemRevealRequest = z.infer<typeof vaultItemRevealRequestSchema>

export const vaultOnePasswordConnectRequestSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('service-account'), token: z.string().trim().min(1).max(4096) }).strict(),
  /** The account name or id as the 1Password app shows it. */
  z.object({ mode: z.literal('desktop'), account: z.string().trim().min(1).max(256) }).strict(),
])
export type VaultOnePasswordConnectRequest = z.infer<typeof vaultOnePasswordConnectRequestSchema>

/** One 1Password item in the picker: no field names and no values (§5.2). */
export interface OnePasswordItemSummary {
  vaultId: string
  vaultName: string
  itemId: string
  title: string
  category: string
  /** The first website of a login, for the picker line. */
  website: string | null
  updatedAt: number
  /** The vault item that links it now, if any. */
  linkedItemId: string | null
}

export const vaultImportItemSchema = z.object({
  name: vaultItemNameSchema,
  fields: vaultFieldValuesSchema,
}).strict()
export type VaultImportItem = z.infer<typeof vaultImportItemSchema>

export const onePasswordItemRefSchema = z.object({
  vaultId: z.string().min(1).max(64),
  itemId: z.string().min(1).max(64),
}).strict()
export type OnePasswordItemRef = z.infer<typeof onePasswordItemRefSchema>

export const vaultImportRequestSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('csv-import'),
    items: z.array(vaultImportItemSchema).min(1).max(VAULT_IMPORT_BATCH_MAX),
  }).strict(),
  z.object({
    source: z.literal('1password-import'),
    items: z.array(onePasswordItemRefSchema).min(1).max(VAULT_ONE_PASSWORD_IMPORT_BATCH_MAX),
  }).strict(),
])
export type VaultImportRequest = z.infer<typeof vaultImportRequestSchema>

export interface VaultImportResult {
  imported: number
  renamed: number
  skipped: number
}

/** `vault.changed`: something in the vault changed. It holds no values; a client lists again. */
export interface VaultChangedEvent {
  itemIds: string[]
}

/** The field that a single value comes from when nobody chose one: the secret part of a login or key. */
export function primaryFieldName(fieldNames: string[]): string | null {
  const preferred = ['password', 'credential', 'token', 'api key', 'secret', 'key', 'value']
  for (const name of preferred) {
    const found = fieldNames.find((field) => field.toLowerCase() === name)
    if (found) return found
  }
  return fieldNames[0] ?? null
}

/** Names are unique without regard to case, so an agent's `item` finds it as the person wrote it. */
export function sameVaultItemName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}
