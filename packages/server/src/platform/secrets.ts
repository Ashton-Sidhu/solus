import { spawnSync } from 'child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import { userInfo } from 'os'
import { join } from 'path'
import type { z } from 'zod'
import { KEYRING_TEXT_MAX_BYTES, keyringAnswers, keyringNamed, keyringService, systemKeyringName, type Keyring, type KeyringName } from './keyring'
import { dataDir } from './paths'
import { replaceFile } from './replace-file'
import { platformServices, type PlatformSafeStorage } from './services'

/** A secret is saved but cannot be read now: the key store is locked or slow, or its file gave an error. */
export class SecretUnreadableError extends Error {
  constructor(cause: unknown) {
    super('Solus could not read the secrets saved on this host, so it did not change them. Unlock the system keyring, then try again.', { cause })
    this.name = 'SecretUnreadableError'
  }
}

export interface SecretStore {
  /** Null when nothing is saved, and also when the secret cannot be read now. */
  loadJson<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null
  /**
   * For a caller that saves the secret again with a part of it changed. It
   * throws `SecretUnreadableError` when the secret cannot be read now, because
   * a save after that would erase the other parts.
   */
  loadJsonToChange<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null
  saveJson<T>(key: string, electronPath: string, value: T): void
  remove(key: string, electronPath: string): void
  canSave(): boolean
}

function readSecretFile(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw new SecretUnreadableError(error)
  }
}

function parseSecret<T>(text: string, schema: z.ZodType<T>): T | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

class ElectronSecretStore implements SecretStore {
  constructor(private readonly safeStorage: PlatformSafeStorage) {}

  loadJson<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    try {
      return this.loadJsonToChange(key, electronPath, schema)
    } catch {
      return null
    }
  }

  loadJsonToChange<T>(_key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    const encrypted = readSecretFile(electronPath)
    if (!encrypted) return null
    let text: string
    try {
      text = this.safeStorage.decryptString(encrypted)
    } catch (error) {
      if (!this.canSave()) throw new SecretUnreadableError(error)
      // The key works, so no later read can open this file.
      return null
    }
    return parseSecret(text, schema)
  }

  saveJson<T>(_key: string, electronPath: string, value: T): void {
    if (!this.canSave()) throw new Error('Secure storage is unavailable.')
    const encrypted = this.safeStorage.encryptString(JSON.stringify(value))
    replaceFile(electronPath, encrypted)
  }

  remove(_key: string, electronPath: string): void {
    if (existsSync(electronPath)) unlinkSync(electronPath)
  }

  canSave(): boolean {
    return this.safeStorage.isEncryptionAvailable()
  }
}

export type RestrictFolder = (dir: string) => void

export function restrictWindowsFolder(dir: string): void {
  const icacls = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe')
  const user = userInfo().username
  const result = spawnSync(icacls, [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'], { windowsHide: true })
  if (result.status !== 0) throw new Error('Windows could not limit the secrets folder to this user.')
}

export class FileSecretStore implements SecretStore {
  constructor(private readonly restrictFolder: RestrictFolder | null) {}

  pathOf(name: string): string {
    return join(dataDir(), 'secrets', name)
  }

  private fileFor(key: string): string {
    return this.pathOf(`${key}.json`)
  }

  write(name: string, data: string | Buffer): void {
    const dir = join(dataDir(), 'secrets')
    const isNew = !existsSync(dir)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
    if (isNew) this.restrictFolder?.(dir)
    replaceFile(this.pathOf(name), data)
  }

  loadJson<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    try {
      return this.loadJsonToChange(key, electronPath, schema)
    } catch {
      return null
    }
  }

  loadJsonToChange<T>(key: string, _electronPath: string, schema: z.ZodType<T>): T | null {
    const stored = readSecretFile(this.fileFor(key))
    return stored && parseSecret(stored.toString('utf8'), schema)
  }

  saveJson<T>(key: string, _electronPath: string, value: T): void {
    this.write(`${key}.json`, JSON.stringify(value))
  }

  remove(key: string, _electronPath: string): void {
    const path = this.fileFor(key)
    if (existsSync(path)) unlinkSync(path)
  }

  canSave(): boolean {
    return true
  }
}

const SEALED_ENTRY = /^sealed:([0-9a-f]{32}):([0-9a-f]{64})$/
const SEAL_CIPHER = 'aes-256-gcm'
const SEAL_IV_BYTES = 12
const SEAL_TAG_BYTES = 16

function seal(text: string, sealKey: Buffer): Buffer {
  const iv = randomBytes(SEAL_IV_BYTES)
  const cipher = createCipheriv(SEAL_CIPHER, sealKey, iv, { authTagLength: SEAL_TAG_BYTES })
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), sealed])
}

