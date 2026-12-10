import { PROJECT_ROOTS_MAX, PROJECT_WORKTREE_DEFAULT_MAX, hasEnoughFolders, isContainerScan, type Project, type ProjectFolderScan, type ProjectFolderSuggestion, type ProjectMemberFolder, type ProjectRoot, type ProjectRootSuggestion } from '@solus/contracts/projects'
import { hostPathBaseName, hostPathKey, isInsideHostPath } from '@solus/contracts/host-path'
import { hostKey } from './host-key'

export interface MergedProjects {
  projects: Project[]
  stale: Map<string, Project[]>
}

interface HostCopy {
  hostId: string | null
  copy: Project
}

export function mergeProjects(copiesByHost: ReadonlyMap<string, readonly Project[]>, held: Iterable<Project>, hostIdOf: (key: string) => string | null): MergedProjects {
  const heldById = new Map([...held].map((project) => [project.id, project]))
  const newest = new Map(heldById)
  const hostCopies = new Map<string, HostCopy[]>()
  for (const [key, copies] of copiesByHost) {
    const hostId = hostIdOf(key)
    for (const copy of copies) {
      const current = newest.get(copy.id)
      if (!current || copy.updatedAt > current.updatedAt) newest.set(copy.id, copy)
      const known = hostCopies.get(copy.id)
      if (known) known.push({ hostId, copy })
      else hostCopies.set(copy.id, [{ hostId, copy }])
    }
  }
  const projects = [...newest.values()]
    .map((project) => withCheckouts(project, checkoutsByHost(heldById.get(project.id), hostCopies.get(project.id) ?? [])))
    .sort((a, b) => a.id.localeCompare(b.id))
  const stale = new Map<string, Project[]>()
  for (const [key, copies] of copiesByHost) {
    const updatedAtById = new Map(copies.map((copy) => [copy.id, copy.updatedAt]))
    const missing = projects.filter((project) => (updatedAtById.get(project.id) ?? -1) < project.updatedAt)
    if (missing.length) stale.set(key, missing)
  }
  return { projects, stale }
}

function checkoutsByHost(held: Project | undefined, copies: readonly HostCopy[]): ProjectRoot[] {
  const heldCheckouts = (held?.roots ?? []).filter(isCheckout)
  const unsentHostIds = new Set(heldCheckouts.map((root) => root.hostId))
  const answered = copies.map(({ hostId, copy }) => {
    const checkouts = copy.roots.filter((root) => isCheckout(root) && (!hostId || root.hostId === hostId))
    if (held && copy.updatedAt < held.updatedAt) return checkouts
    if (hostId) unsentHostIds.delete(hostId)
    for (const root of checkouts) unsentHostIds.delete(root.hostId)
    return checkouts
  })
  return [...heldCheckouts.filter((root) => unsentHostIds.has(root.hostId)), ...answered.flat().filter((root) => !unsentHostIds.has(root.hostId))]
}

export function isCheckout(root: ProjectRoot): boolean {
  return !!root.repositoryKey && !root.container
}

