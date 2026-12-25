import type { Project, ProjectRoot } from '@solus/contracts/projects'
import type { ProjectBadge } from '@solus/contracts/project-badge'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import {
  EMPTY_PROJECT_SETUP,
  type ProjectRepository,
  type ProjectSetUpResult,
  type ProjectSetup,
  type ProjectTeam,
  type ProjectVisibility,
  type SharedProject,
} from '@solus/contracts/shared-projects'
import { projectFolders, type ProjectFolder } from '@solus/client-core/project-folders'
import { matchesSearch } from '../../lib/search-match'
import type { LogicalProject } from '../projects/project-catalog'

export type ProjectScope = 'yours' | 'team' | 'all'

export interface ProjectItem {
  id: string
  isShared: boolean
  sharedProject: SharedProject | null
  saved: Project | null
  folder: LogicalProject | null
  roots: ProjectRoot[]
  name: string
  badge: ProjectBadge | undefined
  description: string
  repositories: ProjectRepository[]
  setup: ProjectSetup
  visibility: ProjectVisibility | null
  teamId: string | null
  folders: ProjectFolder[]
  canEdit: boolean
}

export function folderItems(
  folders: readonly LogicalProject[],
  hostIdOf: (serverId: string) => string | null,
): ProjectItem[] {
  return folders.flatMap((folder): ProjectItem[] => {
    const roots = folder.checkouts.flatMap((checkout): ProjectRoot[] => {
      const hostId = hostIdOf(checkout.serverId)
      if (!hostId) return []
      const root: ProjectRoot = { hostId, path: checkout.projectRoot, name: checkout.label }
      if (checkout.repositoryKey) root.repositoryKey = checkout.repositoryKey
      return [root]
    })
    if (roots.length === 0) return []
    return [{
      id: `folder:${folder.key}`,
      isShared: false,
      sharedProject: null,
      saved: null,
      folder,
      roots,
      name: folder.label,
      badge: undefined,
      description: '',
      repositories: [],
      setup: EMPTY_PROJECT_SETUP,
      visibility: 'private',
      teamId: null,
      folders: projectFolders({ roots }),
      canEdit: true,
    }]
  })
}

export function projectItems(
  savedProjects: readonly Project[],
  sharedProjects: readonly SharedProject[],
  folders: readonly ProjectItem[],
  keyedRoots: (roots: readonly ProjectRoot[]) => ProjectRoot[],
): ProjectItem[] {
  const linked = new Map<string, Project>()
  for (const saved of savedProjects) {
    const projectId = saved.details?.sharedProjectId
    if (projectId && !linked.has(projectId)) linked.set(projectId, saved)
  }
  const shared = sharedProjects.map((project): ProjectItem => {
    const saved = linked.get(project.id) ?? null
    const roots = keyedRoots(saved?.roots ?? [])
    return {
      id: project.id,
      isShared: true,
      sharedProject: project,
      saved,
      folder: null,
      roots,
      name: project.name,
      badge: project.badge,
      description: project.description,
      repositories: project.repositories,
      setup: project.setup,
      visibility: project.visibility,
      teamId: project.teamId,
      folders: projectFolders({ roots, repositories: project.repositories }),
      canEdit: project.canEdit,
    }
  })
  const sharedIds = new Set(sharedProjects.map((project) => project.id))
  const local = savedProjects
    .filter((saved) => !saved.details?.sharedProjectId || !sharedIds.has(saved.details.sharedProjectId))
    .map((saved): ProjectItem => {
      const projectId = saved.details?.sharedProjectId
      const repositories = saved.details?.repositories ?? []
      const roots = keyedRoots(saved.roots)
      return {
        id: projectId ?? saved.id,
        isShared: !!projectId,
        sharedProject: null,
        saved,
        folder: null,
        roots,
        name: saved.name,
        badge: saved.badge,
        description: saved.details?.description ?? '',
        repositories,
        setup: saved.details?.setup ?? EMPTY_PROJECT_SETUP,
        visibility: projectId ? null : 'private',
        teamId: null,
        folders: projectFolders({ roots, repositories }),
        canEdit: !projectId,
      }
    })
  return [...shared, ...local, ...folders].sort(byName)
}

function byName(a: ProjectItem, b: ProjectItem): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

export function projectSearchText(item: ProjectItem): string {
  return [item.name, item.description, ...item.folders.flatMap((folder) => [folder.name, folder.repositoryKey ?? ''])].join(' ')
}

export function searchProjects(items: readonly ProjectItem[], query: string): ProjectItem[] {
  if (!query.trim()) return [...items]
  return items.filter((item) => matchesSearch(projectSearchText(item), query))
}

export function isOnYourHosts(item: Pick<ProjectItem, 'saved' | 'folder'>): boolean {
  return !!item.saved || !!item.folder
}

export function isFolderMissing(item: Pick<ProjectItem, 'folder'>): boolean {
  return item.folder?.checkouts.every((checkout) => checkout.isMissing) ?? false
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

export function projectItemIdOf(saved: Pick<Project, 'id' | 'details'>): string {
  return saved.details?.sharedProjectId ?? saved.id
}

export function setUpProblems(result: ProjectSetUpResult): string[] {
  const rows = result.rows
    .filter((row) => row.state === 'error' || row.state === 'warning')
    .map((row) => `${row.name}: ${row.message ?? 'Solus could not set up this folder.'}`)
  if (result.script?.state === 'warning') rows.push(`The setup script did not complete. ${result.script.output.trim().split('\n').at(-1) ?? ''}`.trim())
  return rows
}
