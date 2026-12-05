import { access, constants, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { CHAT_ROOT_NAME } from '@solus/contracts/chat'
import { TASK_FOLDER_ROOT_NAME } from '@solus/contracts/codebases'
import { attachmentsRoot } from '../../data/assets/attachment-store'
import { folderStateOf } from '../../files/codebase-members'
import { resolveRepoRoot } from '../../git/git-helpers'
import { isInsideRoot, realPathOf } from '../../paths'
import { dataDir, resolveHomePath, solusDir } from '../../platform/paths'
import { listProjects } from '../../project-config/projects-manifest'

export type AttachTarget = { folder: string } | { refused: string }

export async function listedProjectHolding(folder: string): Promise<string | null> {
  const realFolder = await realPathOf(folder)
  let deepest: { path: string; realPath: string } | null = null
  for (const project of await listProjects()) {
    const realPath = await realPathOf(project.path)
    if (isInsideRoot(realPath, realFolder) && (!deepest || realPath.length > deepest.realPath.length)) deepest = { path: project.path, realPath }
  }
  return deepest?.path ?? null
}

export function systemTemporaryPlaces(): string[] {
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot ?? process.env.windir
    return systemRoot ? [tmpdir(), join(systemRoot, 'Temp')] : [tmpdir()]
  }
  return [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders']
}

async function isInPlace(places: readonly string[], realPath: string): Promise<boolean> {
  for (const place of places) {
    if (isInsideRoot(place, realPath) || isInsideRoot(await realPathOf(place), realPath)) return true
  }
  return false
}

export async function refusalForSolusData(resolved: string, realFolder: string): Promise<string | null> {
  if (await isInPlace([attachmentsRoot()], realFolder)) {
    return `"${resolved}" is in the attachment store of this host, which cannot be a session folder. Read an attached file by its path.`
  }
  for (const dataFolder of new Set([solusDir(), dataDir()])) {
    if (!await isInPlace([dataFolder], realFolder)) continue
    const realDataFolder = await realPathOf(dataFolder)
    const isWorkFolder = [TASK_FOLDER_ROOT_NAME, CHAT_ROOT_NAME].some((name) => {
      const holder = join(realDataFolder, name)
      return realFolder !== holder && isInsideRoot(holder, realFolder)
    })
    if (!isWorkFolder) return `"${resolved}" is in the data folder of Solus, which cannot be a session folder.`
  }
  return null
}

export async function isInTemporaryPlace(folder: string, places: readonly string[]): Promise<boolean> {
  return isInPlace(places, await realPathOf(folder))
}

export async function automaticAttachTarget(folder: string, temporaryPlaces: readonly string[]): Promise<AttachTarget> {
  if (await isInTemporaryPlace(folder, temporaryPlaces)) {
    return { refused: `"${folder}" is in a temporary directory of the system. Solus attaches such a folder only when a person or the agent asks for it.` }
  }
  const isReadable = await access(folder, constants.R_OK).then(() => true, () => false)
  if (!isReadable) return { refused: `"${folder}" cannot be read.` }
  if (await folderStateOf(folder) === 'git') return { folder }
  const project = await listedProjectHolding(folder)
  if (project) return attachTargetOf(project)
  return { refused: `"${folder}" is not a Git repository and is not in a project of this host. Solus attaches such a folder only when a person or the agent asks for it.` }
}

export async function attachTargetOf(path: string): Promise<AttachTarget> {
  const named = resolveHomePath(path.trim())
  if (!isAbsolute(named)) return { refused: `"${path}" is not an absolute path. Give an absolute path, or a path under ~.` }
  const resolved = resolve(named)
  const entry = await stat(resolved).catch(() => null)
  if (!entry) return { refused: `"${resolved}" does not exist on this host.` }
  const directory = entry.isDirectory() ? resolved : dirname(resolved)
  const folder = await repositoryRootHolding(directory) ?? directory

  const realFolder = await realPathOf(folder)
  if (parse(realFolder).root === realFolder) {
    return { refused: `"${resolved}" is in the root of the file system, which cannot be a session folder. Name a folder below it.` }
  }
  for (const home of new Set([resolveHomePath('~'), homedir()])) {
    if (await realPathOf(home) === realFolder) {
      return { refused: `"${resolved}" is in the home directory, which cannot be a session folder. Name a folder below it.` }
    }
  }
  const refusal = await refusalForSolusData(resolved, realFolder)
  return refusal ? { refused: refusal } : { folder }
}

async function repositoryRootHolding(directory: string): Promise<string | null> {
  if (!await hasGitEntryAbove(directory)) return null
  const repositoryRoot = await resolveRepoRoot(directory)
  if (!repositoryRoot) return null
  const [realRoot, realDirectory] = await Promise.all([realPathOf(repositoryRoot), realPathOf(directory)])
  if (!isInsideRoot(realRoot, realDirectory)) return null
  const below = relative(realRoot, realDirectory)
  let named = directory
  for (let depth = below === '' ? 0 : below.split(sep).length; depth > 0; depth--) named = dirname(named)
  return await realPathOf(named) === realRoot ? named : resolve(repositoryRoot)
}

async function hasGitEntryAbove(directory: string): Promise<boolean> {
  for (let folder = directory; ; folder = dirname(folder)) {
    if (await stat(join(folder, '.git')).catch(() => null)) return true
    if (dirname(folder) === folder) return false
  }
}
