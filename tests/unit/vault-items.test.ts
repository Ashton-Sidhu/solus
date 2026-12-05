import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import { memorySecretStore } from './integrations/memory-secrets'

mock.module('node:sqlite', () => ({ DatabaseSync }))

/**
 * The vault's items (docs/plans/password-vault.md §4.1, §5, §9): the machine
 * owner keeps credentials that agents and apps use. No value is in a row, in
 * a list, or in an event; a delete never leaves an app without its secret.
 */

type DbModule = typeof import('@solus/server/db')
type VaultModule = typeof import('@solus/server/vault/vault')
type OnePasswordModule = typeof import('@solus/server/vault/one-password')

let dataDir: string
let db: DbModule
let vaults: VaultModule
let onePasswordModule: OnePasswordModule
const previousDataDir = process.env.SOLUS_DATA_DIR

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-vault-items-'))
  process.env.SOLUS_DATA_DIR = dataDir
  db = await import('@solus/server/db')
  vaults = await import('@solus/server/vault/vault')
  onePasswordModule = await import('@solus/server/vault/one-password')
})

afterEach(() => {
  db.closeDb()
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dataDir, `solus.db${suffix}`), { force: true })
})

afterAll(() => {
  db.closeDb()
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

function subject(bindings: import('@solus/server/vault/vault').VaultBinding[] = []) {
  const secrets = memorySecretStore()
  const events: string[][] = []
  const vault = new vaults.Vault({ secrets: () => secrets, bindings: async () => bindings })
  vault.onChange((event) => events.push(event.itemIds))
  return { vault, secrets, events }
}

describe('saved items', () => {
  test('a value is kept in the secret store, never in the row, the list, or the event', async () => {
    const { vault, secrets, events } = subject()
    const item = await vault.save({ name: 'Stripe', fields: [{ name: 'credential', value: 'sk_live_123' }] })
    expect(JSON.stringify(db.getDb().prepare('SELECT * FROM vault_items').all())).not.toContain('sk_live_123')
    expect(JSON.stringify(await vault.list())).not.toContain('sk_live_123')
    expect(JSON.stringify(events)).not.toContain('sk_live_123')
    expect([...secrets.values.keys()]).toEqual([`vault-item-${item.id}`])
    expect(await vault.value(item.id)).toBe('sk_live_123')
  })

  test('names are unique without regard to case, so an agent finds "stripe" as the person wrote it', async () => {
    const { vault } = subject()
    const item = await vault.save({ name: 'Stripe', fields: [{ name: 'credential', value: 'a' }] })
    expect((await vault.itemNamed('  stripe '))?.id).toBe(item.id)
    await expect(vault.save({ name: 'STRIPE', fields: [{ name: 'credential', value: 'b' }] })).rejects.toThrow('already in the vault')
  })

  test('a rename keeps the values; new values replace the old ones', async () => {
    const { vault } = subject()
    const item = await vault.save({ name: 'GitHub', fields: [{ name: 'username', value: 'ada' }, { name: 'password', value: 'one' }] })
    await vault.save({ id: item.id, name: 'GitHub work' })
    expect(await vault.value(item.id, 'password')).toBe('one')
    await vault.save({ id: item.id, name: 'GitHub work', fields: [{ name: 'token', value: 'two' }] })
    expect((await vault.item(item.id))?.fieldNames).toEqual(['token'])
    expect(await vault.value(item.id)).toBe('two')
  })

  test('with no field named, the value is the secret part of a login, not the username', async () => {
    const { vault } = subject()
    const item = await vault.save({ name: 'Login', fields: [{ name: 'username', value: 'ada' }, { name: 'password', value: 'secret' }] })
    expect(await vault.value(item.id)).toBe('secret')
  })

  test('a delete is refused while an app binds the item, and names the app', async () => {
    const holder = subject()
    const item = await holder.vault.save({ name: 'Stripe', fields: [{ name: 'credential', value: 'a' }] })
    const bound = new vaults.Vault({ secrets: () => holder.secrets, bindings: async () => [{ itemId: item.id, appId: 'app1', appName: 'Billing', secret: 'STRIPE_KEY', field: 'credential' }] })
    await expect(bound.delete(item.id)).rejects.toThrow('Billing')
    expect((await bound.item(item.id))?.usedBy).toEqual([{ appId: 'app1', appName: 'Billing', secret: 'STRIPE_KEY', field: 'credential' }])
    await holder.vault.delete(item.id)
    expect(await holder.vault.item(item.id)).toBeNull()
    expect(holder.secrets.values.size).toBe(0)
  })

  test('an import gives a taken name a number and keeps every value', async () => {
    const { vault } = subject()
    await vault.save({ name: 'GitHub', fields: [{ name: 'password', value: 'a' }] })
    const result = vault.import({ source: 'csv-import', items: [{ name: 'GitHub', fields: [{ name: 'password', value: 'b' }] }, { name: 'AWS', fields: [{ name: 'password', value: 'c' }] }] })
    expect(result).toEqual({ imported: 2, renamed: 1 })
    expect((await vault.list()).map((item) => item.name)).toEqual(['AWS', 'GitHub', 'GitHub (2)'])
    expect(await vault.value((await vault.itemNamed('GitHub (2)'))!.id)).toBe('b')
  })
})

/** A 1Password account in memory: one vault, one login item. */
function fakeOnePassword(updatedAt = new Date(1_000)) {
  const item = {
    id: 'item1',
    title: 'Stripe',
    category: 'Login',
    vaultId: 'vault1',
    websites: [{ url: 'https://stripe.com' }],
    updatedAt,
    sections: [{ id: 's1', title: 'Live' }, { id: 's2', title: 'Test' }],
    fields: [
      { id: 'username', title: 'username', fieldType: 'Text', value: 'ada' },
      { id: 'password', title: 'password', fieldType: 'Concealed', value: 'from-1password' },
      { id: 'k1', title: 'key', sectionId: 's1', fieldType: 'Concealed', value: 'live-key' },
      { id: 'k2', title: 'key', sectionId: 's2', fieldType: 'Concealed', value: 'test-key' },
      { id: 'otp', title: 'one-time password', fieldType: 'Totp', value: 'otpauth://seed', details: { type: 'Otp', content: { code: '123456' } } },
      { id: 'empty', title: 'notes', fieldType: 'Text', value: '' },
    ],
  }
  let gets = 0
  const client: import('@solus/server/vault/one-password').OnePasswordClient = {
    vaults: { list: async () => [{ id: 'vault1', title: 'Solus' }] },
    items: {
      list: async () => [item],
      get: async () => { gets += 1; return item },
    },
  }
  return { item, client, gets: () => gets }
}

describe('linked items (1Password)', () => {
  test('a link copies no value: each use reads 1Password at that moment', async () => {
    const secrets = memorySecretStore()
    const account = fakeOnePassword()
    const connection = new onePasswordModule.OnePasswordConnection({ secrets: () => secrets, createClient: async () => account.client })
    await connection.connect({ mode: 'service-account', token: 'ops_test' })
    const vault = new vaults.Vault({ secrets: () => secrets, onePassword: () => connection })
    const item = await vault.save({ name: 'Stripe', link: { vaultId: 'vault1', itemId: 'item1' } })
    expect(item.kind).toBe('linked')
    expect(item.fieldNames).toEqual(['username', 'password', 'Live key', 'Test key', 'one-time password'])
    expect([...secrets.values.keys()]).toEqual(['onepassword'])
    expect(await vault.value(item.id)).toBe('from-1password')
    account.item.fields[1].value = 'rotated'
    expect(await vault.value(item.id)).toBe('rotated')
    // A one-time password gives its current code, never its seed.
    expect(await vault.value(item.id, 'one-time password')).toBe('123456')
  })

  test('the picker sends titles only, never a field name or a value', async () => {
    const account = fakeOnePassword()
    const secrets = memorySecretStore()
    const connection = new onePasswordModule.OnePasswordConnection({ secrets: () => secrets, createClient: async () => account.client })
    await connection.connect({ mode: 'service-account', token: 'ops_test' })
    const items = await connection.items(new Map())
    expect(items).toEqual([{ vaultId: 'vault1', vaultName: 'Solus', itemId: 'item1', title: 'Stripe', category: 'Login', website: 'https://stripe.com', updatedAt: 1_000, linkedItemId: null }])
    expect(account.gets()).toBe(0)
  })

  test('the watcher compares updatedAt and reads no value', async () => {
    const secrets = memorySecretStore()
    const account = fakeOnePassword()
    const connection = new onePasswordModule.OnePasswordConnection({ secrets: () => secrets, createClient: async () => account.client })
    await connection.connect({ mode: 'service-account', token: 'ops_test' })
    const vault = new vaults.Vault({ secrets: () => secrets, onePassword: () => connection })
    const item = await vault.save({ name: 'Stripe', link: { vaultId: 'vault1', itemId: 'item1' } })
    const getsAfterLink = account.gets()
    expect(await connection.changedItems(vault.linkedItems())).toEqual([])
    account.item.updatedAt = new Date(2_000)
    expect(await connection.changedItems(vault.linkedItems())).toEqual([{ id: item.id, updatedAt: 2_000 }])
    expect(account.gets()).toBe(getsAfterLink)
  })

  test('a token that 1Password refuses is not kept', async () => {
    const secrets = memorySecretStore()
    const connection = new onePasswordModule.OnePasswordConnection({ secrets: () => secrets, createClient: async () => ({ vaults: { list: async () => { throw new Error('invalid token') } }, items: { list: async () => [], get: async () => { throw new Error('x') } } }) })
    await expect(connection.connect({ mode: 'service-account', token: 'bad' })).rejects.toThrow('refused the service account token')
    expect(connection.state()).toEqual({ status: 'not-connected' })
    expect(secrets.values.size).toBe(0)
  })
})
