import type { Codebase, CodebaseRoot } from '@solus/contracts/codebases'
import { isInsideHostPath } from '@solus/contracts/host-path'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import {
  EMPTY_PROJECT_SETUP,
  projectHereState,
  type ProjectRepository,
  type ProjectSetup,
  type ProjectTeam,
  type SharedProject,
  type SharedProjectDirectory,
} from '@solus/contracts/shared-projects'
import type { ProjectEntry } from '@solus/contracts/types'
import { codebasesHolding, isContainerRoot } from '@solus/client-core/codebases'
import { getInstallationId } from '../../../admission/auth'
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
  codebase: Codebase | null
  shared: SharedProject | null
  folder: ProjectEntry | null
  isShared: boolean
  repositories: ProjectRepository[]
  setup: ProjectSetup
}

export interface ProjectCatalog {
  organizationId: string | null
  installationId: string
  projects: CatalogProject[]
  codebases: Codebase[]
  teams: ProjectTeam[]
  pinnedIds: string[]
  sharedProblem: string | null
}

const FOLDER_ID_PREFIX = 'folder:'

async function visibleFolders(call: PersonCall, codebases: readonly Codebase[]): Promise<ProjectEntry[]> {
  const installationId = getInstallationId()
  return (await call('listProjects')).filter((folder) => !isContainerRoot(codebases, { installationId, path: folder.path }))
}

function folderHolding(folders: readonly ProjectEntry[], path: string): ProjectEntry | null {
  return folders
    .filter((folder) => isInsideHostPath(folder.path, path))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null
}

export async function personFolderHolding(toolName: string, path: string, context: AgentToolContext): Promise<ProjectEntry | null> {
  return folderHolding(await personFolders(toolName, context), path)
}

