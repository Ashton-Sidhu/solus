import { opendir, readdir, realpath, stat } from 'fs/promises'
import { dirname, join, relative, sep } from 'path'
import { runAsync } from '../git/exec'
import { isInsideRoot } from '../paths'

function isGitMetadata(path: string): boolean {
  return path.split(sep).some(segment => segment.toLowerCase() === '.git')
}

/** Resolve one checkout path and reject a directory already visited on this branch. */
export async function resolveCheckoutLink(root: string, path: string, scope: string | null) {
  if (!isInsideRoot(root, path)) throw new Error('The path is outside the checkout.')
  const canonicalRoot = await realpath(root)
  const canonicalScope = scope === null ? null : scope ? await realpath(scope) : ''
  const ancestors = new Set<string>()
  let target = canonicalRoot
  let current = canonicalRoot
  let isExternal = false
  let hasExternalParent = false
  const check = (directory: string) => {
    if (canonicalScope !== null && (!canonicalScope || !isInsideRoot(canonicalScope, directory))) {
      throw new Error('The path is outside the shared checkout.')
    }
    if (ancestors.has(directory)) throw new Error('The folder link points to an ancestor.')
    ancestors.add(directory)
    isExternal ||= !isInsideRoot(canonicalRoot, directory)
    if (isExternal && isGitMetadata(directory)) throw new Error('Linked Git metadata is unavailable.')
  }
  check(target)
  for (const part of relative(root, path).split(sep).filter(Boolean)) {
    hasExternalParent = isExternal
    current = join(current, part)
    target = await realpath(current)
    check(target)
  }
  return { target, isExternal, hasExternalParent, ancestors }
}

/** Detect external links even when a mutation would create a missing descendant. */
export async function isExternalCheckoutPath(root: string, path: string): Promise<boolean> {
  if (!isInsideRoot(root, path)) return false
  for (let current = path; current !== root; current = dirname(current)) {
    const result = await resolveCheckoutLink(root, current, null).catch(() => null)
    if (result) {
      return result.hasExternalParent || (result.isExternal && (await stat(result.target).catch(() => null))?.isDirectory() === true)
    }
  }
  return false
}

/** Discover links that the project index omits, then list their visible contents.
 * The checkout index still supplies the ordinary tree and the result has one entry limit. */
export async function listLinkedCheckoutFolders(root: string, directories: string[], limit: number) {
  const linkedDirectories: string[] = []
  const files: string[] = []
  const folders: string[] = []
  const remaining = () => limit - files.length - folders.length

  async function browse(target: string, display: string, ancestors: Set<string>): Promise<void> {
    if (remaining() <= 0 || ancestors.has(target)) return
    const directory = await opendir(target).catch(() => null)
    if (!directory) return
    folders.push(display + '/')
    ancestors.add(target)
    try {
      for await (const entry of directory) {
        if (remaining() <= 0) break
        if (entry.name.startsWith('.')) continue
        const path = join(target, entry.name)
        const child = display + '/' + entry.name
        if (entry.isFile()) files.push(child)
        if (entry.isDirectory()) await browse(path, child, ancestors)
        if (entry.isSymbolicLink()) {
          const canonical = await realpath(path).catch(() => null)
          if (!canonical || isGitMetadata(canonical)) continue
          const kind = await stat(canonical).catch(() => null)
          if (kind?.isDirectory()) await browse(canonical, child, ancestors)
          else if (kind?.isFile()) files.push(child)
        }
      }
    } catch {
      // A linked folder can disappear while it is being read.
    } finally {
      ancestors.delete(target)
    }
  }

  for (let offset = 0; offset < directories.length && remaining() > 0; offset += 32) {
    const links = await Promise.all(directories.slice(offset, offset + 32).map(async (directory) => {
      const entries = await readdir(join(root, directory), { withFileTypes: true }).catch(() => [])
      return entries.filter(entry => entry.isSymbolicLink() && !entry.name.startsWith('.'))
        .map(entry => directory ? directory + '/' + entry.name : entry.name)
    }))
    const candidates = links.flat()
    if (!candidates.length) continue
    const ignored = new Set((await runAsync('git', ['check-ignore', '-z', '--stdin'], root, {
      input: candidates.join('\0') + '\0', raw: true, timeout: 2_000,
    }).catch(() => '')).split('\0'))
    for (const display of candidates) {
      if (ignored.has(display)) continue
      if (remaining() <= 0) break
      const link = await resolveCheckoutLink(root, join(root, display), null).catch(() => null)
      if (!link?.isExternal || !(await stat(link.target).catch(() => null))?.isDirectory()) continue
      link.ancestors.delete(link.target)
      const before = folders.length
      await browse(link.target, display, link.ancestors)
      if (folders.length > before) linkedDirectories.push(display + '/')
    }
  }
  return { linkedDirectories, files, folders, truncated: remaining() <= 0 }
}
