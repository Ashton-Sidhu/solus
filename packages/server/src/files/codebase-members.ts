import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { CONTAINER_REPOSITORIES_MIN, type Codebase, type CodebaseFolderScan, type CodebaseFolderSuggestion, type CodebaseMember, type CodebaseMemberState, type CodebaseMembersRead } from '@solus/contracts/codebases'
import { hostPathKey } from '@solus/contracts/host-path'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import { primaryRemoteUrlOf } from '../git/git-helpers'
import { hasAnyCommit } from '../git/git-init'
import { runBounded } from '../lib/concurrency'
import { isInsideRoot } from '../paths'
import { resolveHomePath } from '../platform/paths'
import { readIgnoredRepositories } from '../project-config/project-config'


const FOLDER_READS = 16
const GIT_READS = 4

type GitMark = 'directory' | 'file' | null

async function gitMarkOf(folder: string): Promise<GitMark> {
  const entry = await lstat(join(folder, '.git')).catch(() => null)
  if (!entry) return null
  return entry.isDirectory() ? 'directory' : 'file'
}

function relativeKey(path: string): string {
  return path.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '')
}

async function submodulePathsOf(repository: string): Promise<string[]> {
  const text = await readFile(join(repository, '.gitmodules'), 'utf-8').catch(() => '')
  return [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((match) => relativeKey(match[1]))
}

export async function isSubmodule(folder: string): Promise<boolean> {
  for (let parent = dirname(folder); ; parent = dirname(parent)) {
    if (await gitMarkOf(parent)) {
      return (await submodulePathsOf(parent)).includes(relativeKey(relative(parent, folder)))
    }
    if (parent === dirname(parent)) return false
  }
}

interface FoundRepository {
  path: string
  realPath: string
  throughLink: boolean
}

export async function repositoriesInside(root: string, options?: { includeWorktrees?: boolean }): Promise<string[]> {
  const realRoot = await realpath(root)
  const skipped = [...await submodulePathsOf(root), ...(await readIgnoredRepositories(root)).map(relativeKey)].filter(Boolean)
  const isSkipped = (path: string): boolean => {
    const key = relativeKey(relative(root, path))
    return skipped.some((each) => key === each || key.startsWith(`${each}/`))
  }
  const found: FoundRepository[] = []

  const readLevel = async (folder: string, realFolder: string, level: 1 | 2, throughLink: boolean): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    await runBounded(entries.map((entry) => async () => {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') return
      const path = join(folder, entry.name)
      if (isSkipped(path)) return
      const isLink = entry.isSymbolicLink()
      if (!isLink && !entry.isDirectory()) return
      const realPath = isLink ? await realpath(path).catch(() => null) : join(realFolder, entry.name)
      if (!realPath || !isInsideRoot(realRoot, realPath)) return
      if (isLink && !(await stat(realPath).catch(() => null))?.isDirectory()) return
      const mark = await gitMarkOf(path)
      if (mark === 'directory' || (mark === 'file' && options?.includeWorktrees)) {
        found.push({ path, realPath, throughLink: throughLink || isLink })
      } else if (mark === null && level === 1) {
        await readLevel(path, realPath, 2, throughLink || isLink)
      }
    }), FOLDER_READS)
  }
  await readLevel(root, realRoot, 1, false)

  const byRealPath = new Map<string, string>([[realRoot, root]])
  for (const repository of found.sort((a, b) => Number(a.throughLink) - Number(b.throughLink) || a.path.localeCompare(b.path))) {
    if (!byRealPath.has(repository.realPath)) byRealPath.set(repository.realPath, repository.path)
  }
  byRealPath.delete(realRoot)
  return [...byRealPath.values()].sort((a, b) => a.localeCompare(b))
}

interface FolderRead {
  state: CodebaseMemberState
  members: CodebaseMember[]
}

function memberOf(path: string, name: string, state: CodebaseMemberState, rootPath: string): CodebaseMember {
  return { path, name: name || basename(path), state, repositoryKey: null, rootPath, discovered: path !== rootPath, hasCommit: false, submodule: false }
}

export async function folderStateOf(path: string): Promise<CodebaseMemberState> {
  const isDirectory = isAbsolute(path) && (await stat(path).catch(() => null))?.isDirectory()
  if (!isDirectory) return 'missing'
  return await gitMarkOf(path) ? 'git' : 'plain'
}

async function readFolder(rootPath: string, name: string): Promise<FolderRead> {
  const state = await folderStateOf(rootPath)
  if (state === 'missing') return { state, members: [memberOf(rootPath, name, 'missing', rootPath)] }
  const inside = await repositoriesInside(rootPath)
  return {
    state,
    members: [memberOf(rootPath, name, state, rootPath), ...inside.map((path) => memberOf(path, '', 'git', rootPath))],
  }
}