export async function personFolders(toolName: string, context: AgentToolContext): Promise<ProjectEntry[]> {
  let found: ProjectEntry[] = []
  const result = await asPerson(toolName, context, async (call) => {
    found = await visibleFolders(call, await call('codebaseList').catch(() => []))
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

export async function codebaseOfSession(sessionId: string | undefined): Promise<string | null> {
  const principal = workspaceToolAuthority()
  if (!sessionId || !principal) return null
  return (await getSessionRecord(recordScopeOf(principal), sessionId))?.codebaseId ?? null
}

export function repositoryKeyOf(named: string): string | null {
  return repositoryKeyFromRemoteUrl(named) ?? repositoryKeyFromRemoteUrl(`https://${named.trim()}`)
}

export function repositoryNamed(named: string): ProjectRepository | null {
  const repositoryKey = repositoryKeyOf(named)
  return repositoryKey ? { repositoryKey, name: repositoryKey.split('/').at(-1) ?? repositoryKey, defaultBranch: null } : null
}

export function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function sharedEntry(project: SharedProject, codebase: Codebase | null): CatalogProject {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    codebase,
    shared: project,
    folder: null,
    isShared: true,
    repositories: project.repositories,
    setup: project.setup,
  }
}

function codebaseEntry(codebase: Codebase): CatalogProject {
  return {
    id: codebase.project?.projectId ?? codebase.id,
    name: codebase.name,
    description: codebase.project?.description ?? '',
    codebase,
    shared: null,
    folder: null,
    isShared: !!codebase.project?.projectId,
    repositories: codebase.project?.repositories ?? [],
    setup: codebase.project?.setup ?? EMPTY_PROJECT_SETUP,
  }
}

function folderEntry(folder: ProjectEntry): CatalogProject {
  return {
    id: `${FOLDER_ID_PREFIX}${folder.path}`,
    name: folder.folderName,
    description: '',
    codebase: null,
    shared: null,
    folder,
    isShared: false,
    repositories: folder.repositoryKey ? [{ repositoryKey: folder.repositoryKey, name: folder.folderName, defaultBranch: null }] : [],
    setup: EMPTY_PROJECT_SETUP,
  }
}

function catalogProjects(codebases: readonly Codebase[], sharedProjects: readonly SharedProject[], folders: readonly ProjectEntry[], installationId: string): CatalogProject[] {
  const linked = new Map<string, Codebase>()
  for (const codebase of codebases) {
    const projectId = codebase.project?.projectId
    if (projectId && !linked.has(projectId)) linked.set(projectId, codebase)
  }
  const sharedIds = new Set(sharedProjects.map((project) => project.id))
  const projects = [
    ...sharedProjects.map((project) => sharedEntry(project, linked.get(project.id) ?? null)),
    ...codebases.filter((codebase) => !codebase.project?.projectId || !sharedIds.has(codebase.project.projectId)).map(codebaseEntry),
    ...folders.filter((folder) => codebasesHolding(codebases, { installationId, path: folder.path }).length === 0).map(folderEntry),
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
  const installationId = getInstallationId()
  const organizationId = await organizationOfTurn(context)
  const codebases = await call('codebaseList')
  const [folders, directory, settings] = await Promise.all([
    visibleFolders(call, codebases),
    sharedDirectory(call, organizationId),
    call('personalSettingsGet').catch(() => null),
  ])
  return {
    organizationId,
    installationId,
    projects: catalogProjects(codebases, directory?.projects ?? [], folders, installationId),
    codebases,
    teams: directory?.teams ?? [],
    pinnedIds: settings?.settings.pinnedProjectIds ?? [],
    sharedProblem: organizationId ? directory?.error ?? null : 'This session is in no organization, so the list has no shared projects.',
  }
}

export function isOnYourHosts(project: CatalogProject): boolean {
  return !!project.codebase || !!project.folder
}

export function canEdit(project: CatalogProject): boolean {
  return project.shared ? project.shared.canEdit : !project.isShared
}

export function rootsHere(project: CatalogProject, installationId: string): CodebaseRoot[] {
  if (project.folder) {
    const root: CodebaseRoot = { installationId, path: project.folder.path, name: project.folder.folderName }
    if (project.folder.repositoryKey) root.repositoryKey = project.folder.repositoryKey
    return [root]
  }
  return (project.codebase?.roots ?? []).filter((root) => root.installationId === installationId)
}

export function hereText(project: CatalogProject, installationId: string): string {
  if (project.repositories.length === 0) return project.codebase || project.folder ? 'ready' : 'not set up'
  const keysHere = rootsHere(project, installationId).flatMap((root) => root.repositoryKey ?? [])
  const state = projectHereState(project.repositories.map((repository) => repository.repositoryKey), keysHere)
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
  const codebaseId = await codebaseOfSession(context.sessionId())
  const byCodebase = codebaseId ? catalog.projects.find((project) => project.codebase?.id === codebaseId) : undefined
  if (byCodebase) return byCodebase
  const folder = await folderOf(undefined, context)
  const holder = codebasesHolding(catalog.codebases, { installationId: catalog.installationId, path: folder })[0]
  if (holder) return catalog.projects.find((project) => project.codebase?.id === holder.id) ?? null
  return catalog.projects
    .filter((project) => project.folder && isInsideHostPath(project.folder.path, folder))
    .sort((a, b) => (b.folder?.path.length ?? 0) - (a.folder?.path.length ?? 0))[0] ?? null
}

export async function projectNamed(catalog: ProjectCatalog, named: string | undefined, context: AgentToolContext): Promise<CatalogProject> {
  if (!named) {
    const ofSession = await projectOfSession(catalog, context)
    if (!ofSession) throw new Error('This session is in no project. Give `project`, from list_projects.')
    return ofSession
  }
  const byId = catalog.projects.find((project) => project.id === named || project.codebase?.id === named)
  if (byId) return byId
  const byName = catalog.projects.filter((project) => project.name.toLowerCase() === named.trim().toLowerCase())
  if (byName.length > 1) throw new Error(`More than one project is named "${named}". Give its id, from list_projects.`)
  if (!byName[0]) throw new Error(`No project "${named}" that you can see. Use list_projects.`)
  return byName[0]
}
