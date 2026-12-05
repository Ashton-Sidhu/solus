import { CODEBASE_ROOTS_MAX, CODEBASE_WORKTREE_DEFAULT_MAX, hasEnoughFolders, isContainerScan, type Codebase, type CodebaseFolderScan, type CodebaseFolderSuggestion, type CodebaseMember, type CodebaseRoot, type CodebaseRootSuggestion } from '@solus/contracts/codebases'
import { hostPathBaseName, hostPathKey, isInsideHostPath } from '@solus/contracts/host-path'
import { hostKey } from './host-key'

export interface MergedCodebases {
  codebases: Codebase[]
  stale: Map<string, Codebase[]>
}

export function mergeCodebases(copiesByHost: Map<string, Codebase[]>): MergedCodebases {
  const newest = new Map<string, Codebase>()
  for (const copies of copiesByHost.values()) {
    for (const copy of copies) {
      const current = newest.get(copy.id)
      if (!current || copy.updatedAt > current.updatedAt) newest.set(copy.id, copy)
    }
  }
  const codebases = [...newest.values()].sort((a, b) => a.id.localeCompare(b.id))
  const stale = new Map<string, Codebase[]>()
  for (const [hostId, copies] of copiesByHost) {
    const updatedAtById = new Map(copies.map((copy) => [copy.id, copy.updatedAt]))
    const missing = codebases.filter((codebase) => (updatedAtById.get(codebase.id) ?? -1) < codebase.updatedAt)
    if (missing.length) stale.set(hostId, missing)
  }
  return { codebases, stale }
}


export type CodebaseRootRefusal = 'duplicate' | 'nested' | 'limit' | 'missing' | 'too-few'

const ROOT_REFUSAL_TEXT = {
  duplicate: 'This folder is already in the codebase.',
  nested: 'This folder is inside a folder of the codebase, or a folder of the codebase is inside it.',
  limit: `A codebase has at most ${CODEBASE_ROOTS_MAX} folders. Remove a folder before you add a new one.`,
  missing: 'This folder does not exist on the host.',
  'too-few': 'A project has at least one folder. To remove this folder, delete the project.',
} satisfies Record<CodebaseRootRefusal, string>

export const NEW_CODEBASE_NEEDS_FOLDERS = 'Choose at least one folder.'

export function rootRefusalText(refusal: CodebaseRootRefusal): string {
  return ROOT_REFUSAL_TEXT[refusal]
}

export class CodebaseRootRefused extends Error {
  constructor(readonly refusal: CodebaseRootRefusal) {
    super(ROOT_REFUSAL_TEXT[refusal])
    this.name = 'CodebaseRootRefused'
  }
}

export type RootPlace = Pick<CodebaseRoot, 'installationId' | 'path'>

export function codebaseRootKey(root: RootPlace): string {
  return hostKey(root.installationId, hostPathKey(root.path))
}

export function isSameRoot(a: RootPlace, b: RootPlace): boolean {
  return codebaseRootKey(a) === codebaseRootKey(b)
}

export function rootsOverlap(a: RootPlace, b: RootPlace): boolean {
  return a.installationId === b.installationId && (isInsideHostPath(a.path, b.path) || isInsideHostPath(b.path, a.path))
}

export function rootRefusal(roots: readonly CodebaseRoot[], root: RootPlace): CodebaseRootRefusal | null {
  if (roots.some((existing) => isSameRoot(existing, root))) return 'duplicate'
  if (roots.some((existing) => rootsOverlap(existing, root))) return 'nested'
  if (roots.length >= CODEBASE_ROOTS_MAX) return 'limit'
  return null
}

export function rootHeldElsewhere(codebases: Iterable<Codebase>, codebaseId: string | null, root: RootPlace): Codebase | null {
  for (const codebase of codebases) {
    if (codebase.id !== codebaseId && isLiveCodebase(codebase) && codebase.roots.some((held) => rootsOverlap(held, root))) return codebase
  }
  return null
}

export function heldElsewhereText(root: Pick<RootPlace, 'path'>, holder: Pick<Codebase, 'name'>): string {
  return `"${root.path}" is in the project ${holder.name}. Remove it there first.`
}

