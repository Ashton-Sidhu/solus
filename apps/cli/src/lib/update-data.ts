import { closeSync, copyFileSync, cpSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync, readdirSync, rmSync, statfsSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isInsideHostPath } from '@solus/contracts/host-path'
import { renameRetrying } from './rename-retry'

const SKIPPED_PATHS = [['logs'], ['models'], ['chrome-for-testing'], ['agents', '*', 'releases']]
const DATABASE_EXTENSIONS = ['.db', '.sqlite']
const MIN_FREE_MARGIN_BYTES = 64 * 1024 * 1024

export interface UpdateDataCopy {
  finish(): void
  discard(): void
}

interface OpenDatabase {
  path: string
  reader: DatabaseSync
}

function isSkipped(relativePath: string): boolean {
  const segments = relativePath.split(sep)
  return SKIPPED_PATHS.some((pattern) => pattern.length === segments.length && pattern.every((part, index) => part === '*' || part === segments[index]))
}

function skippedPaths(dataDir: string): string[] {
  const paths = ['logs', 'models', 'chrome-for-testing']
  const agents = join(dataDir, 'agents')
  if (existsSync(agents)) for (const agent of readdirSync(agents)) paths.push(join('agents', agent, 'releases'))
  return paths.filter((path) => existsSync(join(dataDir, path)))
}

function snapshotFiles(dataDir: string, relativeDir = ''): string[] {
  const files: string[] = []
  for (const name of readdirSync(join(dataDir, relativeDir))) {
    const relativePath = join(relativeDir, name)
    if (isSkipped(relativePath)) continue
    const stat = lstatSync(join(dataDir, relativePath))
    if (stat.isDirectory()) files.push(...snapshotFiles(dataDir, relativePath))
    else files.push(relativePath)
  }
  return files
}

function assertFreeSpace(runtimeDir: string, dataDir: string, files: string[]): void {
  const neededBytes = files.reduce((total, file) => total + lstatSync(join(dataDir, file)).size, 0)
  const required = neededBytes + Math.max(MIN_FREE_MARGIN_BYTES, neededBytes / 10)
  const disk = statfsSync(runtimeDir)
  const freeBytes = disk.bavail * disk.bsize
  if (freeBytes < required) {
    const megabytes = (bytes: number) => Math.ceil(bytes / 1024 / 1024)
    throw new Error(`There is not enough free disk space to back up the Solus data. The update needs ${megabytes(required)} MB and ${megabytes(freeBytes)} MB is free.`)
  }
}

function openForCopy(dataDir: string, stage: string, relativePath: string): OpenDatabase | null {
  const path = join(dataDir, relativePath)
  let reader: DatabaseSync | null = null
  try {
    reader = new DatabaseSync(path, { readOnly: true })
    const mode = reader.prepare('PRAGMA journal_mode').get()?.journal_mode
    if (String(mode).toLowerCase() !== 'wal') { reader.close(); return null }
    reader.exec('BEGIN')
    reader.prepare('SELECT count(*) FROM sqlite_schema').get()
    mkdirSync(dirname(join(stage, relativePath)), { recursive: true })
    copyFileSync(path, join(stage, relativePath))
    return { path: relativePath, reader }
  } catch {
    reader?.close()
    rmSync(join(stage, relativePath), { force: true })
    return null
  }
}

export function beginUpdateData(runtimeDir: string, dataDir: string): UpdateDataCopy {
  const runtime = resolve(runtimeDir)
  const data = resolve(dataDir)
  if (isInsideHostPath(data, runtime) || isInsideHostPath(runtime, data)) {
    throw new Error('The runtime and data directories must be separate.')
  }
  const backup = join(runtime, 'update-data')
  if (existsSync(backup)) return { finish: () => assertSnapshotPath(runtime, data), discard: () => {} }
  const stage = `${backup}.next`
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  const files = snapshotFiles(data)
  assertFreeSpace(runtime, data, files)
  mkdirSync(stage, { recursive: true })
  const databases = files
    .filter((file) => DATABASE_EXTENSIONS.some((extension) => file.endsWith(extension)) && existsSync(join(data, `${file}-wal`)))
    .map((file) => openForCopy(data, stage, file))
    .filter((database) => database !== null)
  let isOpen = true
  const close = () => {
    if (!isOpen) return
    isOpen = false
    for (const database of databases) database.reader.close()
  }
  return {
    finish: () => {
      writeFileSync(join(runtime, 'update-data-path'), data, { mode: 0o600 })
      syncFile(join(runtime, 'update-data-path'))
      const copied = new Set<string>()
      for (const database of databases) {
        for (const suffix of ['', '-wal', '-shm']) copied.add(`${database.path}${suffix}`)
        copyFileSync(join(data, `${database.path}-wal`), join(stage, `${database.path}-wal`))
      }
      close()
      cpSync(data, stage, {
        recursive: true,
        dereference: false,
        verbatimSymlinks: true,
        filter: (source) => {
          const relativePath = relative(data, source)
          return relativePath === '' || (!isSkipped(relativePath) && !copied.has(relativePath))
        },
      })
      syncTree(stage)
      renameRetrying(stage, backup)
      syncDirectory(runtime)
    },
    discard: () => {
      close()
      rmSync(stage, { recursive: true, force: true })
    },
  }
}

export function restoreUpdateData(runtimeDir: string, dataDir: string): void {
  const backup = join(runtimeDir, 'update-data')
  if (!existsSync(backup)) return
  assertSnapshotPath(runtimeDir, dataDir)
  const restored = `${dataDir}.solus-restore`
  rmSync(restored, { recursive: true, force: true })
  cpSync(backup, restored, { recursive: true, dereference: false, verbatimSymlinks: true })
  for (const name of ['server.lock', 'server.pid']) rmSync(join(restored, name), { force: true })
  syncTree(restored)
  for (const path of skippedPaths(dataDir)) {
    if (existsSync(join(restored, path))) continue
    mkdirSync(dirname(join(restored, path)), { recursive: true })
    renameRetrying(join(dataDir, path), join(restored, path))
  }
  rmSync(dataDir, { recursive: true, force: true })
  renameRetrying(restored, dataDir)
  syncDirectory(dirname(dataDir))
}

export function discardUpdateData(runtimeDir: string): void {
  rmSync(join(runtimeDir, 'update-data'), { recursive: true, force: true })
  rmSync(join(runtimeDir, 'update-data-path'), { force: true })
}

export function syncDirectory(directory: string, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') return
  const fd = openSync(directory, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

export function syncFile(file: string, platform: NodeJS.Platform = process.platform): void {
  let fd: number
  try { fd = openSync(file, platform === 'win32' ? 'r+' : 'r') } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) return
    throw error
  }
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function syncTree(path: string): void {
  const stat = lstatSync(path)
  if (stat.isSymbolicLink()) return
  if (!stat.isDirectory()) { syncFile(path); return }
  for (const name of readdirSync(path)) syncTree(join(path, name))
  syncDirectory(path)
}

function assertSnapshotPath(runtimeDir: string, dataDir: string): void {
  if (readFileSync(join(runtimeDir, 'update-data-path'), 'utf8') !== resolve(dataDir)) {
    throw new Error('This update belongs to another data directory. Start Solus with the original --data-dir.')
  }
}
