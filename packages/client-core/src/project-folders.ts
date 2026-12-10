import type { Project, ProjectRoot } from '@solus/contracts/projects'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { projectHereState, type ProjectHereState, type ProjectRepository } from '@solus/contracts/shared-projects'
import { isSameRoot } from './projects'
import { groupByProject } from './project-identity'

export interface ProjectFolder {
  key: string
  name: string
  repositoryKey: string | null
  repository: ProjectRepository | null
  roots: ProjectRoot[]
}

export interface ProjectFolderSource {
  roots: readonly ProjectRoot[]
  repositories?: readonly ProjectRepository[] | undefined
}

export function withRepositoryKeys(roots: readonly ProjectRoot[], listedKeyOf: (root: ProjectRoot) => string | null | undefined): ProjectRoot[] {
  return roots.map((root) => {
    if (root.repositoryKey) return root
    const repositoryKey = listedKeyOf(root)
    return repositoryKey ? { ...root, repositoryKey } : root
  })
}

export function projectFolders({ roots, repositories = [] }: ProjectFolderSource): ProjectFolder[] {
  const held = [
    ...repositories.map((repository) => ({ repository, root: null })),
    ...roots.map((root) => ({ repository: null, root })),
  ]
  const groups = groupByProject(held, ({ repository, root }) => ({
    serverId: root?.hostId ?? '',
    path: root?.path ?? '',
    repositoryKey: (repository ?? root)?.repositoryKey?.toLowerCase(),
  }))
  return groups.map(({ key, checkouts }) => {
    const repository = checkouts.find((checkout) => checkout.repository)?.repository ?? null
    const folderRoots = checkouts.flatMap(({ root }) => root ?? [])
    const [first] = folderRoots
    return {
      key,
      name: repository?.name || first?.name || hostPathBaseName(first?.path ?? key),
      repositoryKey: repository?.repositoryKey ?? first?.repositoryKey ?? null,
      repository,
      roots: folderRoots,
    }
  })
}

export function projectFoldersHere(folders: readonly ProjectFolder[], hostId: string | null): ProjectHereState | null {
  const keys: string[] = []
  const keysHere: string[] = []
  for (const { repository, roots } of folders) {
    if (!repository) continue
    keys.push(repository.repositoryKey)
    if (roots.some((root) => root.hostId === hostId)) keysHere.push(repository.repositoryKey)
  }
  return keys.length > 0 ? projectHereState(keys, keysHere) : null
}

export function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

export function withRepository(repositories: readonly ProjectRepository[], repository: ProjectRepository): ProjectRepository[] {
  return repositories.some((held) => sameRepository(held.repositoryKey, repository.repositoryKey)) ? [...repositories] : [...repositories, repository]
}

export function withoutRepository(repositories: readonly ProjectRepository[], repositoryKey: string): ProjectRepository[] {
  return repositories.filter((held) => !sameRepository(held.repositoryKey, repositoryKey))
}

export function withRootRepositories(repositories: readonly ProjectRepository[], roots: readonly ProjectRoot[]): ProjectRepository[] {
  return roots.reduce<ProjectRepository[]>(
    (held, { repositoryKey, name, path }) => (repositoryKey ? withRepository(held, { repositoryKey, name: name || hostPathBaseName(path), defaultBranch: null }) : held),
    [...repositories],
  )
}

export function withNamedRepositories(project: Project): Project {
  const held = project.details?.repositories ?? []
  const repositories = withRootRepositories(held, project.roots)
  return repositories.length === held.length ? project : { ...project, details: { ...project.details, repositories } }
}

export function withoutFolder(project: Project, folder: Pick<ProjectFolder, 'repositoryKey' | 'roots'>): Project {
  const { repositoryKey } = folder
  const isOfFolder = (root: ProjectRoot): boolean =>
    folder.roots.some((held) => isSameRoot(held, root))
    || (!!repositoryKey && !!root.repositoryKey && sameRepository(root.repositoryKey, repositoryKey))
  const next: Project = { ...project, roots: project.roots.filter((root) => !isOfFolder(root)) }
  if (repositoryKey && project.details?.repositories) {
    next.details = { ...project.details, repositories: withoutRepository(project.details.repositories, repositoryKey) }
  }
  return next
}
