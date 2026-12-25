import { spawnSync } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'

/**
 * The key store of the operating system, for a host that is not the desktop app.
 * It keeps one text per account, under a
 * service that names this host's data folder, so two servers of one OS user keep
 * apart.
 *
 * No value is ever in process arguments: the keychain gets its command on the
 * stdin of `security -i`, and `secret-tool store` reads the value from stdin.
 * Each value is base64, so no quoting and no trailing newline can change it.
 */
export type KeyringName = 'keychain' | 'libsecret'

export interface Keyring {
  readonly name: KeyringName
  read(account: string): string | null
  write(account: string, text: string): void
  remove(account: string): void
}

/**
 * The most bytes one entry holds. `security -i` cuts its command line at 4096
 * bytes and `secret-tool` cuts its value at 8192, and both save the cut value
 * over the old one, so a longer text must stop before the command runs.
 */
export const KEYRING_TEXT_MAX_BYTES = 2048

const COMMAND_TIMEOUT_MS = 10_000
const ACCOUNT = /^[A-Za-z0-9._:@-]{1,200}$/

function checkedAccount(account: string): string {
  if (!ACCOUNT.test(account)) throw new Error('This secret name cannot go in the key store.')
  return account
}

export function keyringService(dataFolder: string): string {
  return `solus-${createHash('sha256').update(dataFolder).digest('hex').slice(0, 16)}`
}

function encode(text: string): string {
  const bytes = Buffer.from(text, 'utf8')
  if (bytes.length > KEYRING_TEXT_MAX_BYTES) throw new Error('This secret is too long for the key store.')
  return bytes.toString('base64')
}

const decode = (stored: string) => Buffer.from(stored.trim(), 'base64').toString('utf8')

/**
 * The macOS keychain through `/usr/bin/security`. `keychain` names a keychain
 * file (a test's); null is the user's default keychain. `security` uses the
 * default keychain without a word when a named file does not exist, so a named
 * file must exist before each command.
 */
export class KeychainKeyring implements Keyring {
  readonly name = 'keychain'

  constructor(private readonly service: string, private readonly keychain: string | null = null) {}

  private keychainArgs(): string[] {
    if (this.keychain === null) return []
    if (!existsSync(this.keychain)) throw new Error('The keychain file does not exist.')
    return [this.keychain]
  }

  read(account: string): string | null {
    const result = spawnSync('/usr/bin/security', ['find-generic-password', '-s', this.service, '-a', checkedAccount(account), '-w', ...this.keychainArgs()], { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS })
    // 44: no such item.
    if (result.status === 44) return null
    if (result.status !== 0) throw new Error('The keychain did not answer.')
    return decode(result.stdout)
  }

  write(account: string, text: string): void {
    const stored = encode(text)
    const keychain = this.keychainArgs().map((path) => ` "${path.replaceAll('"', '\\"')}"`).join('')
    // `security -i` exits 0 when a command fails, so the read after it is the check.
    const result = spawnSync('/usr/bin/security', ['-i'], {
      input: `add-generic-password -U -s ${this.service} -a ${checkedAccount(account)} -l ${this.service} -w ${stored}${keychain}\n`,
      encoding: 'utf8',
      timeout: COMMAND_TIMEOUT_MS,
    })
    if (result.status !== 0 || this.read(account) !== text) throw new Error('The keychain did not save the secret.')
  }

  remove(account: string): void {
    const result = spawnSync('/usr/bin/security', ['delete-generic-password', '-s', this.service, '-a', checkedAccount(account), ...this.keychainArgs()], { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS })
    if (result.status !== 0 && result.status !== 44) throw new Error('The keychain did not remove the secret.')
  }
}

/** The Secret Service of a Linux desktop session (GNOME Keyring, KWallet) through `secret-tool`. */
export class LibsecretKeyring implements Keyring {
  readonly name = 'libsecret'

  constructor(private readonly service: string, private readonly command = 'secret-tool') {}

  read(account: string): string | null {
    const result = spawnSync(this.command, ['lookup', 'service', this.service, 'account', checkedAccount(account)], { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS })
    // `lookup` exits 1 with no output when there is no such item, and also when the person closes the unlock prompt.
    if (result.status === 1 && !result.stdout && !result.stderr && !this.holds(account)) return null
    if (result.status !== 0) throw new Error('The Secret Service did not answer.')
    return decode(result.stdout)
  }

  /** `search` lists a locked item too. It exits 0 with no output when there is no such item. */
  private holds(account: string): boolean {
    const result = spawnSync(this.command, ['search', 'service', this.service, 'account', checkedAccount(account)], { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS })
    return result.status !== 0 || result.stdout !== ''
  }

  write(account: string, text: string): void {
    const result = spawnSync(this.command, ['store', `--label=${this.service}`, 'service', this.service, 'account', checkedAccount(account)], { input: encode(text), encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS })
    if (result.status !== 0) throw new Error('The Secret Service did not save the secret.')
  }

  remove(account: string): void {
    const result = spawnSync(this.command, ['clear', 'service', this.service, 'account', checkedAccount(account)], { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS })
    if (result.status !== 0 && result.status !== 1) throw new Error('The Secret Service did not remove the secret.')
  }
}

export function keyringNamed(name: KeyringName, service: string): Keyring {
  return name === 'keychain' ? new KeychainKeyring(service) : new LibsecretKeyring(service)
}

const PROBE_ACCOUNT = 'solus-probe'

/** True when the keyring saves, reads, and removes a value now. A locked keychain or no Secret Service fails here. */
export function keyringAnswers(keyring: Keyring): boolean {
  try {
    const text = `probe-${Date.now()}`
    keyring.write(PROBE_ACCOUNT, text)
    const read = keyring.read(PROBE_ACCOUNT)
    keyring.remove(PROBE_ACCOUNT)
    return read === text
  } catch {
    return false
  }
}

/** The key store this OS offers, or null. */
export function systemKeyringName(): KeyringName | null {
  if (process.platform === 'darwin') return 'keychain'
  if (process.platform === 'linux') return 'libsecret'
  return null
}