function unseal(data: Buffer, sealKey: Buffer): string {
  const sealedFrom = SEAL_IV_BYTES + SEAL_TAG_BYTES
  const decipher = createDecipheriv(SEAL_CIPHER, sealKey, data.subarray(0, SEAL_IV_BYTES), { authTagLength: SEAL_TAG_BYTES })
  decipher.setAuthTag(data.subarray(SEAL_IV_BYTES, sealedFrom))
  return Buffer.concat([decipher.update(data.subarray(sealedFrom)), decipher.final()]).toString('utf8')
}

const sealedFileName = (key: string, id: string) => `${key}.${id}.sealed`

function sealedFileOf(key: string, entry: string | null): { name: string; sealKey: Buffer } | null {
  const match = entry === null ? null : SEALED_ENTRY.exec(entry)
  return match ? { name: sealedFileName(key, match[1]), sealKey: Buffer.from(match[2], 'hex') } : null
}

/**
 * Secrets in the key store of the OS. An
 * entry that a file still holds from before is read from there, and moves to
 * the key store on its next save.
 *
 * A value too long for one entry goes encrypted into a new file, and its entry
 * holds the name and the key of that file. The entry changes last and the old
 * file goes after it, so a save that fails leaves the old value.
 */
export class KeyringSecretStore implements SecretStore {
  constructor(private readonly keyring: Keyring, private readonly files: FileSecretStore) {}

  loadJson<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    try {
      return this.loadJsonToChange(key, electronPath, schema)
    } catch {
      return this.files.loadJson(key, electronPath, schema)
    }
  }

  loadJsonToChange<T>(key: string, electronPath: string, schema: z.ZodType<T>): T | null {
    const text = this.textOf(key, this.entryOf(key))
    return text === null ? this.files.loadJsonToChange(key, electronPath, schema) : parseSecret(text, schema)
  }

  private entryOf(key: string): string | null {
    try {
      return this.keyring.read(key)
    } catch (error) {
      throw new SecretUnreadableError(error)
    }
  }

  saveJson<T>(key: string, electronPath: string, value: T): void {
    const text = JSON.stringify(value)
    const held = this.entryOf(key)
    if (Buffer.byteLength(text) <= KEYRING_TEXT_MAX_BYTES) this.keyring.write(key, text)
    else this.saveSealed(key, text)
    this.removeSealedFile(key, held)
    this.files.remove(key, electronPath)
  }

  private textOf(key: string, entry: string | null): string | null {
    const file = sealedFileOf(key, entry)
    if (!file) return entry
    const sealed = readSecretFile(this.files.pathOf(file.name))
    try {
      return sealed && unseal(sealed, file.sealKey)
    } catch {
      // The cipher refuses a changed file always, so no later read can open it.
      return null
    }
  }

  private saveSealed(key: string, text: string): void {
    const id = randomBytes(16).toString('hex')
    const sealKey = randomBytes(32)
    this.files.write(sealedFileName(key, id), seal(text, sealKey))
    this.keyring.write(key, `sealed:${id}:${sealKey.toString('hex')}`)
  }

  private removeSealedFile(key: string, entry: string | null): void {
    const file = sealedFileOf(key, entry)
    if (file) rmSync(this.files.pathOf(file.name), { force: true })
  }

  remove(key: string, electronPath: string): void {
    const held = this.entryOf(key)
    this.keyring.remove(key)
    this.removeSealedFile(key, held)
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
