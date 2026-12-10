import type { Project, ProjectRoot } from '@solus/contracts/projects'
import { hostPathKey, isInsideHostPath } from '@solus/contracts/host-path'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import {
  EMPTY_PROJECT_SETUP,
  type ProjectRepository,
  type ProjectSetup,
  type ProjectTeam,
  type SharedProject,
  type SharedProjectDirectory,
} from '@solus/contracts/shared-projects'
import type { FolderEntry } from '@solus/contracts/types'
import { projectsHolding, isContainerRoot } from '@solus/client-core/projects'
import { projectFolders, projectFoldersHere, withRepositoryKeys, type ProjectFolder } from '@solus/client-core/project-folders'
import { getHostId } from '../../../admission/auth'
import { recordScopeOf } from '../../../admission/principal'
import { workspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import { getSessionRecord, organizationOfSession } from '../../../data/sessions/session-records'
import { LOCAL_ORGANIZATION_ID } from '../../../host/machine-kind'
import { resolveHomePath } from '../../../platform/paths'
import type { AgentToolContext } from './agent-tool'
import { asPerson, type PersonCall } from './person-rpc'
import { findSession } from './session-tools'

export interface CatalogProject {
  id: string
  name: string
  description: string
  saved: Project | null
  shared: SharedProject | null
  folder: FolderEntry | null
  isShared: boolean
  repositories: ProjectRepository[]
  setup: ProjectSetup
}

export interface ProjectCatalog {
  organizationId: string | null
  hostId: string
  projects: CatalogProject[]
  savedProjects: Project[]
  teams: ProjectTeam[]
  pinnedIds: string[]
  sharedProblem: string | null
}

const FOLDER_ID_PREFIX = 'folder:'

async function visibleFolders(call: PersonCall, savedProjects: readonly Project[]): Promise<FolderEntry[]> {
  const hostId = getHostId()
  return (await call('listFolders')).filter((folder) => !isContainerRoot(savedProjects, { hostId, path: folder.path }))
}

function folderHolding(folders: readonly FolderEntry[], path: string): FolderEntry | null {
  return folders
    .filter((folder) => isInsideHostPath(folder.path, path))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null
}

export async function personFolderHolding(toolName: string, path: string, context: AgentToolContext): Promise<FolderEntry | null> {
  return folderHolding(await personFolders(toolName, context), path)
}

export async function personFolders(toolName: string, context: AgentToolContext): Promise<FolderEntry[]> {
  let found: FolderEntry[] = []
  const result = await asPerson(toolName, context, async (call) => {
    found = await visibleFolders(call, await call('projectList').catch(() => []))
    return { ok: true, text: '' }
  })
  if (!result.ok) throw new Error(result.text)
  return found
}

export async function folderOf(path: string | undefined, context: AgentToolContext): Promise<string> {
  if (path?.trim()) return resolveHomePath(path.trim())
  const sessionId = context.sessionId()
  const projectPath = sessionId ? (await findSession(sessionId))?.projectPath : undefined
  return resolveHomePath(projectPath || context.cwd)
}

export async function projectIdOfSession(sessionId: string | undefined): Promise<string | null> {
  const principal = workspaceToolAuthority()
  if (!sessionId || !principal) return null
  return (await getSessionRecord(recordScopeOf(principal), sessionId))?.projectId ?? null
}

export function repositoryKeyOf(named: string): string | null {
  return repositoryKeyFromRemoteUrl(named) ?? repositoryKeyFromRemoteUrl(`https://${named.trim()}`)
}

export function repositoryNamed(named: string): ProjectRepository | null {
  const repositoryKey = repositoryKeyOf(named)
  return repositoryKey ? { repositoryKey, name: repositoryKey.split('/').at(-1) ?? repositoryKey, defaultBranch: null } : null
}

function sharedEntry(project: SharedProject, saved: Project | null): CatalogProject {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    saved,
    shared: project,
    folder: null,
    isShared: true,
    repositories: project.repositories,
    setup: project.setup,
  }
}

function savedEntry(saved: Project): CatalogProject {
  return {
    id: saved.details?.sharedProjectId ?? saved.id,
    name: saved.name,
    description: saved.details?.description ?? '',
    saved,
    shared: null,
    folder: null,
    isShared: !!saved.details?.sharedProjectId,
    repositories: saved.details?.repositories ?? [],
    setup: saved.details?.setup ?? EMPTY_PROJECT_SETUP,
  }
}

function folderEntry(folder: FolderEntry): CatalogProject {
  return {
    id: `${FOLDER_ID_PREFIX}${folder.path}`,
    name: folder.folderName,
    description: '',
    saved: null,
    shared: null,
    folder,
    isShared: false,
    repositories: folder.repositoryKey ? [{ repositoryKey: folder.repositoryKey, name: folder.folderName, defaultBranch: null }] : [],
    setup: EMPTY_PROJECT_SETUP,
  }
}

