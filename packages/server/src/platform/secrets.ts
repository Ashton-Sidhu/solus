import { spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { userInfo } from 'os'
import { join } from 'path'
import type { z } from 'zod'
import { keyringAnswers, keyringNamed, keyringService, systemKeyringName, type Keyring, type KeyringName } from './keyring'
import { dataDir } from './paths'
import { platformServices, type PlatformSafeStorage } from './services'

export interface SecretStore {
  loadJson<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null
  saveJson<T>(key: string, electronPath: string, value: T): void
  remove(key: string, electronPath: string): void
  canSave(): boolean
}

class ElectronSecretStore implements SecretStore {
  constructor(private readonly safeStorage: PlatformSafeStorage) {}

  loadJson<T>(_key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    if (!existsSync(electronPath)) return null
    try {
      const encrypted = readFileSync(electronPath)
      const parsed = schema.safeParse(JSON.parse(this.safeStorage.decryptString(encrypted)))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  saveJson<T>(_key: string, electronPath: string, value: T): void {
    if (!this.canSave()) throw new Error('Secure storage is unavailable.')
    const encrypted = this.safeStorage.encryptString(JSON.stringify(value))
    writeFileSync(electronPath, encrypted, { mode: 0o600 })
  }

  remove(_key: string, electronPath: string): void {
    if (existsSync(electronPath)) unlinkSync(electronPath)
  }

  canSave(): boolean {
    return this.safeStorage.isEncryptionAvailable()
  }
}

/**
 * Gives a new secrets folder to this user alone. POSIX does it with `0o700`.
 * Windows ignores file modes, so there the folder stops inheriting its parent's
 * access and grants it to this user and SYSTEM only: a data folder outside the
 * user profile (`C:\solus-data`) inherits write access for every user.
 */
export type RestrictFolder = (dir: string) => void

export function restrictWindowsFolder(dir: string): void {
  const icacls = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe')
  // The plain name: an SSH session sets USERDOMAIN to WORKGROUP, which names no account.
  const user = userInfo().username
  const result = spawnSync(icacls, [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'], { windowsHide: true })
  if (result.status !== 0) throw new Error('Windows could not limit the secrets folder to this user.')
}

/** The standalone server's secrets, one JSON file each, in a folder only this user can open. */
export class FileSecretStore implements SecretStore {
  constructor(private readonly restrictFolder: RestrictFolder | null) {}

  private fileFor(key: string): string {
    return join(dataDir(), 'secrets', `${key}.json`)
  }

  loadJson<T>(key: string, _electronPath: string, schema: z.ZodType<T>): T | null {
    const path = this.fileFor(key)
    if (!existsSync(path)) return null
    try {
      const parsed = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  saveJson<T>(key: string, _electronPath: string, value: T): void {
    const dir = join(dataDir(), 'secrets')
    const isNew = !existsSync(dir)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
    if (isNew) this.restrictFolder?.(dir)
    const path = this.fileFor(key)
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 })
    chmodSync(path, 0o600)
  }

  remove(key: string, _electronPath: string): void {
    const path = this.fileFor(key)
    if (existsSync(path)) unlinkSync(path)
  }

  canSave(): boolean {
    return true
  }
}

/**
 * Secrets in the key store of the OS (docs/plans/password-vault.md §4.2). An
 * entry that a file still holds from before is read from there, and moves to
 * the key store on its next save.
 */
export class KeyringSecretStore implements SecretStore {
  constructor(private readonly keyring: Keyring, private readonly files: FileSecretStore) {}

  loadJson<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    let text: string | null
    try {
      text = this.keyring.read(key)
    } catch {
      text = null
    }
    if (text === null) return this.files.loadJson(key, electronPath, schema)
    try {
      const parsed = schema.safeParse(JSON.parse(text))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  saveJson<T>(key: string, electronPath: string, value: T): void {
    this.keyring.write(key, JSON.stringify(value))
    this.files.remove(key, electronPath)
  }

  remove(key: string, electronPath: string): void {
    this.keyring.remove(key)
    this.files.remove(key, electronPath)
  }

  canSave(): boolean {
    return true
  }
}

/** What keeps this host's secrets: the desktop app's key, a key store of the OS, or a file only. */
export type SecretProtection = 'app' | KeyringName | 'file'

let store: SecretStore | null = null
let protection: SecretProtection = 'file'

/** The key store that boot chose for this data folder, so every process of the host (the git helper too) reads the same one. */
function chosenKeyringFile(): string {
  return join(dataDir(), 'secret-store')
}

function chosenKeyring(): KeyringName | null {
  try {
    const name = readFileSync(chosenKeyringFile(), 'utf8').trim()
    return name === 'keychain' || name === 'libsecret' ? name : null
  } catch {
    return null
  }
}

function fileStore(): FileSecretStore {
  return new FileSecretStore(process.platform === 'win32' ? restrictWindowsFolder : null)
}

export function secretStore(): SecretStore {
  if (store) return store
  const safeStorage = platformServices().safeStorage
  if (safeStorage) {
    store = new ElectronSecretStore(safeStorage)
    protection = 'app'
    return store
  }
  const keyring = chosenKeyring()
  if (keyring) {
    store = new KeyringSecretStore(keyringNamed(keyring, keyringService(dataDir())), fileStore())
    protection = keyring
    return store
  }
  store = fileStore()
  protection = 'file'
  return store
}

export function secretProtection(): SecretProtection {
  secretStore()
  return protection
}

/**
 * The standalone server chooses at boot, before it reads a secret: the key store
 * of the OS when it answers now, else files.  keeps
 * files, for a test or development host that must not write the developer's
 * keychain. The choice is written to the data folder for the other processes.
 */
export function chooseSecretStore(): SecretProtection {
  const name = process.env.SOLUS_SECRET_STORE === 'file' ? null : systemKeyringName()
  const answers = name !== null && keyringAnswers(keyringNamed(name, keyringService(dataDir())))
  try {
    if (answers) {
      mkdirSync(dataDir(), { recursive: true })
      writeFileSync(chosenKeyringFile(), name, { mode: 0o600 })
    } else if (existsSync(chosenKeyringFile())) {
      unlinkSync(chosenKeyringFile())
    }
  } catch {
    // The choice stays in this process only.
  }
  store = null
  if (!answers) {
    store = fileStore()
    protection = 'file'
    return protection
  }
  return secretProtection()
}
