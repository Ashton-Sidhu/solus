import { basename, dirname, join } from 'path'
import { lstat, mkdir, readdir, realpath, rename, rm, writeFile as writeTextFile } from 'fs/promises'
import { z } from 'zod'
import type { ProjectFileMutation, ProjectFileMutationResult } from '@solus/contracts/types'
import { isInsideRoot, toRootRelativePath } from '../paths'

const filesystemErrorSchema = z.object({ code: z.string().optional() })

export function friendlyMutationError(error: Error, fallback: string): string {
  const parsed = filesystemErrorSchema.safeParse(error)
  const code = parsed.success ? parsed.data.code : undefined
  if (code === 'EEXIST') return 'Something with that name already exists here.'
  if (code === 'ENOENT') return 'That location no longer exists.'
  if (code === 'EACCES' || code === 'EPERM') return 'You don’t have permission to change this location.'
  if (code === 'EISDIR' || code === 'ENOTDIR') return 'That name is already taken by a different kind of entry.'
  return fallback
}

export async function applyProjectFileMutation(
  root: string,
  mutation: ProjectFileMutation,
): Promise<ProjectFileMutationResult> {
  try {
    return await runProjectFileMutation(root, mutation)
  } catch (error) {
    if (!(error instanceof Error)) return { ok: false, error: String(error) }
    return { ok: false, error: friendlyMutationError(error, error.message) }
  }
}

async function runProjectFileMutation(
  root: string,
  mutation: ProjectFileMutation,
): Promise<ProjectFileMutationResult> {
  const realRoot = await realpath(root)
  const rawPath = mutation.path.trim()
  const relativePath = toRootRelativePath(realRoot, rawPath)
  const target = await resolveInsideRoot(realRoot, relativePath, rawPath)

  switch (mutation.op) {
    case 'createFile': {
      await mkdir(dirname(target), { recursive: true })
      await writeTextFile(target, '', { flag: 'wx' })
      return { ok: true, path: relativePath }
    }
    case 'createFolder': {
      await mkdir(dirname(target), { recursive: true })
      await mkdir(target)
      return { ok: true, path: `${relativePath}/` }
    }
    case 'rename': {
      const rawDestination = mutation.toPath.trim()
      const destinationRelative = toRootRelativePath(realRoot, rawDestination)
      const destination = await resolveInsideRoot(realRoot, destinationRelative, rawDestination)
      await mkdir(dirname(destination), { recursive: true })
      if (await isNameTaken(destination, target)) {
        return { ok: false, error: 'Something with that name already exists here.' }
      }
      await rename(target, destination)
      return { ok: true, path: mutation.path.endsWith('/') ? `${destinationRelative}/` : destinationRelative }
    }
    case 'delete': {
      await rm(target, { recursive: true, force: true })
      return { ok: true, path: '' }
    }
  }
}

async function isNameTaken(destination: string, source: string): Promise<boolean> {
  if (destination === source) return false
  const [occupant, entry] = await Promise.all([lstat(destination).catch(() => null), lstat(source).catch(() => null)])
  if (!occupant) return false
  const isSameEntry = !!entry && entry.ino === occupant.ino && entry.dev === occupant.dev && dirname(destination) === dirname(source)
  if (!isSameEntry) return true
  return (await readdir(dirname(destination))).includes(basename(destination))
}

async function resolveInsideRoot(realRoot: string, relativePath: string, raw: string): Promise<string> {
  const lexical = join(realRoot, relativePath)
  const parent = await realExistingPath(dirname(lexical))
  if (!isInsideRoot(realRoot, parent)) throw new Error(`File path is outside the repository: ${raw}`)
  return join(parent, basename(lexical))
}

async function realExistingPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    const parsed = filesystemErrorSchema.safeParse(error)
    if (!parsed.success || parsed.data.code !== 'ENOENT') throw error
    if (await lstat(path).then(() => true, () => false)) throw error
    const parent = dirname(path)
    if (parent === path) throw error
    return join(await realExistingPath(parent), basename(path))
  }
}
