import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { AppConfigValue } from '@solus/contracts/apps'
import { dataDir } from '../platform/paths'
import { renameRetrying } from '../platform/rename-retry'


const MAX_STORAGE_BYTES = 8 * 1024 * 1024
const MAX_KEYS = 2000
const MAX_KEY_LENGTH = 256

const storedValueSchema = z.json()
export type StoredValue = z.infer<typeof storedValueSchema>
const storageFileSchema = z.record(z.string(), storedValueSchema)
type StorageFile = z.infer<typeof storageFileSchema>
const configFileSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))

const STORAGE_FILE = 'storage.json'
const CONFIG_FILE = 'config.json'

export class AppStorage {
  private readonly writes = new Map<string, Promise<void>>()

  constructor(private readonly root: () => string = () => join(dataDir(), 'apps', 'data')) {}

  private folder(appId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(appId)) throw new Error('This app has no data folder: its id is not a folder name.')
    return join(this.root(), appId)
  }

  async folders(appId: string): Promise<{ appFolder: string; filesDir: string }> {
    const appFolder = this.folder(appId)
    const filesDir = join(appFolder, 'files')
    await mkdir(filesDir, { recursive: true })
    return { appFolder, filesDir }
  }

  async config(appId: string): Promise<{ [name: string]: AppConfigValue }> {
    await this.writes.get(appId)
    return configFileSchema.parse(await this.read(appId, CONFIG_FILE))
  }

  setConfig(appId: string, name: string, value: AppConfigValue | null): Promise<void> {
    return this.change(appId, CONFIG_FILE, (stored) => {
      if (value === null) delete stored[name]
      else stored[name] = value
    })
  }

  async get(appId: string, key: string): Promise<StoredValue> {
    await this.writes.get(appId)
    return (await this.read(appId))[checkedKey(key)] ?? null
  }

  async keys(appId: string): Promise<string[]> {
    await this.writes.get(appId)
    return Object.keys(await this.read(appId))
  }

  set(appId: string, key: string, value: StoredValue): Promise<void> {
    const name = checkedKey(key)
    return this.change(appId, STORAGE_FILE, (stored) => {
      if (!(name in stored) && Object.keys(stored).length >= MAX_KEYS) throw new Error(`This app's storage holds ${MAX_KEYS} keys, which is its limit.`)
      stored[name] = value
    })
  }

  delete(appId: string, key: string): Promise<void> {
    const name = checkedKey(key)
    return this.change(appId, STORAGE_FILE, (stored) => {
      delete stored[name]
    })
  }

  async remove(appId: string): Promise<void> {
    await this.writes.get(appId)?.catch(() => {})
    await rm(this.folder(appId), { recursive: true, force: true })
  }

  private async read(appId: string, file: string = STORAGE_FILE): Promise<StorageFile> {
    let text: string
    try {
      text = await readFile(join(this.folder(appId), file), 'utf8')
    } catch {
      return {}
    }
    return storageFileSchema.parse(JSON.parse(text))
  }

  private change(appId: string, file: string, apply: (stored: StorageFile) => void): Promise<void> {
    const run = (this.writes.get(appId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const stored = await this.read(appId, file)
      apply(stored)
      const text = JSON.stringify(stored)
      if (Buffer.byteLength(text) > MAX_STORAGE_BYTES) throw new Error('This app\'s storage is full: it holds at most 8 MiB.')
      const folder = this.folder(appId)
      await mkdir(folder, { recursive: true })
      const temporary = join(folder, `${file}.${process.pid}.tmp`)
      await writeFile(temporary, text)
      await renameRetrying(temporary, join(folder, file))
    })
    this.writes.set(appId, run)
    void run.catch(() => {}).finally(() => {
      if (this.writes.get(appId) === run) this.writes.delete(appId)
    })
    return run
  }
}

function checkedKey(key: string): string {
  if (!key || key.length > MAX_KEY_LENGTH) throw new Error(`A storage key is 1 to ${MAX_KEY_LENGTH} characters.`)
  return key
}
