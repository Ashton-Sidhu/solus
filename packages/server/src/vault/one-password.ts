import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import {
  VAULT_ITEM_FIELDS_MAX,
  VAULT_ITEM_NAME_MAX,
  VAULT_VALUE_MAX,
  type OnePasswordApp,
  type OnePasswordAppAccount,
  type OnePasswordItemSummary,
  type OnePasswordMode,
  type VaultFieldValue,
  type VaultImportItem,
  type VaultOnePasswordConnectRequest,
  type VaultOnePasswordState,
} from '@solus/contracts/vault-items'
import { findOnPath, getCliPath, hostCliEnv } from '../cli-env'
import { createLogger } from '../logger'
import { appVersion, dataDir } from '../platform/paths'
import { secretStore, type SecretStore } from '../platform/secrets'
import { VaultError, onePasswordReference, type OnePasswordSource, type Vault } from './vault'

const log = createLogger('vault', 'one-password.ts')

/**
 * The 1Password account that the machine owner connected:
 * a service account token, or the 1Password app on this machine. Values are
 * read at the moment of use and kept only in memory for that use. The SDK is
 * loaded only when a person connects, so a host without 1Password never loads its
 * WebAssembly core.
 */

/** The part of the SDK client the vault uses. */
export interface OnePasswordClient {
  vaults: { list(): Promise<{ id: string; title: string }[]> }
  items: {
    list(vaultId: string): Promise<{ id: string; title: string; category: string; vaultId: string; websites: { url: string }[]; updatedAt: Date }[]>
    get(vaultId: string, itemId: string): Promise<{ id: string; title: string; updatedAt: Date; notes: string; fields: OnePasswordField[]; sections: { id: string; title: string }[] }>
  }
  secrets: { resolve(reference: string): Promise<{ value: string } | { missing: string }> }
}

export interface OnePasswordField {
  id: string
  title: string
  sectionId?: string
  fieldType: string
  value: string
  details?: { type: string; content?: { code?: string } }
}

export type OnePasswordAuth = { mode: 'service-account'; token: string } | { mode: 'desktop'; account: string }

export type OnePasswordClientFactory = (auth: OnePasswordAuth) => Promise<OnePasswordClient>

const storedSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('service-account'), token: z.string().min(1) }),
  z.object({ mode: z.literal('desktop'), account: z.string().min(1) }),
])

const STORE_KEY = 'onepassword'

function electronPath(): string {
  return join(dataDir(), 'onepassword.bin')
}

/** The SDK, loaded on first use. */
export const sdkClientFactory: OnePasswordClientFactory = async (auth) => {
  const sdk = await import('@1password/sdk')
  const client = await sdk.createClient({
    auth: auth.mode === 'service-account' ? auth.token : new sdk.DesktopAuth(auth.account),
    integrationName: 'Solus',
    integrationVersion: appVersion(),
  })
  return {
    vaults: { list: () => client.vaults.list() },
    items: {
      list: (vaultId) => client.items.list(vaultId),
      get: async (vaultId, itemId) => {
        const item = await client.items.get(vaultId, itemId)
        return { id: item.id, title: item.title, updatedAt: item.updatedAt, notes: item.notes, sections: item.sections, fields: item.fields.map((field) => ({ ...field, details: field.details?.type === 'Otp' ? { type: 'Otp', content: { code: field.details.content.code } } : undefined })) }
      },
    },
    secrets: {
      resolve: async (reference) => {
        const response = (await client.secrets.resolveAll([reference])).individualResponses[reference]
        return response?.content ? { value: response.content.secret } : { missing: response?.error?.type ?? 'other' }
      },
    },
  }
}

/** The field names a person sees, in order: a field with no value is left out, and a repeated title gets its section's. */
export function onePasswordFieldNames(item: { fields: OnePasswordField[]; sections: { id: string; title: string }[] }): { name: string; field: OnePasswordField }[] {
  const named: { name: string; field: OnePasswordField }[] = []
  const counts = new Map<string, number>()
  for (const field of item.fields) counts.set(field.title.toLowerCase(), (counts.get(field.title.toLowerCase()) ?? 0) + 1)
  for (const field of item.fields) {
    if (!fieldValue(field)) continue
    const title = field.title.trim() || field.id
    const section = item.sections.find((candidate) => candidate.id === field.sectionId)?.title.trim()
    const name = (counts.get(field.title.toLowerCase()) ?? 0) > 1 && section ? `${section} ${title}` : title
    if (!named.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) named.push({ name: name.slice(0, 64), field })
  }
  return named
}