export function newRootHeldElsewhere(codebases: Iterable<Codebase>, next: Pick<Codebase, 'id' | 'roots'>, stored: Pick<Codebase, 'roots'> | null | undefined): string | null {
  const all = [...codebases]
  for (const root of next.roots) {
    if (stored?.roots.some((existing) => isSameRoot(existing, root))) continue
    const holder = rootHeldElsewhere(all, next.id, root)
    if (holder) return heldElsewhereText(root, holder)
  }
  return null
}

export function rootRemovalRefusal(codebase: Pick<Codebase, 'roots' | 'project'>, root: RootPlace): CodebaseRootRefusal | null {
  return hasEnoughFolders({ ...codebase, roots: codebase.roots.filter((existing) => !isSameRoot(existing, root)) }) ? null : 'too-few'
}

export function isLiveCodebase(codebase: Codebase): boolean {
  return codebase.deletedAt === null && hasEnoughFolders(codebase)
}

export function rootFor(installationId: string, scan: Pick<CodebaseFolderScan, 'path' | 'state' | 'members'>): CodebaseRoot {
  const root: CodebaseRoot = { installationId, path: scan.path, name: hostPathBaseName(scan.path) || scan.path }
  return isContainerScan(scan) ? { ...root, container: true } : root
}

export function isContainerRoot(codebases: readonly Codebase[], folder: RootPlace): boolean {
  const key = hostPathKey(folder.path)
  return codebases.some((codebase) =>
    isLiveCodebase(codebase)
    && codebase.roots.some((root) => root.container === true && root.installationId === folder.installationId && hostPathKey(root.path) === key))
}

export function nextUpdatedAt(current: Codebase | undefined, now: number): number {
  return current ? Math.max(now, current.updatedAt + 1) : now
}

export function liveCodebases(copies: Iterable<Codebase>): Codebase[] {
  return [...copies]
    .filter(isLiveCodebase)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export function rootInstallationIds(codebase: Codebase): string[] {
  return [...new Set(codebase.roots.map((root) => root.installationId))]
}

export function hostRootsKey(codebase: Codebase, installationId: string): string {
  return codebase.roots
    .filter((root) => root.installationId === installationId)
    .map((root) => `${root.container ? 'container ' : ''}${hostPathKey(root.path)}`)
    .join('\n')
}

export function codebasesHolding(codebases: readonly Codebase[], folder: RootPlace): Codebase[] {
  return codebases.filter((codebase) =>
    isLiveCodebase(codebase)
    && codebase.roots.some((root) => root.installationId === folder.installationId && isInsideHostPath(root.path, folder.path)))
}

export function fitsWorktreeDefault(otherRepositories: number, workingIsRepository: boolean): boolean {
  return otherRepositories + (workingIsRepository ? 1 : 0) <= CODEBASE_WORKTREE_DEFAULT_MAX
}

export function repositoriesFoundIn(scan: Pick<CodebaseFolderScan, 'members'>): CodebaseMember[] {
  return scan.members.filter((member) => member.discovered && member.state === 'git')
}

export const codebaseScopeKey = (codebaseId: string): string => `codebase::${codebaseId}`

export function codebaseIdFromScope(key: string | null | undefined): string | null {
  return key?.startsWith('codebase::') ? key.slice('codebase::'.length) : null
}

interface CodebaseRepositoryHost {
  roots: readonly { member: CodebaseMember | null; found: readonly CodebaseMember[] }[]
}

export function codebaseRepositoryCheckouts<Host extends CodebaseRepositoryHost>(hosts: readonly Host[]) {
  const seen = new Set<string>()
  return hosts.flatMap((host) => host.roots.flatMap(({ member, found }) =>
    (member ? [member, ...found] : found).flatMap((checkout) => {
      const repositoryKey = checkout.repositoryKey?.toLowerCase()
      if (checkout.state !== 'git' || !repositoryKey || seen.has(repositoryKey)) return []
      seen.add(repositoryKey)
      return [{ host, path: checkout.path, name: checkout.name, repositoryKey }]
    }),
  ))
}

export function suggestionsByRoot(suggestions: readonly CodebaseRootSuggestion[]): Map<string, CodebaseFolderSuggestion[]> {
  const byRoot = new Map<string, CodebaseFolderSuggestion[]>()
  for (const { rootPath, ...suggestion } of suggestions) {
    const key = hostPathKey(rootPath)
    byRoot.set(key, [...byRoot.get(key) ?? [], suggestion])
  }
  return byRoot
}