function catalogProjects(savedProjects: readonly Project[], sharedProjects: readonly SharedProject[], folders: readonly FolderEntry[], hostId: string): CatalogProject[] {
  const linked = new Map<string, Project>()
  for (const saved of savedProjects) {
    const projectId = saved.details?.sharedProjectId
    if (projectId && !linked.has(projectId)) linked.set(projectId, saved)
  }
  const sharedIds = new Set(sharedProjects.map((project) => project.id))
  const projects = [
    ...sharedProjects.map((project) => sharedEntry(project, linked.get(project.id) ?? null)),
    ...savedProjects.filter((saved) => !saved.details?.sharedProjectId || !sharedIds.has(saved.details.sharedProjectId)).map(savedEntry),
    ...folders.filter((folder) => projectsHolding(savedProjects, { hostId, path: folder.path }).length === 0).map(folderEntry),
  ]
  return projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

async function sharedDirectory(call: PersonCall, organizationId: string | null): Promise<SharedProjectDirectory | null> {
  if (!organizationId) return null
  try {
    return await call('sharedProjectDirectory', organizationId)
  } catch (error) {
    return { organizationId, projects: [], teams: [], readAt: null, error: error instanceof Error ? error.message : String(error) }
  }
}

async function organizationOfTurn(context: AgentToolContext): Promise<string | null> {
  const sessionId = context.sessionId()
  const organizationId = sessionId ? await organizationOfSession(sessionId) : LOCAL_ORGANIZATION_ID
  return organizationId === LOCAL_ORGANIZATION_ID ? null : organizationId
}

export async function readCatalog(call: PersonCall, context: AgentToolContext): Promise<ProjectCatalog> {
  const hostId = getHostId()
  const organizationId = await organizationOfTurn(context)
  const saved = await call('projectList')
  const [folders, directory, settings] = await Promise.all([
    visibleFolders(call, saved),
    sharedDirectory(call, organizationId),
    call('personalSettingsGet').catch(() => null),
  ])
  const listedKeys = new Map(folders.map((folder) => [hostPathKey(folder.path), folder.repositoryKey]))
  const savedProjects = saved.map((saved) => ({
    ...saved,
    roots: withRepositoryKeys(saved.roots, (root) => (root.hostId === hostId ? listedKeys.get(hostPathKey(root.path)) : null)),
  }))
  return {
    organizationId,
    hostId,
    projects: catalogProjects(savedProjects, directory?.projects ?? [], folders, hostId),
    savedProjects,
    teams: directory?.teams ?? [],
    pinnedIds: settings?.settings.pinnedProjectIds ?? [],
    sharedProblem: organizationId ? directory?.error ?? null : 'This session is in no organization, so the list has no shared projects.',
  }
}

export function isOnYourHosts(project: CatalogProject): boolean {
  return !!project.saved || !!project.folder
}

export function canEdit(project: CatalogProject): boolean {
  return project.shared ? project.shared.canEdit : !project.isShared
}

export function rootsHere(project: CatalogProject, hostId: string): ProjectRoot[] {
  if (project.folder) {
    const root: ProjectRoot = { hostId, path: project.folder.path, name: project.folder.folderName }
    if (project.folder.repositoryKey) root.repositoryKey = project.folder.repositoryKey
    return [root]
  }
  return (project.saved?.roots ?? []).filter((root) => root.hostId === hostId)
}

export function foldersOf(project: CatalogProject, hostId: string): ProjectFolder[] {
  return projectFolders({ repositories: project.repositories, roots: project.folder ? rootsHere(project, hostId) : project.saved?.roots ?? [] })
}

export function hereText(project: CatalogProject, hostId: string): string {
  const state = projectFoldersHere(foldersOf(project, hostId), hostId)
  if (!state) return project.saved || project.folder ? 'ready' : 'not set up'
  if (state.kind === 'ready') return 'ready'
  if (state.kind === 'not-set-up') return 'not set up'
  return `${state.here} of ${state.total} repositories here`
}

export interface ProjectSharing {
  sharedWith: string
  canEdit: boolean
}

export function sharingOf(project: CatalogProject, teams: readonly ProjectTeam[]): ProjectSharing {
  const visibility = project.shared?.visibility
  const team = project.shared?.teamId ? teams.find((each) => each.id === project.shared?.teamId)?.name ?? 'one team' : null
  const sharedWith = !project.isShared
    ? 'only you (not shared)'
    : !project.shared
      ? 'shared, but Solus cannot read it now'
      : visibility === 'team' ? `team ${team}` : visibility === 'organization' ? 'everyone in the organization' : 'only its creator'
  return { sharedWith, canEdit: canEdit(project) }
}

export async function projectOfSession(catalog: ProjectCatalog, context: AgentToolContext): Promise<CatalogProject | null> {
  const savedId = await projectIdOfSession(context.sessionId())
  const ofRecord = savedId ? catalog.projects.find((project) => project.saved?.id === savedId) : undefined
  if (ofRecord) return ofRecord
  const folder = await folderOf(undefined, context)
  const holder = projectsHolding(catalog.savedProjects, { hostId: catalog.hostId, path: folder })[0]
  if (holder) return catalog.projects.find((project) => project.saved?.id === holder.id) ?? null
  return catalog.projects
    .filter((project) => project.folder && isInsideHostPath(project.folder.path, folder))
    .sort((a, b) => (b.folder?.path.length ?? 0) - (a.folder?.path.length ?? 0))[0] ?? null
}

export async function projectNamed(catalog: ProjectCatalog, named: string | undefined, context: AgentToolContext): Promise<CatalogProject> {
  if (!named) {
    const ofSession = await projectOfSession(catalog, context)
    if (!ofSession) throw new Error('This session is in no project. Give `project`, from solus_project_list.')
    return ofSession
  }
  const byId = catalog.projects.find((project) => project.id === named || project.saved?.id === named)
  if (byId) return byId
  const byName = catalog.projects.filter((project) => project.name.toLowerCase() === named.trim().toLowerCase())
  if (byName.length > 1) throw new Error(`More than one project is named "${named}". Give its id, from solus_project_list.`)
  if (!byName[0]) throw new Error(`No project "${named}" that you can see. Use solus_project_list.`)
  return byName[0]
}
