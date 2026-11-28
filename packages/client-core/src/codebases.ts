import { CODEBASE_ROOTS_MAX, CODEBASE_ROOTS_MIN, CODEBASE_WORKTREE_DEFAULT_MAX, hasEnoughRoots, isContainerScan, type Codebase, type CodebaseFolderScan, type CodebaseMember, type CodebaseRoot } from '@solus/contracts/codebases'
import { hostPathBaseName, hostPathKey, isInsideHostPath } from '@solus/contracts/host-path'
import { hostKey } from './host-key'

/**
 * The merge rule of codebases across hosts (docs/plans/codebases.md decision 6).
 * Each host keeps the full record of each codebase. A client reads the copies
 * of each connected host (deleted ones included), and this function answers
 * which copy of each codebase is the current one and what each host must be
 * sent. Pure: desktop, web, and mobile share it, and the store that calls it
 * owns the reads and the sends.
 */
export interface MergedCodebases {
  /** The newest copy of each codebase, by id. A deleted codebase is here as its tombstone. */
  codebases: Codebase[]
  /** For each host, the copies it must be sent: it has none, or it has an older one. A host with nothing to get is not a key. */
  stale: Map<string, Codebase[]>
}

/**
 * `copiesByHost`: for each host, the copies it answered, deleted ones
 * included. The newest `updatedAt` wins, so a tombstone wins over an older
 * live copy and a newer live copy wins over a tombstone. Two copies with the
 * same `updatedAt` are the same record (a host never changes a copy it
 * stores), so neither host is sent anything.
 */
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

/**
 * The rules of a codebase record on a client (docs/plans/codebases.md §3 and
 * §9). Pure: the store of each client owns the reads and the sends, and
 * desktop, web, and mobile use this one copy.
 */

/**
 * Why a folder cannot become a root of a codebase, or cannot stop to be one.
 * `nested`: a folder that is inside a root, or that holds one, on the same
 * host is refused. `too-few`: a codebase has two or more folders, or one
 * container, so a removal that leaves less is refused.
 */
export type CodebaseRootRefusal = 'duplicate' | 'nested' | 'limit' | 'missing' | 'too-few'

const ROOT_REFUSAL_TEXT = {
  duplicate: 'This folder is already in the codebase.',
  nested: 'This folder is inside a folder of the codebase, or a folder of the codebase is inside it.',
  limit: `A codebase has at most ${CODEBASE_ROOTS_MAX} folders. Remove a folder before you add a new one.`,
  missing: 'This folder does not exist on the host.',
  'too-few': `A codebase has at least ${CODEBASE_ROOTS_MIN} folders, or one folder that holds repositories. To remove this folder, delete the codebase.`,
} satisfies Record<CodebaseRootRefusal, string>

/** What a person reads when they make a codebase with fewer folders than a codebase has. */
export const NEW_CODEBASE_NEEDS_FOLDERS = `Choose one folder that holds two or more repositories, or ${CODEBASE_ROOTS_MIN} folders. One folder is a project.`

export function rootRefusalText(refusal: CodebaseRootRefusal): string {
  return ROOT_REFUSAL_TEXT[refusal]
}

/** A command refused a root. `message` is text for the person. */
export class CodebaseRootRefused extends Error {
  constructor(readonly refusal: CodebaseRootRefusal) {
    super(ROOT_REFUSAL_TEXT[refusal])
    this.name = 'CodebaseRootRefused'
  }
}

/** A folder on one host, as a root names it: the installation id of the host and the path. */
export type RootPlace = Pick<CodebaseRoot, 'installationId' | 'path'>

/** One key for every spelling of a root: its host and its path. */
export function codebaseRootKey(root: RootPlace): string {
  return hostKey(root.installationId, hostPathKey(root.path))
}

export function isSameRoot(a: RootPlace, b: RootPlace): boolean {
  return codebaseRootKey(a) === codebaseRootKey(b)
}

/** Why `root` cannot be added to these roots, or null when it can. */
export function rootRefusal(roots: readonly CodebaseRoot[], root: RootPlace): CodebaseRootRefusal | null {
  if (roots.some((existing) => isSameRoot(existing, root))) return 'duplicate'
  const onHost = roots.filter((existing) => existing.installationId === root.installationId)
  if (onHost.some((existing) => isInsideHostPath(existing.path, root.path) || isInsideHostPath(root.path, existing.path))) return 'nested'
  if (roots.length >= CODEBASE_ROOTS_MAX) return 'limit'
  return null
}