/** A one-time password field gives its current code, not its seed. */
function fieldValue(field: OnePasswordField): string {
  if (field.fieldType === 'Totp') return field.details?.content?.code ?? ''
  return field.value
}

function parseReference(reference: string) {
  const match = /^op:\/\/([^/]+)\/([^/]+)$/.exec(reference)
  if (!match) throw new VaultError('This 1Password link is not valid.')
  return { vaultId: match[1], itemId: match[2] }
}

function referenceFailure(missing: string): string {
  if (missing === 'vaultNotFound') return 'No 1Password vault matches this reference.'
  if (missing === 'itemNotFound') return 'No 1Password item matches this reference.'
  if (missing === 'fieldNotFound' || missing === 'noMatchingSections') return 'The 1Password item has no field that matches this reference.'
  if (missing.startsWith('tooMany')) return 'More than one 1Password vault, item, or field matches this reference. Use its ID in the reference.'
  if (missing === 'parsing') return 'This 1Password reference is not valid.'
  return '1Password could not read this reference.'
}

function reasonOf(error: unknown, mode: OnePasswordMode): string {
  const text = error instanceof Error ? error.message : String(error)
  if (mode === 'desktop') {
    if (/library|dlopen|not found|no such file/i.test(text)) return 'The 1Password app is not installed on this machine, or its SDK option is off.'
    if (/locked|denied|cancel|authoriz/i.test(text)) return '1Password did not approve Solus. Unlock 1Password and approve the prompt.'
  }
  if (/rate/i.test(text)) return '1Password limits how often a service account reads. Try again later.'
  if (/token|unauthor|invalid/i.test(text)) return '1Password refused the service account token.'
  return '1Password did not answer.'
}

function appLibraryPaths(): string[] {
  switch (process.platform) {
    case 'darwin': return ['/Applications/1Password.app/Contents/Frameworks/libop_sdk_ipc_client.dylib', join(homedir(), 'Applications/1Password.app/Contents/Frameworks/libop_sdk_ipc_client.dylib')]
    case 'linux': return ['/usr/bin/1password/libop_sdk_ipc_client.so', '/opt/1Password/libop_sdk_ipc_client.so', '/snap/bin/1password/libop_sdk_ipc_client.so']
    case 'win32': return [join(homedir(), 'AppData/Local/1Password/op_sdk_ipc_client.dll'), 'C:/Program Files/1Password/app/8/op_sdk_ipc_client.dll', 'C:/Program Files (x86)/1Password/app/8/op_sdk_ipc_client.dll', join(homedir(), 'AppData/Local/1Password/app/8/op_sdk_ipc_client.dll')]
    default: return []
  }
}

const opAccountsSchema = z.array(z.object({ account_uuid: z.string().min(1), url: z.string().default(''), email: z.string().default('') }))

export function parseOpAccounts(stdout: string): OnePasswordAppAccount[] {
  try {
    const parsed = opAccountsSchema.safeParse(JSON.parse(stdout))
    return parsed.success ? parsed.data.map((account) => ({ id: account.account_uuid, address: account.url, email: account.email })) : []
  } catch {
    return []
  }
}

export function listOpAccounts(): Promise<OnePasswordAppAccount[]> {
  const op = findOnPath(process.platform === 'win32' ? 'op.exe' : 'op', getCliPath(), false)
  if (!op) return Promise.resolve([])
  return new Promise((resolve) => {
    execFile(op, ['account', 'list', '--format=json'], { encoding: 'utf8', env: hostCliEnv(), timeout: 3000, windowsHide: true }, (error, stdout) => {
      resolve(error ? [] : parseOpAccounts(stdout))
    })
  })
}

const APP_CHECK_MS = 5 * 60_000

