import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const GITDIR_LINE = /^gitdir:\s*(.+?)\s*$/m

function gitFolderOf(checkoutRoot: string): string | null {
  const entry = join(checkoutRoot, '.git')
  const info = statSync(entry, { throwIfNoEntry: false })
  if (!info) return null
  if (info.isDirectory()) return entry
  const target = GITDIR_LINE.exec(readFileSync(entry, 'utf8'))?.[1]
  return target ? resolve(checkoutRoot, target) : null
}

function isGitFolder(folder: string): boolean {
  return ['HEAD', 'objects', 'refs'].every((name) => existsSync(join(folder, name)))
}

export function checkoutRootOf(cwd: string): string | null {
  let folder = realpathSync.native(cwd)
  for (;;) {
    const gitFolder = gitFolderOf(folder)
    if (gitFolder && existsSync(join(gitFolder, 'HEAD'))) return folder
    if (isGitFolder(folder)) return null
    const parent = dirname(folder)
    if (parent === folder) return null
    folder = parent
  }
}

export function sharedGitFolderOf(checkoutRoot: string): string | null {
  const gitFolder = gitFolderOf(checkoutRoot)
  if (!gitFolder) return null
  const pointer = join(gitFolder, 'commondir')
  return existsSync(pointer) ? resolve(gitFolder, readFileSync(pointer, 'utf8').trim()) : gitFolder
}
