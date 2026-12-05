import type { Codebase, CodebaseRoot } from '@solus/contracts/codebases'
import type { CodebaseBadge } from '@solus/contracts/codebase-badge'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import {
  EMPTY_PROJECT_SETUP,
  projectHereState,
  type ProjectHereState,
  type ProjectRepository,
  type ProjectSetup,
  type ProjectTeam,
  type ProjectVisibility,
  type SharedProject,
} from '@solus/contracts/shared-projects'
import { matchesSearch } from '../../lib/search-match'
import type { LogicalProject } from '../projects/project-catalog'

export type ProjectScope = 'yours' | 'team' | 'all'

export interface ProjectItem {
  id: string
  isShared: boolean
  sharedProject: SharedProject | null
  codebase: Codebase | null
  folder: LogicalProject | null
  roots: CodebaseRoot[]
  name: string
  badge: CodebaseBadge | undefined
  description: string
  repositories: ProjectRepository[]
  setup: ProjectSetup
  visibility: ProjectVisibility | null
  teamId: string | null
  folderNames: string[]
  canEdit: boolean
}

function hostFolderRoots(codebase: Codebase | null, repositories: readonly ProjectRepository[]): CodebaseRoot[] {
  if (!codebase) return []
  const keys = new Set(repositories.map((repository) => repository.repositoryKey.toLowerCase()))
  return codebase.roots.filter((root) => !root.repositoryKey || !keys.has(root.repositoryKey.toLowerCase()))
}

function folderNamesOf(repositories: readonly ProjectRepository[], codebase: Codebase | null): string[] {
  const names = [...repositories.map((repository) => repository.name), ...hostFolderRoots(codebase, repositories).map((root) => root.name)]
  return [...new Set(names.filter(Boolean))]
}

export function folderItems(
  folders: readonly LogicalProject[],
  installationIdOf: (serverId: string) => string | null,
): ProjectItem[] {
  return folders.flatMap((folder): ProjectItem[] => {
    const roots = folder.checkouts.flatMap((checkout): CodebaseRoot[] => {
      const installationId = installationIdOf(checkout.serverId)
      if (!installationId) return []
      const root: CodebaseRoot = { installationId, path: checkout.projectRoot, name: checkout.label }
      if (checkout.repositoryKey) root.repositoryKey = checkout.repositoryKey
      return [root]
    })
    if (roots.length === 0) return []
    return [{
      id: `folder:${folder.key}`,
      isShared: false,
      sharedProject: null,
      codebase: null,
      folder,
      roots,
      name: folder.label,
      badge: undefined,
      description: '',
      repositories: [],
      setup: EMPTY_PROJECT_SETUP,
      visibility: 'private',
      teamId: null,
      folderNames: [folder.label],
      canEdit: true,
    }]
  })
}

export function projectItems(codebases: readonly Codebase[], sharedProjects: readonly SharedProject[], folders: readonly ProjectItem[] = []): ProjectItem[] {
  const linked = new Map<string, Codebase>()
  for (const codebase of codebases) {
    const projectId = codebase.project?.projectId
    if (projectId && !linked.has(projectId)) linked.set(projectId, codebase)
  }
  const shared = sharedProjects.map((project): ProjectItem => {
    const codebase = linked.get(project.id) ?? null
    return {
      id: project.id,
      isShared: true,
      sharedProject: project,
      codebase,
      folder: null,
      roots: codebase?.roots ?? [],
      name: project.name,
      badge: project.badge,
      description: project.description,
      repositories: project.repositories,
      setup: project.setup,
      visibility: project.visibility,
      teamId: project.teamId,
      folderNames: folderNamesOf(project.repositories, codebase),
      canEdit: project.canEdit,
    }
  })
  const sharedIds = new Set(sharedProjects.map((project) => project.id))
  const local = codebases
    .filter((codebase) => !codebase.project?.projectId || !sharedIds.has(codebase.project.projectId))
    .map((codebase): ProjectItem => {
      const projectId = codebase.project?.projectId
      const repositories = codebase.project?.repositories ?? []
      return {
        id: projectId ?? codebase.id,
        isShared: !!projectId,
        sharedProject: null,
        codebase,
        folder: null,
        roots: codebase.roots,
        name: codebase.name,
        badge: codebase.badge,
        description: codebase.project?.description ?? '',
        repositories,
        setup: codebase.project?.setup ?? EMPTY_PROJECT_SETUP,
        visibility: projectId ? null : 'private',
        teamId: null,
        folderNames: folderNamesOf(repositories, codebase),
        canEdit: !projectId,
      }
    })
  return [...shared, ...local, ...folders].sort(byName)
}

function byName(a: ProjectItem, b: ProjectItem): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

export function projectSearchText(item: ProjectItem): string {
  return [item.name, item.description, ...item.folderNames, ...item.repositories.map((repository) => repository.repositoryKey)].join(' ')
}

export function searchProjects(items: readonly ProjectItem[], query: string): ProjectItem[] {
  if (!query.trim()) return [...items]
  return items.filter((item) => matchesSearch(projectSearchText(item), query))
}

