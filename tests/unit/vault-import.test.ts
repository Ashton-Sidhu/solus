import { describe, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { vaultImportRequestSchema } from '@solus/contracts/vault-items'
import { importBatches, parseVaultFile } from '@solus/client-core/vault-import'

/**
 * Import of an export file (docs/plans/password-vault.md §5.3). The client
 * reads the file, so the host never gets it. The files here are made for the
 * test; none is a real export.
 */

function onePux(items: object[], vaultName = 'Work'): Uint8Array {
  const data = { accounts: [{ attrs: { accountName: 'Test' }, vaults: [{ attrs: { name: vaultName }, items }] }] }
  return zipSync({ 'export.attributes': strToU8('{}'), 'export.data': strToU8(JSON.stringify(data)) })
}

describe('a 1Password export', () => {
  test('a login gives its username, password, and custom fields; a section name keeps two fields of one name apart', () => {
    const file = onePux([{
      state: 'active',
      overview: { title: 'Stripe' },
      details: {
        loginFields: [{ designation: 'username', value: 'ada@example.com' }, { designation: 'password', value: 'pw' }, { name: 'remember', value: '✓' }],
        sections: [
          { title: 'Live', fields: [{ title: 'key', value: { concealed: 'sk_live' } }] },
          { title: 'Test', fields: [{ title: 'key', value: { concealed: 'sk_test' } }] },
        ],
      },
    }])
    expect(parseVaultFile(file)).toEqual({
      source: '1password-import',
      skipped: 0,
      items: [{ name: 'Stripe', group: 'Work', archived: false, fields: [
        { name: 'username', value: 'ada@example.com' },
        { name: 'password', value: 'pw' },
        { name: 'key', value: 'sk_live' },
        { name: 'Test key', value: 'sk_test' },
      ] }],
    })
  })

  test('a one-time password is left out: its seed is a credential that no agent may get', () => {
    // WHY: a saved item has no codes. The seed would give an agent every code there is.
    const file = onePux([{ overview: { title: 'GitHub' }, details: { password: 'pw', sections: [{ title: '', fields: [{ title: 'one-time password', value: { totp: 'otpauth://totp/x?secret=SEED' } }] }] } }])
    const [item] = parseVaultFile(file).items
    expect(item.fields).toEqual([{ name: 'password', value: 'pw' }])
    expect(JSON.stringify(item)).not.toContain('SEED')
  })

  test('an item with no value is counted, not sent, and an archived item says so', () => {
    const file = onePux([
      { overview: { title: 'Passport scan' }, details: { sections: [{ fields: [{ title: 'file', value: { file: { documentId: 'd' } } }] }] } },
      { state: 'archived', overview: { title: 'Old key' }, details: { sections: [{ fields: [{ title: 'api key', value: { concealed: 'k' } }] }] } },
    ])
    expect(parseVaultFile(file)).toMatchObject({ skipped: 1, items: [{ name: 'Old key', archived: true }] })
  })

  test('a zip with no export.data is refused with a reason', () => {
    expect(() => parseVaultFile(zipSync({ 'other.txt': strToU8('x') }))).toThrow('has no export.data')
  })
})

describe('a CSV export', () => {
  test('1Password and Bitwarden headers both read, and a quoted cell keeps commas, quotes, and line breaks', () => {
    const onePassword = '﻿Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\r\n"Mail, work",https://mail.example.com,ada,"p""w,1",otpauth://x,false,true,,"line 1\nline 2"\r\n'
    expect(parseVaultFile(strToU8(onePassword))).toEqual({
      source: 'csv-import',
      skipped: 0,
      items: [{ name: 'Mail, work', group: null, archived: true, fields: [
        { name: 'username', value: 'ada' },
        { name: 'password', value: 'p"w,1' },
        { name: 'notes', value: 'line 1\nline 2' },
      ] }],
    })
    const bitwarden = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nInfra,,login,,,,0,https://db.example.com/login,root,secret,\n'
    expect(parseVaultFile(strToU8(bitwarden)).items).toEqual([{ name: 'db.example.com', group: 'Infra', archived: false, fields: [{ name: 'username', value: 'root' }, { name: 'password', value: 'secret' }] }])
  })

  test('a CSV file with no password or username column is refused', () => {
    expect(() => parseVaultFile(strToU8('a,b\n1,2\n'))).toThrow('no password or username column')
  })
})

test('a large file goes in batches that the host takes', () => {
  const items = Array.from({ length: 250 }, (_, index) => ({ name: `Item ${index}`, fields: [{ name: 'password', value: 'x' }], group: null, archived: false }))
  const batches = importBatches(items)
  expect(batches.map((batch) => batch.length)).toEqual([100, 100, 50])
  for (const batch of batches) expect(vaultImportRequestSchema.safeParse({ source: 'csv-import', items: batch }).success).toBe(true)
})
