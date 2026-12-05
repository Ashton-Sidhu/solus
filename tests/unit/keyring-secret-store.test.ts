import { afterEach, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { KeychainKeyring, LibsecretKeyring, keyringService } from '@solus/server/platform/keyring'
import { FileSecretStore, KeyringSecretStore, chooseSecretStore, secretProtection } from '@solus/server/platform/secrets'
import { dataDir } from '@solus/server/platform/paths'

/**
 * docs/plans/password-vault.md §4.2: a standalone host keeps its secrets in the
 * key store of the OS, never puts a value in process arguments (any process of
 * the machine can read those), and keeps reading the files it wrote before.
 */

const directories: string[] = []
const keychains: string[] = []
afterEach(() => {
  for (const keychain of keychains.splice(0)) spawnSync('/usr/bin/security', ['delete-keychain', keychain])
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'solus-keyring-'))
  directories.push(directory)
  return directory
}

const schema = z.object({ token: z.string() })
const VALUE = { token: 'sk-live "quoted" $HOME `tick` \n line two ✓' }

/** A keychain file of the test's own, never the login keychain of the developer. */
function temporaryKeychain(): string {
  const path = join(temporaryDirectory(), 'test.keychain-db')
  expect(spawnSync('/usr/bin/security', ['create-keychain', '-p', 'test', path]).status).toBe(0)
  keychains.push(path)
  expect(spawnSync('/usr/bin/security', ['unlock-keychain', '-p', 'test', path]).status).toBe(0)
  return path
}

const onMac = process.platform === 'darwin'

test.if(onMac)('the keychain keeps, reads, and removes a value exactly', () => {
  const keychain = temporaryKeychain()
  const store = new KeyringSecretStore(new KeychainKeyring('solus-test', keychain), new FileSecretStore(null))
  store.saveJson('vault-item-a', '', VALUE)
  expect(store.loadJson('vault-item-a', '', schema)).toEqual(VALUE)
  store.saveJson('vault-item-a', '', { token: 'rotated' })
  expect(store.loadJson('vault-item-a', '', schema)).toEqual({ token: 'rotated' })
  store.remove('vault-item-a', '')
  expect(store.loadJson('vault-item-a', '', schema)).toBeNull()
})

test.if(onMac)('a keychain file that does not exist is an error, never the login keychain', () => {
  // WHY: `security` uses the default keychain without a word when the named file is missing.
  const keyring = new KeychainKeyring('solus-test', join(temporaryDirectory(), 'missing.keychain-db'))
  expect(() => keyring.write('vault-item-a', 'value')).toThrow()
  expect(() => keyring.read('vault-item-a')).toThrow()
})

test.if(onMac)('an entry in an old file is read, and moves to the keychain on its next save', () => {
  const keychain = temporaryKeychain()
  const files = new FileSecretStore(null)
  files.saveJson('app-old', '', VALUE)
  const store = new KeyringSecretStore(new KeychainKeyring('solus-test', keychain), files)
  expect(store.loadJson('app-old', '', schema)).toEqual(VALUE)
  store.saveJson('app-old', '', VALUE)
  expect(existsSync(join(dataDir(), 'secrets', 'app-old.json'))).toBe(false)
  expect(store.loadJson('app-old', '', schema)).toEqual(VALUE)
})

/** A `secret-tool` that keeps items in a folder and logs every argument it gets. */
function fakeSecretTool(): { command: string; argumentsLog: string } {
  const folder = temporaryDirectory()
  const argumentsLog = join(folder, 'arguments.log')
  const command = join(folder, 'secret-tool')
  writeFileSync(command, `#!/bin/sh
echo "$@" >> "${argumentsLog}"
for last; do :; done
item="${folder}/item-$last"
case "$1" in
  store) cat > "$item" ;;
  lookup) [ -f "$item" ] || exit 1; cat "$item" ;;
  clear) rm -f "$item" ;;
esac
`)
  chmodSync(command, 0o755)
  return { command, argumentsLog }
}

test.if(process.platform !== 'win32')('libsecret gets the value on stdin, never in its arguments', () => {
  const tool = fakeSecretTool()
  const store = new KeyringSecretStore(new LibsecretKeyring('solus-test', tool.command), new FileSecretStore(null))
  store.saveJson('vault-item-b', '', VALUE)
  expect(store.loadJson('vault-item-b', '', schema)).toEqual(VALUE)
  const logged = readFileSync(tool.argumentsLog, 'utf8')
  expect(logged).not.toContain('sk-live')
  expect(logged).not.toContain(Buffer.from(JSON.stringify(VALUE)).toString('base64'))
  store.remove('vault-item-b', '')
  expect(store.loadJson('vault-item-b', '', schema)).toBeNull()
})

test('a test or development host keeps files and never probes the key store', () => {
  const before = process.env.SOLUS_SECRET_STORE
  process.env.SOLUS_SECRET_STORE = 'file'
  try {
    expect(chooseSecretStore()).toBe('file')
    expect(secretProtection()).toBe('file')
    expect(existsSync(join(dataDir(), 'secret-store'))).toBe(false)
  } finally {
    if (before === undefined) delete process.env.SOLUS_SECRET_STORE
    else process.env.SOLUS_SECRET_STORE = before
  }
})

test('two data folders keep apart in one key store', () => {
  expect(keyringService('/a')).not.toBe(keyringService('/b'))
  expect(keyringService('/a')).toMatch(/^solus-[0-9a-f]{16}$/)
})
