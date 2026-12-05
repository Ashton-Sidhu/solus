import { lstat, mkdir, readdir, readlink, rm, rmdir, stat, symlink, unlink } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { isInsideRoot } from '../paths'


const samePlace = (a: string, b: string): boolean => resolve(a) === resolve(b)

async function isCheckout(folder: string): Promise<boolean> {
  return (await lstat(join(folder, '.git')).catch(() => null)) !== null
}

async function linkTo(original: string, link: string): Promise<void> {
  const isFolder = (await stat(original).catch(() => null))?.isDirectory() ?? false
  await symlink(original, link, isFolder ? 'junction' : 'file')
}

export async function linkPlainFolder(original: string, folder: string, unlinked: readonly string[]): Promise<void> {
  await mkdir(folder, { recursive: true })
  for (const entry of await readdir(original, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const source = join(original, entry.name)
    const target = join(folder, entry.name)
    if (unlinked.some((place) => samePlace(place, source))) continue
    const present = await lstat(target).catch(() => null)
    if (unlinked.some((place) => isInsideRoot(source, place))) {
      if (!present?.isSymbolicLink()) await linkPlainFolder(source, target, unlinked)
      continue
    }
    if (present) continue
    if (!entry.isFile() && await isCheckout(source)) continue
    await linkTo(source, target)
  }
}

export async function openPlaceInLinks(original: string, folder: string, place: string): Promise<() => Promise<void>> {
  const segments = relative(folder, place).split(sep)
  const originalPlace = join(original, ...segments)
  let restore = async (): Promise<void> => {}
  let current = folder
  let source = original
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment)
    source = join(source, segment)
    const entry = await lstat(current).catch(() => null)
    if (!entry) break
    if (!entry.isSymbolicLink()) continue
    const link = current
    const linkedTo = await readlink(link)
    await unlink(link)
    restore = async () => {
      await rm(link, { recursive: true, force: true })
      await linkTo(linkedTo, link)
    }
    if (index < segments.length - 1) await linkPlainFolder(source, link, [originalPlace])
    break
  }
  return restore
}

export async function removeLinks(folder: string, kept: readonly string[], mayUnlink?: (path: string) => Promise<boolean>): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => null)
  if (!entries) return []
  const realFiles: string[] = []
  for (const entry of entries) {
    const path = join(folder, entry.name)
    if (kept.some((place) => samePlace(place, path))) continue
    if (entry.isSymbolicLink()) {
      if (!mayUnlink || await mayUnlink(path)) await unlink(path)
      else realFiles.push(path)
    }
    else if (entry.isDirectory() && !(await isCheckout(path))) realFiles.push(...await removeLinks(path, kept, mayUnlink))
    else realFiles.push(path)
  }
  await rmdir(folder).catch(() => {})
  return realFiles
}