export function isOnYourHosts(item: Pick<ProjectItem, 'codebase' | 'folder'>): boolean {
  return !!item.codebase || !!item.folder
}

export function canDeleteProject(item: Pick<ProjectItem, 'canEdit' | 'sharedProject'>): boolean {
  return item.canEdit || !item.sharedProject
}

export function itemsInScope(items: readonly ProjectItem[], scope: ProjectScope, pinnedIds: readonly string[], teams: readonly ProjectTeam[]): ProjectItem[] {
  if (scope === 'yours') {
    const pinned = new Set(pinnedIds)
    return items.filter((item) => isOnYourHosts(item) || pinned.has(item.id))
  }
  if (scope === 'team') {
    const memberTeamIds = new Set(teams.filter((team) => team.isMember).map((team) => team.id))
    return items.filter((item) => item.visibility === 'team' && !!item.teamId && memberTeamIds.has(item.teamId))
  }
  return [...items]
}

export type FolderLine =
  | { kind: 'repository'; key: string; name: string; repositoryKey: string; branch: string | null; path: string }
  | { kind: 'clone'; key: string; name: string; repositoryKey: string; branch: string | null }
  | { kind: 'folder'; key: string; name: string; path: string; hostLabel: string | null }

export function folderLines(
  repositories: readonly ProjectRepository[],
  roots: readonly CodebaseRoot[],
  installationIdHere: string | null,
  hostLabelOf: (installationId: string) => string | null,
  repositoryKeyOfRoot: (root: CodebaseRoot) => string | null = (root) => root.repositoryKey ?? null,
): FolderLine[] {
  const lines: FolderLine[] = []
  const used = new Set<CodebaseRoot>()
  for (const repository of repositories) {
    const key = repository.repositoryKey.toLowerCase()
    const root = roots.find((candidate) => candidate.installationId === installationIdHere && repositoryKeyOfRoot(candidate)?.toLowerCase() === key)
    if (root) {
      used.add(root)
      lines.push({ kind: 'repository', key: `repository:${key}`, name: repository.name, repositoryKey: repository.repositoryKey, branch: repository.defaultBranch, path: root.path })
    } else {
      lines.push({ kind: 'clone', key: `repository:${key}`, name: repository.name, repositoryKey: repository.repositoryKey, branch: repository.defaultBranch })
    }
  }
  for (const root of roots) {
    if (used.has(root)) continue
    const repositoryKey = repositoryKeyOfRoot(root)
    const isHere = root.installationId === installationIdHere
    if (repositoryKey && isHere) {
      lines.push({ kind: 'repository', key: `root:${root.installationId}:${root.path}`, name: root.name, repositoryKey, branch: null, path: root.path })
      continue
    }
    lines.push({ kind: 'folder', key: `root:${root.installationId}:${root.path}`, name: root.name, path: root.path, hostLabel: isHere ? null : hostLabelOf(root.installationId) })
  }
  return lines
}

export function hereStateOf(repositories: readonly ProjectRepository[], roots: readonly CodebaseRoot[], installationIdHere: string | null): ProjectHereState | null {
  if (repositories.length === 0) return null
  const keysHere = roots.filter((root) => root.installationId === installationIdHere && root.repositoryKey).map((root) => root.repositoryKey ?? '')
  return projectHereState(repositories.map((repository) => repository.repositoryKey), keysHere)
}

export type BoardsQuestion = 'add' | 'remove' | null

export interface PinChange {
  pinnedProjectIds: string[]
  boardsQuestion: BoardsQuestion
}

export function pinChange(pinnedIds: readonly string[], projectId: string, isPinned: boolean, projectBoards: readonly IssueSource[], personalBoards: readonly IssueSource[]): PinChange {
  const without = pinnedIds.filter((id) => id !== projectId)
  const personalKeys = new Set(personalBoards.map(issueSourceKey))
  const boardKeys = projectBoards.map(issueSourceKey)
  if (isPinned) {
    return {
      pinnedProjectIds: pinnedIds.includes(projectId) ? [...pinnedIds] : [...without, projectId],
      boardsQuestion: boardKeys.some((key) => !personalKeys.has(key)) ? 'add' : null,
    }
  }
  return {
    pinnedProjectIds: without,
    boardsQuestion: pinnedIds.includes(projectId) && boardKeys.some((key) => personalKeys.has(key)) ? 'remove' : null,
  }
}

export function boardsWithout(personalBoards: readonly IssueSource[], projectBoards: readonly IssueSource[], keptBoards: readonly IssueSource[]): IssueSource[] {
  const kept = new Set(keptBoards.map(issueSourceKey))
  const removed = new Set(projectBoards.map(issueSourceKey).filter((key) => !kept.has(key)))
  return personalBoards.filter((board) => !removed.has(issueSourceKey(board)))
}

export function projectIdOfCodebase(codebase: Pick<Codebase, 'id' | 'project'>): string {
  return codebase.project?.projectId ?? codebase.id
}