export class OnePasswordConnection implements OnePasswordSource {
  private client: Promise<OnePasswordClient> | null = null
  private failure: string | null = null
  private accountsCheck: { at: number; accounts: Promise<OnePasswordAppAccount[]> } | null = null

  constructor(private readonly deps: {
    secrets?: () => SecretStore
    createClient?: OnePasswordClientFactory
    appInstalled?: () => boolean
    appAccounts?: () => Promise<OnePasswordAppAccount[]>
    now?: () => number
  } = {}) {}

  private get secrets(): SecretStore {
    return (this.deps.secrets ?? secretStore)()
  }

  private stored(): OnePasswordAuth | null {
    return this.secrets.loadJson(STORE_KEY, electronPath(), storedSchema)
  }

  state(): VaultOnePasswordState {
    const auth = this.stored()
    if (!auth) return { status: 'not-connected' }
    const account = auth.mode === 'desktop' ? auth.account : null
    if (this.failure) return { status: 'unreachable', mode: auth.mode, account, reason: this.failure }
    return { status: 'connected', mode: auth.mode, account }
  }

  async app(): Promise<OnePasswordApp | null> {
    if (this.state().status === 'connected') return null
    const installed = (this.deps.appInstalled ?? (() => appLibraryPaths().some((path) => existsSync(path))))()
    if (!installed) {
      this.accountsCheck = null
      return { installed: false, accounts: [] }
    }
    const now = (this.deps.now ?? Date.now)()
    if (!this.accountsCheck || now - this.accountsCheck.at > APP_CHECK_MS) this.accountsCheck = { at: now, accounts: (this.deps.appAccounts ?? listOpAccounts)() }
    return { installed: true, accounts: await this.accountsCheck.accounts }
  }

  /** Signs in and checks that 1Password answers before it keeps the sign-in. */
  async connect(request: VaultOnePasswordConnectRequest): Promise<void> {
    const auth: OnePasswordAuth = request.mode === 'service-account' ? { mode: 'service-account', token: request.token } : { mode: 'desktop', account: request.account }
    const client = (this.deps.createClient ?? sdkClientFactory)(auth)
    try {
      await (await client).vaults.list()
    } catch (error) {
      log.warn('onepassword_connect_failed', { mode: auth.mode, error: error instanceof Error ? error.message : String(error) })
      throw new VaultError(reasonOf(error, auth.mode))
    }
    this.secrets.saveJson(STORE_KEY, electronPath(), auth)
    this.client = client
    this.failure = null
    log.info('onepassword_connected', { mode: auth.mode })
  }

  disconnect(): void {
    this.secrets.remove(STORE_KEY, electronPath())
    this.client = null
    this.failure = null
    this.accountsCheck = null
    log.info('onepassword_disconnected')
  }

  /** Runs one read; a failure is kept for `state` until a read succeeds. */
  private async read<T>(use: (client: OnePasswordClient) => Promise<T>): Promise<T> {
    const auth = this.stored()
    if (!auth) throw new VaultError('Connect 1Password first.')
    this.client ??= (this.deps.createClient ?? sdkClientFactory)(auth)
    try {
      const result = await use(await this.client)
      this.failure = null
      return result
    } catch (error) {
      if (error instanceof VaultError) throw error
      // A new client next time: a desktop approval ends after 10 minutes with no use.
      this.client = null
      this.failure = reasonOf(error, auth.mode)
      log.warn('onepassword_read_failed', { mode: auth.mode, error: error instanceof Error ? error.message : String(error) })
      throw new VaultError(this.failure)
    }
  }

  /** The picker: every item of every vault the account reaches, with no field names and no values. */
  async items(linked: Map<string, string>): Promise<OnePasswordItemSummary[]> {
    return await this.read(async (client) => {
      const summaries: OnePasswordItemSummary[] = []
      for (const vault of await client.vaults.list()) {
        for (const item of await client.items.list(vault.id)) {
          summaries.push({
            vaultId: vault.id,
            vaultName: vault.title,
            itemId: item.id,
            title: item.title,
            category: item.category,
            website: item.websites[0]?.url ?? null,
            updatedAt: item.updatedAt.getTime(),
            linkedItemId: linked.get(onePasswordReference(vault.id, item.id)) ?? null,
          })
        }
      }
      return summaries.sort((a, b) => a.title.localeCompare(b.title))
    })
  }

