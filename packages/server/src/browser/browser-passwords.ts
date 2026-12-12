import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { loginOrigin, type BrowserAccounts, type BrowserPasswordRequest } from '@solus/contracts/browser-passwords'
import { getDb } from '../db'
import { dataDir } from '../platform/paths'
import { secretProtection, secretStore } from '../platform/secrets'
import { vault } from '../vault/vault'
import type { BrowserRegistry } from './browser-registry'

const credentials = z.object({
  never: z.boolean(),
  accounts: z.array(z.union([
    z.object({ account: z.string(), password: z.string() }),
    z.object({ account: z.string(), itemId: z.string() }),
  ])).max(100),
})

type PasswordData = z.infer<typeof credentials>

function loginPrefix(owner: string, partition: string) {
  return 'browser-login-' + createHash('sha256').update(JSON.stringify([owner, partition])).digest('hex') + '-'
}

export function deleteProfilePasswords(owner: string, partition: string) {
  const db = getDb()
  const prefix = loginPrefix(owner, partition)
  const keys = z.array(z.object({ key: z.string().regex(/^browser-login-[a-f0-9]{64}-[a-f0-9]{64}$/) }))
    .parse(db.prepare('SELECT key FROM kv WHERE key GLOB ?').all(prefix + '*'))
  if (!keys.length) return
  const store = secretStore()
  if (secretProtection() === 'file' || !store.canSave()) throw new Error('Unlock the system keyring before deleting this profile.')
  for (const { key } of keys) {
    store.remove(key, join(dataDir(), key + '.bin'))
    db.prepare('DELETE FROM kv WHERE key = ?').run(key)
  }
}

function loadAccounts(owner: string, partition: string, origin: string) {
  const store = secretStore()
  if (secretProtection() === 'file' || !store.canSave()) throw new Error('Unlock a secure system keyring to use saved passwords.')
  const hash = createHash('sha256').update(JSON.stringify([owner, partition, origin])).digest('hex')
  const key = loginPrefix(owner, partition) + hash
  const path = join(dataDir(), key + '.bin')
  const saved = store.loadJson(key, path, credentials)
  if (!saved && (existsSync(path) || getDb().prepare('SELECT key FROM kv WHERE key = ?').get(key))) throw new Error('The saved sign-ins could not be unlocked.')
  const data: z.infer<typeof credentials> = saved ?? { never: false, accounts: [] }
  function persist() {
    if (data.accounts.length > 100) throw new Error('Remove an account before adding another.')
    if (data.accounts.length || data.never) {
      store.saveJson(key, path, data)
      getDb().prepare("INSERT OR IGNORE INTO kv (key, value) VALUES (?, '1')").run(key)
    } else {
      store.remove(key, path)
      getDb().prepare('DELETE FROM kv WHERE key = ?').run(key)
    }
  }
  return { data, persist }
}

function updateAccount(data: PasswordData, action: Exclude<BrowserPasswordRequest['action'], { kind: 'list' | 'fill' }>) {
  if (action.kind === 'never') {
    data.never = action.enabled
    return
  }
  const index = data.accounts.findIndex(entry => entry.account === action.account)
  if (action.kind === 'remove') {
    if (index >= 0) data.accounts.splice(index, 1)
    return
  }
  if (data.never) throw new Error('Saving passwords is off for this site.')
  if (action.kind === 'generate' && index >= 0) throw new Error('Use a new account to generate a password. Keep the current login until the change succeeds.')
  const next = action.kind === 'link' ? { account: action.account, itemId: action.itemId }
    : { account: action.account, password: action.kind === 'generate' ? randomBytes(21).toString('base64url') + 'aA9!' : action.password }
  data.accounts[index < 0 ? data.accounts.length : index] = next
}

function loginPartition(registry: BrowserRegistry, owner: string, { browserPageId, origin }: BrowserPasswordRequest) {
  const page = registry.get(browserPageId)
  if (!page?.loginOnly || page.temporaryId || page.ownerKey !== owner || !origin || loginOrigin(page.url) !== origin) {
    throw new Error('Open a protected sign-in tab on the HTTPS site first.')
  }
  return registry.partitionOf(page)
}

export async function browserPasswords(registry: BrowserRegistry, owner: string, request: BrowserPasswordRequest): Promise<BrowserAccounts> {
  const { browserPageId, action, origin } = request
  const partition = loginPartition(registry, owner, request)
  if (action.kind === 'link') {
    const item = await vault().item(action.itemId)
    if (!item?.fieldNames.some(name => name.toLowerCase() === 'password')) throw new Error('Choose a vault item with a password field.')
    if (loginPartition(registry, owner, request) !== partition) throw new Error('The login page changed. Try again.')
  }
  const { data, persist } = loadAccounts(owner, partition, origin)
  if (action.kind !== 'list' && action.kind !== 'fill') {
    updateAccount(data, action)
    persist()
  }
  const result: BrowserAccounts = { never: data.never, accounts: data.accounts.map(entry => entry.account) }
  if (action.kind === 'fill' || action.kind === 'generate') {
    const entry = data.accounts.find(item => item.account === action.account)
    if (!entry) throw new Error('This account is no longer saved.')
    const password = 'itemId' in entry ? await vault().value(entry.itemId, 'password') : entry.password
    if (!password) throw new Error('This login has no password.')
    result.message = await registry.fillLogin(browserPageId, origin, entry.account, password, action.kind === 'generate')
  } else if (action.kind === 'save' || action.kind === 'link') result.message = 'Saved for this site.'
  return result
}
