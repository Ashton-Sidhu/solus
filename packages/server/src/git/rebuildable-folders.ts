import { lstat, open, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { createLogger } from '../logger'
import { runAsync } from './exec'

const log = createLogger('main', 'rebuildable-folders')

// Packages that pnpm hard links from its store measure near zero: a delete would only cost a reinstall.
const WORTH_FREEING_BYTES = 50 * 1024 * 1024
const LOOK_AGAIN_MS = 24 * 60 * 60_000
const REMAINS_PREFIX = '.removing-'
// https://bford.info/cachedir/: how Cargo, uv and others mark a folder that they can fill again.
const CACHE_TAG = 'CACHEDIR.TAG'
const CACHE_TAG_SIGNATURE = 'Signature: 8a477f597d28d172789f06886806bc55'

interface FolderWork {
  kind: 'measure' | 'remove'
  folders: string[]
  remainsPrefix: string
  cacheTag: string
}

export interface ReclaimedFolders {
  names: string[]
  bytes: number
}

/**
 * Plain source text, because the bundler rewrites a function so that its text no longer runs on its own.
 * A removal first moves the entries of each folder into a folder inside it. Until the first delete, any
 * failure moves everything back. A delete that is cut short stays in the ignored folder for the next cleanup.
 */
const folderWorkerSource = String.raw`
  const { parentPort, workerData: work } = require('node:worker_threads')
  const path = require('node:path')
  // Electron's own fs treats an .asar file as a folder and cannot delete it. original-fs can.
  const fs = process.getBuiltinModule('original-fs') ?? require('node:fs')
  const links = []

  function inspect(root) {
    const device = fs.lstatSync(root).dev
    const hardLinks = new Map()
    const pending = [root]
    let bytes = 0
    while (pending.length) {
      const folder = pending.pop()
      const entries = fs.readdirSync(folder)
      const names = new Set(entries.map((name) => name.toLowerCase()))
      if (names.has('.git') || ['head', 'objects', 'refs'].every((name) => names.has(name))) throw new Error(folder + ' is a Git repository.')
      for (const name of entries) {
        const target = path.join(folder, name)
        const info = fs.lstatSync(target)
        if (info.dev !== device) throw new Error(target + ' is on another disk.')
        if (info.isSymbolicLink()) links.push(target)
        if (info.isDirectory()) pending.push(target)
        if (info.isFile() && info.nlink > 1) {
          const seen = (hardLinks.get(info.ino) ?? 0) + 1
          hardLinks.set(info.ino, seen)
          if (seen < info.nlink) continue
        }
        bytes += info.blocks * 512
      }
    }
    return bytes
  }

  function remove() {
    const moved = []
    const asides = []
    const tags = new Map()
    let bytes = 0
    try {
      for (const folder of work.folders) {
        if (!fs.lstatSync(folder).isDirectory() || fs.realpathSync(folder) !== folder) throw new Error(folder + ' is no longer a folder.')
        const names = fs.readdirSync(folder)
        const aside = fs.mkdtempSync(path.join(folder, work.remainsPrefix))
        asides.push(aside)
        for (const name of names) {
          const from = path.join(folder, name)
          // The tag stays in place until last: without it the next cleanup would not know the folder.
          if (name === work.cacheTag) {
            tags.set(from, fs.lstatSync(from).mtimeMs)
            continue
          }
          const to = path.join(aside, name)
          fs.renameSync(from, to)
          moved.push({ from, to })
        }
      }
      for (const aside of asides) bytes += inspect(aside)
    } catch (error) {
      for (const { from, to } of moved.reverse()) if (!fs.lstatSync(from, { throwIfNoEntry: false })) fs.renameSync(to, from)
      for (const aside of asides) if (fs.readdirSync(aside).length === 0) fs.rmdirSync(aside)
      throw error
    }

    // A recursive delete can stop at a Windows junction whose target moved.
    for (const link of links) fs.unlinkSync(link)
    for (const [index, folder] of work.folders.entries()) {
      fs.rmSync(asides[index], { recursive: true, force: true, maxRetries: 3 })
      const rest = fs.readdirSync(folder).map((name) => path.join(folder, name))
      // Something wrote here after the move, so what it wrote stays.
      if (rest.some((entry) => tags.get(entry) !== fs.lstatSync(entry, { throwIfNoEntry: false })?.mtimeMs)) continue
      for (const entry of rest) fs.unlinkSync(entry)
      try { fs.rmdirSync(folder) } catch (error) { if (error.code !== 'ENOTEMPTY') throw error }
    }
    return bytes
  }

  parentPort.postMessage(work.kind === 'remove' ? remove() : work.folders.reduce((bytes, folder) => bytes + inspect(folder), 0))
`

async function inWorker(kind: FolderWork['kind'], folders: string[]): Promise<number> {
  const work: FolderWork = { kind, folders, remainsPrefix: REMAINS_PREFIX, cacheTag: CACHE_TAG }
  const worker = new Worker(folderWorkerSource, { eval: true, workerData: work })
  try {
    return await new Promise<number>((resolve, reject) => {
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', (code) => reject(new Error(`The folder worker stopped with exit code ${code}.`)))
    })
  } finally {
    await worker.terminate()
  }
}

async function isTaggedCache(folder: string): Promise<boolean> {
  const tag = path.join(folder, CACHE_TAG)
  if (!(await lstat(tag).catch(() => null))?.isFile()) return false
  const file = await open(tag).catch(() => null)
  if (!file) return false
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(CACHE_TAG_SIGNATURE.length), 0, CACHE_TAG_SIGNATURE.length, 0)
    return buffer.toString('latin1', 0, bytesRead) === CACHE_TAG_SIGNATURE
  } finally {
    await file.close()
  }
}