export function withCheckouts(project: Project, checkouts: readonly ProjectRoot[]): Project {
  const others = project.roots.filter((root) => !isCheckout(root))
  const otherKeys = new Set(others.map(projectRootKey))
  const positions = new Map((project.details?.repositories ?? []).map((repository, index) => [repository.repositoryKey.toLowerCase(), index]))
  const positionOf = (root: ProjectRoot): number => positions.get(root.repositoryKey?.toLowerCase() ?? '') ?? -1
  const named = [...new Map(checkouts.map((root) => [projectRootKey(root), root]))]
    .flatMap(([key, root]) => (positionOf(root) >= 0 && !otherKeys.has(key) ? [root] : []))
    .sort((a, b) => positionOf(a) - positionOf(b) || compareText(a.hostId, b.hostId) || compareText(a.path, b.path))
  return { ...project, roots: [...named, ...others] }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sameRoots(a: readonly ProjectRoot[], b: readonly ProjectRoot[]): boolean {
  return a.length === b.length && a.every((root, index) => {
    const other = b[index]!
    return root.hostId === other.hostId && root.path === other.path && root.name === other.name && root.container === other.container && root.repositoryKey === other.repositoryKey
  })
}

export type ProjectRootRefusal = 'duplicate' | 'nested' | 'limit' | 'missing' | 'too-few'

const ROOT_REFUSAL_TEXT = {
  duplicate: 'This folder is already in the project.',
  nested: 'This folder is inside a folder of the project, or a folder of the project is inside it.',
  limit: `A project has at most ${PROJECT_ROOTS_MAX} folders. Remove a folder before you add a new one.`,
  missing: 'This folder does not exist on the host.',
  'too-few': 'A project has at least one folder. To remove this folder, delete the project.',
} satisfies Record<ProjectRootRefusal, string>

export const NEW_PROJECT_NEEDS_FOLDERS = 'Choose at least one folder.'

export function rootRefusalText(refusal: ProjectRootRefusal): string {
  return ROOT_REFUSAL_TEXT[refusal]
}

export class ProjectRootRefused extends Error {
  constructor(readonly refusal: ProjectRootRefusal) {
    super(ROOT_REFUSAL_TEXT[refusal])
    this.name = 'ProjectRootRefused'
  }
}

export type RootPlace = Pick<ProjectRoot, 'hostId' | 'path'>

export function projectRootKey(root: RootPlace): string {
  return hostKey(root.hostId, hostPathKey(root.path))
}

export function isSameRoot(a: RootPlace, b: RootPlace): boolean {
  return projectRootKey(a) === projectRootKey(b)
}

export function rootsOverlap(a: RootPlace, b: RootPlace): boolean {
  return a.hostId === b.hostId && (isInsideHostPath(a.path, b.path) || isInsideHostPath(b.path, a.path))
}

export function rootRefusal(roots: readonly ProjectRoot[], root: RootPlace): ProjectRootRefusal | null {
  if (roots.some((existing) => isSameRoot(existing, root))) return 'duplicate'
  if (roots.some((existing) => rootsOverlap(existing, root))) return 'nested'
  if (roots.length >= PROJECT_ROOTS_MAX) return 'limit'
  return null
}

export function rootHeldElsewhere(projects: Iterable<Project>, projectId: string | null, root: RootPlace): Project | null {
  for (const project of projects) {
    if (project.id !== projectId && isLiveProject(project) && project.roots.some((held) => rootsOverlap(held, root))) return project
  }
  return null
}

export function heldElsewhereText(root: Pick<RootPlace, 'path'>, holder: Pick<Project, 'name'>): string {
  return `"${root.path}" is in the project ${holder.name}. Remove it there first.`
}

export function newRootHeldElsewhere(projects: Iterable<Project>, next: Pick<Project, 'id' | 'roots'>, stored: Pick<Project, 'roots'> | null | undefined): string | null {
  const all = [...projects]
  for (const root of next.roots) {
    if (stored?.roots.some((existing) => isSameRoot(existing, root))) continue
    const holder = rootHeldElsewhere(all, next.id, root)
    if (holder) return heldElsewhereText(root, holder)
  }
  return null
}

export function isLiveProject(project: Project): boolean {
  return project.deletedAt === null && hasEnoughFolders(project)
}

export function rootFor(hostId: string, scan: Pick<ProjectFolderScan, 'path' | 'state' | 'members'>): ProjectRoot {
  const root: ProjectRoot = { hostId, path: scan.path, name: hostPathBaseName(scan.path) || scan.path }
  const repositoryKey = scan.state === 'git' ? scan.members.find((member) => !member.discovered)?.repositoryKey : null
  if (repositoryKey) root.repositoryKey = repositoryKey
  return isContainerScan(scan) ? { ...root, container: true } : root
}

export function isContainerRoot(projects: readonly Project[], folder: RootPlace): boolean {
  const key = hostPathKey(folder.path)
  return projects.some((project) =>
    isLiveProject(project)
    && project.roots.some((root) => root.container === true && root.hostId === folder.hostId && hostPathKey(root.path) === key))
}

export function nextUpdatedAt(current: Project | undefined, now: number): number {
  return current ? Math.max(now, current.updatedAt + 1) : now
}

export function liveProjects(copies: Iterable<Project>): Project[] {
  return [...copies]
    .filter(isLiveProject)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export function withoutGoneHosts(project: Project, isGone: (hostId: string) => boolean): Project {
  const roots = project.roots.filter((root) => !isGone(root.hostId))
  return roots.length === project.roots.length ? project : { ...project, roots }
}

export function foldersOfGoneHosts(project: Project | undefined, isGone: (hostId: string) => boolean): ProjectRoot[] {
  return (project?.roots ?? []).filter((root) => !root.repositoryKey && isGone(root.hostId))
}

export function rootHostIds(project: Project): string[] {
  return [...new Set(project.roots.map((root) => root.hostId))]
}

export function hostRootsKey(project: Project, hostId: string): string {
  return project.roots
    .filter((root) => root.hostId === hostId)
    .map((root) => `${root.container ? 'container ' : ''}${hostPathKey(root.path)}`)
    .join('\n')
}

export function projectsHolding(projects: readonly Project[], folder: RootPlace): Project[] {
  return projects.filter((project) =>
    isLiveProject(project)
    && project.roots.some((root) => root.hostId === folder.hostId && isInsideHostPath(root.path, folder.path)))
}

export function fitsWorktreeDefault(otherRepositories: number, workingIsRepository: boolean): boolean {
  return otherRepositories + (workingIsRepository ? 1 : 0) <= PROJECT_WORKTREE_DEFAULT_MAX
}

export function repositoriesFoundIn(scan: Pick<ProjectFolderScan, 'members'>): ProjectMemberFolder[] {
  return scan.members.filter((member) => member.discovered && member.state === 'git')
}

export const projectScopeKey = (projectId: string): string => `project::${projectId}`

export function projectIdFromScope(key: string | null | undefined): string | null {
  return key?.startsWith('project::') ? key.slice('project::'.length) : null
}

interface ProjectRepositoryHost {
  roots: readonly { member: ProjectMemberFolder | null; found: readonly ProjectMemberFolder[] }[]
}

export function projectRepositoryCheckouts<Host extends ProjectRepositoryHost>(hosts: readonly Host[]) {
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

export function suggestionsByRoot(suggestions: readonly ProjectRootSuggestion[]): Map<string, ProjectFolderSuggestion[]> {
  const byRoot = new Map<string, ProjectFolderSuggestion[]>()
  for (const { rootPath, ...suggestion } of suggestions) {
    const key = hostPathKey(rootPath)
    byRoot.set(key, [...byRoot.get(key) ?? [], suggestion])
  }
  return byRoot
}