  async itemFields(vaultId: string, itemId: string): Promise<{ title: string; fieldNames: string[]; updatedAt: number }> {
    return await this.read(async (client) => {
      const item = await client.items.get(vaultId, itemId)
      return { title: item.title, fieldNames: onePasswordFieldNames(item).map((entry) => entry.name), updatedAt: item.updatedAt.getTime() }
    })
  }

  async itemValues(vaultId: string, itemId: string): Promise<VaultImportItem | null> {
    return await this.read(async (client) => {
      const item = await client.items.get(vaultId, itemId)
      const fields: VaultFieldValue[] = []
      for (const { name, field } of onePasswordFieldNames(item)) {
        if (field.fieldType !== 'Totp' && field.value.length <= VAULT_VALUE_MAX) fields.push({ name, value: field.value })
      }
      const notes = item.notes.trim()
      if (notes && notes.length <= VAULT_VALUE_MAX && !fields.some((field) => field.name.toLowerCase() === 'notes')) fields.push({ name: 'notes', value: notes })
      if (!fields.length) return null
      return { name: (item.title.trim() || 'Untitled').slice(0, VAULT_ITEM_NAME_MAX), fields: fields.slice(0, VAULT_ITEM_FIELDS_MAX) }
    })
  }

  async resolve(reference: string, field: string): Promise<string> {
    const { vaultId, itemId } = parseReference(reference)
    return await this.read(async (client) => {
      const found = onePasswordFieldNames(await client.items.get(vaultId, itemId)).find((entry) => entry.name.toLowerCase() === field.toLowerCase())
      if (!found) throw new VaultError(`The 1Password item has no field named ${field} now.`)
      return fieldValue(found.field)
    })
  }

  async resolveReference(reference: string): Promise<string> {
    const result = await this.read((client) => client.secrets.resolve(reference))
    if ('missing' in result) throw new VaultError(referenceFailure(result.missing))
    return result.value
  }

  /** The linked items whose 1Password `updatedAt` is newer than the last read. One `items.list` for each 1Password vault, never a value. */
  async changedItems(linked: { id: string; reference: string; sourceUpdatedAt: number | null }[]): Promise<{ id: string; updatedAt: number }[]> {
    if (!linked.length) return []
    return await this.read(async (client) => {
      const byVault = new Map<string, typeof linked>()
      for (const item of linked) {
        const { vaultId } = parseReference(item.reference)
        byVault.set(vaultId, [...(byVault.get(vaultId) ?? []), item])
      }
      const changed: { id: string; updatedAt: number }[] = []
      for (const [vaultId, items] of byVault) {
        const updated = new Map((await client.items.list(vaultId)).map((item) => [item.id, item.updatedAt.getTime()]))
        for (const item of items) {
          const updatedAt = updated.get(parseReference(item.reference).itemId)
          if (updatedAt !== undefined && updatedAt > (item.sourceUpdatedAt ?? 0)) changed.push({ id: item.id, updatedAt })
        }
      }
      return changed
    })
  }
}

export const ONE_PASSWORD_CHECK_MS = 15 * 60_000

/**
 * Checks the linked items at start and every 15 minutes (§8.2), only while
 * 1Password is connected. A change is recorded and told to the vault's
 * listeners, which reload apps and push deployments.
 */
export function watchOnePassword(vault: Vault, connection: OnePasswordConnection, every = ONE_PASSWORD_CHECK_MS): () => void {
  let running = false
  const check = async () => {
    if (running || connection.state().status === 'not-connected') return
    running = true
    try {
      const changed = await connection.changedItems(vault.linkedItems())
      for (const item of changed) vault.markLinkedUpdated(item.id, item.updatedAt)
      if (changed.length) {
        log.info('onepassword_items_changed', { count: changed.length })
        vault.changed(changed.map((item) => item.id))
      }
    } catch {
      // `state` shows 1Password as unreachable; the next check tries again.
      vault.changed([])
    } finally {
      running = false
    }
  }
  void check()
  const timer = setInterval(() => void check(), every)
  timer.unref()
  return () => clearInterval(timer)
}