/**
 * Git picks the folders: it lists only those that hold no tracked file, and never a link or a repository.
 * HEAD counts as tracked too, because after `git rm --cached` an edit to a file exists only on disk.
 * All `node_modules` of a worktree are one group, because workspace packages link into each other.
 */
async function rebuildableGroups(root: string): Promise<string[][]> {
  // Bound to this folder, so a `core.worktree` setting cannot make Git answer for another one.
  const env = { GIT_DIR: path.join(root, '.git'), GIT_WORK_TREE: root, GIT_NO_LAZY_FETCH: '1' }
  const listing = await runAsync('git', ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--with-tree=HEAD'], root, { env, raw: true })
  const packages: string[] = []
  const caches: string[] = []
  for (const entry of listing.split('\0')) {
    // A name that is not UTF-8 decodes to text that is not the path on disk.
    if (!entry.endsWith('/') || entry.includes('�')) continue
    const name = entry.slice(0, -1)
    const folder = path.join(root, name)
    if (await realpath(folder).catch(() => null) !== folder) continue
    if (path.basename(folder) === 'node_modules') packages.push(name)
    else if (await isTaggedCache(folder)) caches.push(name)
  }
  const found = [...packages, ...caches]
  if (!found.length) return []
  // Git also lists a folder that no rule names when all its files happen to be ignored, such as a lone .env.
  const checked = await runAsync('git', ['check-ignore', '-z', '--stdin'], root, { env, raw: true, input: found.map((name) => `${name}\0`).join('') }).catch(() => '')
  const ignored = new Set(checked.split('\0'))
  const foldersOf = (names: string[]) => names.filter((name) => ignored.has(name)).map((name) => path.join(root, name))
  const installed = foldersOf(packages)
  return [...(installed.length ? [installed] : []), ...foldersOf(caches).map((folder) => [folder])]
}

async function holdsRemains(folder: string): Promise<boolean> {
  return (await readdir(folder).catch(() => [])).some((name) => name.startsWith(REMAINS_PREFIX))
}

async function filterFolders(folders: string[], test: (folder: string) => Promise<boolean>): Promise<string[]> {
  const passes = await Promise.all(folders.map(test))
  return folders.filter((_, index) => passes[index])
}

const leftUntil = new Map<string, number>()

export async function reclaimRebuildableFolders(worktreePath: string, mayRemove: () => Promise<boolean>, now: number): Promise<ReclaimedFolders | null> {
  const root = await realpath(worktreePath)
  for (const [folder, until] of leftUntil) if (until <= now) leftUntil.delete(folder)
  const leave = (group: string[]) => leftUntil.set(group[0], now + LOOK_AGAIN_MS)
  const chosen: string[][] = []
  for (const group of await rebuildableGroups(root)) {
    if (leftUntil.has(group[0])) continue
    const bytes = await inWorker('measure', group).catch((error) => {
      log.info('rebuildable_folders_left', { worktreePath, error: String(error) })
      return null
    })
    if (bytes !== null && (bytes >= WORTH_FREEING_BYTES || (await filterFolders(group, holdsRemains)).length)) chosen.push(group)
    else leave(group)
  }
  if (!chosen.length) return null

  const folders = chosen.flat()
  const current = new Set((await rebuildableGroups(root)).flat())
  if (!folders.every((folder) => current.has(folder))) return null
  const whole = await filterFolders(folders, async (folder) => !await holdsRemains(folder))
  if (!await mayRemove()) return null
  const namesOf = (removed: string[]) => [...new Set(removed.map((folder) => path.basename(folder)))]
  try {
    return { names: namesOf(folders), bytes: await inWorker('remove', folders) }
  } catch (error) {
    log.warn('rebuildable_folders_remove_failed', { worktreePath, error: String(error) })
    chosen.forEach(leave)
    const cut = await filterFolders(whole, holdsRemains)
    return cut.length ? { names: namesOf(cut), bytes: 0 } : null
  }
}