async function readProject(rootPath: string, name: string): Promise<FolderRead> {
  const state = await folderStateOf(rootPath)
  return { state, members: [memberOf(rootPath, name, state, rootPath)] }
}

async function readGitFacts(members: CodebaseMember[]): Promise<void> {
  await runBounded(members.filter((member) => member.state === 'git').map((member) => async () => {
    const remote = await primaryRemoteUrlOf(member.path)
    member.repositoryKey = remote ? repositoryKeyFromRemoteUrl(remote) : null
    member.hasCommit = await hasAnyCommit(member.path)
    member.submodule = await isSubmodule(member.path)
  }), GIT_READS)
}

export async function isContainer(folder: string): Promise<boolean> {
  if (await folderStateOf(folder) !== 'plain') return false
  return (await repositoriesInside(folder).catch(() => [])).length >= CONTAINER_REPOSITORIES_MIN
}

export async function membersOf(
  codebase: Codebase,
  installationId: string,
  options?: { includeGitFacts?: boolean },
): Promise<CodebaseMember[]> {
  const roots = codebase.roots.filter((root) => root.installationId === installationId)
  const reads = await runBounded(roots.map((root) => () => root.container ? readFolder(root.path, root.name) : readProject(root.path, root.name)), GIT_READS)
  const rootKeys = new Set(roots.map((root) => hostPathKey(root.path)))
  const seen = new Set<string>()
  const members = reads.flatMap((read) => read.members).filter((member) => {
    const key = hostPathKey(member.path)
    if (seen.has(key) || (member.discovered && rootKeys.has(key))) return false
    seen.add(key)
    return true
  })
  if (options?.includeGitFacts !== false) await readGitFacts(members)
  return members
}

const codeWorkspaceSchema = z.object({
  folders: z.array(z.object({ path: z.string().optional(), name: z.string().optional() })),
})

type CodeWorkspace = z.infer<typeof codeWorkspaceSchema>

function parseCodeWorkspace(text: string): CodeWorkspace | null {
  const STRING = '"(?:\\\\.|[^"\\\\])*"'
  const withoutComments = text.replace(new RegExp(`(${STRING})|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, 'g'), (_match, string: string | undefined) => string ?? '')
  const withoutTrailingCommas = withoutComments.replace(new RegExp(`(${STRING})|,(\\s*[}\\]])`, 'g'), (_match, string: string | undefined, close: string | undefined) => string ?? close ?? '')
  try {
    return codeWorkspaceSchema.parse(JSON.parse(withoutTrailingCommas))
  } catch {
    return null
  }
}

async function workspaceSuggestions(folder: string): Promise<CodebaseFolderSuggestion[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  const suggestions = new Map<string, CodebaseFolderSuggestion>()
  for (const entry of entries.filter((each) => each.isFile() && each.name.endsWith('.code-workspace')).sort((a, b) => a.name.localeCompare(b.name))) {
    const text = await readFile(join(folder, entry.name), 'utf-8').catch(() => '')
    const workspace = parseCodeWorkspace(text)
    if (!workspace) continue
    for (const listed of workspace.folders) {
      if (!listed.path) continue
      const path = resolve(folder, listed.path.split(/[\\/]/).join(sep))
      if (isInsideRoot(folder, path) || suggestions.has(path)) continue
      if (!(await stat(path).catch(() => null))?.isDirectory()) continue
      suggestions.set(path, { path, name: listed.name?.trim() || basename(path) })
    }
  }
  return [...suggestions.values()].sort((a, b) => a.path.localeCompare(b.path))
}

export async function scanFolder(path: string): Promise<CodebaseFolderScan> {
  const resolved = resolve(resolveHomePath(path))
  const { state, members } = await readFolder(resolved, '')
  await readGitFacts(members)
  return {
    path: resolved,
    state,
    members,
    suggestions: state === 'missing' ? [] : await workspaceSuggestions(resolved),
  }
}

export async function membersReadOf(codebase: Codebase, installationId: string): Promise<CodebaseMembersRead> {
  const members = await membersOf(codebase, installationId)
  const roots = members.filter((member) => !member.discovered && member.state !== 'missing')
  const suggestions = await runBounded(roots.map((root) => async () => {
    return (await workspaceSuggestions(root.path)).map((suggestion) => ({ ...suggestion, rootPath: root.path }))
  }), FOLDER_READS)
  return { members, suggestions: suggestions.flat() }
}