/** Why `root` cannot be removed from these roots, or null when it can: the roots that stay must still be a codebase. */
export function rootRemovalRefusal(roots: readonly CodebaseRoot[], root: RootPlace): CodebaseRootRefusal | null {
  return hasEnoughRoots(roots.filter((existing) => !isSameRoot(existing, root))) ? null : 'too-few'
}

/**
 * True for a record that is a codebase now: not deleted, with two or more
 * roots, or with a container root (docs/plans/codebases.md decision 14). One
 * project is never a codebase.
 */
export function isLiveCodebase(codebase: Codebase): boolean {
  return codebase.deletedAt === null && hasEnoughRoots(codebase.roots)
}

/**
 * The root for a folder that a host scanned, named by its last path name. A
 * folder that is a container at this time gets the mark: the host then reads
 * the repositories inside it as members.
 */
export function rootFor(installationId: string, scan: Pick<CodebaseFolderScan, 'path' | 'state' | 'members'>): CodebaseRoot {
  const root: CodebaseRoot = { installationId, path: scan.path, name: hostPathBaseName(scan.path) || scan.path }
  return isContainerScan(scan) ? { ...root, container: true } : root
}

/**
 * True when `folder` is the container root of a live codebase. Such a folder is a codebase, never a project: no project
 * list of a client shows it (decision 14). Desktop, web, and mobile ask this
 * one rule where they build a project list.
 */
export function isContainerRoot(codebases: readonly Codebase[], folder: RootPlace): boolean {
  const key = hostPathKey(folder.path)
  return codebases.some((codebase) =>
    isLiveCodebase(codebase)
    && codebase.roots.some((root) => root.container === true && root.installationId === folder.installationId && hostPathKey(root.path) === key))
}

/**
 * The `updatedAt` of a change made now. The newest copy wins on each host, so
 * a change is always newer than the copy it replaces, also when a host with a
 * faster clock wrote that copy.
 */
export function nextUpdatedAt(current: Codebase | undefined, now: number): number {
  return current ? Math.max(now, current.updatedAt + 1) : now
}

/** The codebases that are not deleted, by name. */
export function liveCodebases(copies: Iterable<Codebase>): Codebase[] {
  return [...copies]
    .filter(isLiveCodebase)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** The installation ids that the roots name, each one time, in the order of the roots. */
export function rootInstallationIds(codebase: Codebase): string[] {
  return [...new Set(codebase.roots.map((root) => root.installationId))]
}

/** The roots of a codebase on one host, as one comparable text: a change of it means the members must be read again. */
export function hostRootsKey(codebase: Codebase, installationId: string): string {
  return codebase.roots
    .filter((root) => root.installationId === installationId)
    .map((root) => `${root.container ? 'container ' : ''}${hostPathKey(root.path)}`)
    .join('\n')
}

/** The codebases that hold `folder`: it is a root, or it is inside a root. */
export function codebasesHolding(codebases: readonly Codebase[], folder: RootPlace): Codebase[] {
  return codebases.filter((codebase) =>
    isLiveCodebase(codebase)
    && codebase.roots.some((root) => root.installationId === folder.installationId && isInsideHostPath(root.path, folder.path)))
}

/**
 * Whether a new worktree session with no choice gives each repository a
 * worktree (docs/plans/codebases.md §7, "Which repositories"): the worktrees
 * to make are at most `CODEBASE_WORKTREE_DEFAULT_MAX`. `otherRepositories` is
 * the count of repositories that can get a worktree besides the working
 * member, which is counted when it is a repository. Above the limit, none
 * gets a worktree until the person chooses.
 */
export function fitsWorktreeDefault(otherRepositories: number, workingIsRepository: boolean): boolean {
  return otherRepositories + (workingIsRepository ? 1 : 0) <= CODEBASE_WORKTREE_DEFAULT_MAX
}

/** The repositories that a scan found inside its folder. The folder itself is not one of them. */
export function repositoriesFoundIn(scan: Pick<CodebaseFolderScan, 'members'>): CodebaseMember[] {
  return scan.members.filter((member) => member.discovered && member.state === 'git')
}

/** A list filter can carry a codebase without using its id as a checkout path. */
export const codebaseScopeKey = (codebaseId: string): string => `codebase::${codebaseId}`

export function codebaseIdFromScope(key: string | null | undefined): string | null {
  return key?.startsWith('codebase::') ? key.slice('codebase::'.length) : null
}

interface CodebaseRepositoryHost {
  roots: readonly { member: CodebaseMember | null; found: readonly CodebaseMember[] }[]
}

/** Choose one checkout per repository from the hosts reachable in this scope. */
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
