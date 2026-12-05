import { z } from 'zod'
import type { CodebaseRoot } from '@solus/contracts/codebases'
import type { ProjectConfig } from '@solus/contracts/types'
import { nextUpdatedAt } from '@solus/client-core/codebases'
import type { AgentTool } from './agent-tool'
import { asPerson, type PersonCall } from './person-rpc'
import {
  canEdit,
  hereText,
  isOnYourHosts,
  projectNamed,
  readCatalog,
  rootsHere,
  sameRepository,
  sharingOf,
  type CatalogProject,
  type ProjectCatalog,
} from './project-catalog'


const LIST_MAX = 200
const SCOPES = ['yours', 'team', 'all'] as const

export const projectField = z.string().trim().min(1).optional().describe('A project id or name, from list_projects. Defaults to the project of this session.')

interface ProjectRow {
  id: string
  name: string
  folders: string[]
  onThisHost: string
  sharedWith: string
  canEdit: boolean
  inYourPicker: boolean
}

function folderNames(project: CatalogProject): string[] {
  const names = [
    ...project.repositories.map((repository) => repository.name),
    ...(project.codebase?.roots ?? []).filter((root) => !project.repositories.some((repository) => root.repositoryKey && sameRepository(repository.repositoryKey, root.repositoryKey))).map((root) => root.name),
  ]
  if (project.folder && names.length === 0) names.push(project.folder.folderName)
  return [...new Set(names.filter(Boolean))]
}

function projectRow(catalog: ProjectCatalog, project: CatalogProject): ProjectRow {
  return {
    id: project.id,
    name: project.name,
    folders: folderNames(project),
    onThisHost: hereText(project, catalog.installationId),
    ...sharingOf(project, catalog.teams),
    inYourPicker: isOnYourHosts(project) || catalog.pinnedIds.includes(project.id),
  }
}

function inScope(catalog: ProjectCatalog, scope: (typeof SCOPES)[number]): CatalogProject[] {
  if (scope === 'all') return catalog.projects
  if (scope === 'team') {
    const memberTeamIds = new Set(catalog.teams.filter((team) => team.isMember).map((team) => team.id))
    return catalog.projects.filter((project) => project.shared?.visibility === 'team' && !!project.shared.teamId && memberTeamIds.has(project.shared.teamId))
  }
  return catalog.projects.filter((project) => isOnYourHosts(project) || catalog.pinnedIds.includes(project.id))
}

function matches(project: CatalogProject, query: string): boolean {
  const text = [project.name, project.description, ...folderNames(project), ...project.repositories.map((repository) => repository.repositoryKey)].join(' ').toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word))
}


const listFields = {
  scope: z.enum(SCOPES).optional().describe('`yours` (default): the projects in your project picker, which are the projects on your hosts and the shared projects you added. `team`: the projects of your teams. `all`: every project you can see.'),
  query: z.string().trim().min(1).max(200).optional().describe('Words to find in the name, description, folders, or repositories.'),
  limit: z.number().int().min(1).max(LIST_MAX).optional().describe(`Max projects, 1 to ${LIST_MAX}. Defaults to 50.`),
  cursor: z.string().regex(/^\d+$/).optional().describe('nextCursor from the last page.'),
}

export const listProjectsAgentTool: AgentTool<typeof listFields> = {
  name: 'list_projects',
  description: 'List projects, as the Projects page does. A project is one or more folders and repositories with a shared setup. It is only yours, or shared with a team or the organization. Each row has its id, folders, state on this host, and sharing.',
  inputFields: listFields,
  strictInput: true,
  requiresApproval: false,
  execute: (input, context) => asPerson('list_projects', context, async (call) => {
    const catalog = await readCatalog(call, context)
    const found = inScope(catalog, input.scope ?? 'yours').filter((project) => !input.query || matches(project, input.query))
    const start = Number(input.cursor ?? 0)
    const end = start + (input.limit ?? 50)
    const page: ProjectPage = { projects: found.slice(start, end).map((project) => projectRow(catalog, project)) }
    if (end < found.length) page.nextCursor = String(end)
    if (catalog.sharedProblem) page.note = catalog.sharedProblem
    return { ok: true, text: JSON.stringify(page), format: 'json' }
  }),
}


interface ProjectPage {
  projects: ProjectRow[]
  nextCursor?: string
  note?: string
}

interface FolderView {
  path: string
  host: string
  repository: string | null
  container?: true
  settings?: ProjectConfig
}

async function folderViews(call: PersonCall, catalog: ProjectCatalog, project: CatalogProject): Promise<FolderView[]> {
  const roots: CodebaseRoot[] = project.folder ? rootsHere(project, catalog.installationId) : project.codebase?.roots ?? []
  return Promise.all(roots.map(async (root) => {
    const isHere = root.installationId === catalog.installationId
    const view: FolderView = { path: root.path, host: isHere ? 'this host' : root.installationId, repository: root.repositoryKey ?? null }
    if (root.container) view.container = true
    if (isHere) view.settings = await call('projectConfigLoad', root.path).catch(() => null) ?? { version: 1 }
    return view
  }))
}

const readFields = { project: projectField }

export const readProjectAgentTool: AgentTool<typeof readFields> = {
  name: 'read_project',
  description: 'Read one project (default: this session\'s): description, repositories, folders by host with the .solus/config.json settings of each folder on this host, the repositories found in its folders, the shared setup (instructions, setup script, MCP servers, issue boards), and sharing.',
  inputFields: readFields,
  strictInput: true,
  requiresApproval: false,
  execute: (input, context) => asPerson('read_project', context, async (call) => {
    const catalog = await readCatalog(call, context)
    const project = await projectNamed(catalog, input.project, context)
    const rootKeysHere = rootsHere(project, catalog.installationId).flatMap((root) => root.repositoryKey ?? [])
    const hasRootHere = rootsHere(project, catalog.installationId).length > 0
    const members = project.codebase && hasRootHere ? (await call('codebaseMembers', project.codebase.id).catch(() => null))?.members ?? [] : []
    return { ok: true, format: 'json', text: JSON.stringify({
      ...projectRow(catalog, project),
      description: project.description,
      createdBy: project.shared?.createdByName ?? null,
      repositories: project.repositories.map((repository) => ({
        repository: repository.repositoryKey,
        name: repository.name,
        defaultBranch: repository.defaultBranch,
        onThisHost: rootKeysHere.some((key) => sameRepository(key, repository.repositoryKey)),
      })),
      folders: await folderViews(call, catalog, project),
      foundInFolders: members.filter((member) => member.discovered).map((member) => ({ path: member.path, name: member.name, state: member.state, repository: member.repositoryKey })),
      setup: project.setup,
    }) }
  }),
}


const deleteFields = { project: z.string().trim().min(1).describe('A project id or name, from list_projects.') }

async function deleteCodebase(call: PersonCall, project: CatalogProject): Promise<void> {
  const current = project.codebase
  if (!current) return
  const deletedAt = nextUpdatedAt(current, Date.now())
  const kept = await call('codebaseSave', { ...current, updatedAt: deletedAt, deletedAt })
  if (kept.deletedAt === null) throw new Error('A newer copy of this project came from a different host. Read it again with read_project, then try again.')
}

export const deleteProjectAgentTool: AgentTool<typeof deleteFields> = {
  name: 'delete_project',
  description: 'Delete a project. A shared project is deleted for everyone, and only a person who can edit it can delete it. The folders on disk and the sessions stay.',
  inputFields: deleteFields,
  strictInput: true,
  requiresApproval: true,
  execute: (input, context) => asPerson('delete_project', context, async (call) => {
    const catalog = await readCatalog(call, context)
    const project = await projectNamed(catalog, input.project, context)
    if (!canEdit(project)) return { ok: false, text: project.shared ? 'You cannot delete this project. Its creator, its team, and the organization owners and admins can delete it.' : 'Solus cannot read this shared project now. Try again later.' }
    if (project.folder) await call('untrackProject', project.folder.path)
    if (project.shared && catalog.organizationId) await call('sharedProjectDelete', catalog.organizationId, project.shared.id)
    await deleteCodebase(call, project)
    return { ok: true, text: JSON.stringify({ id: project.id, deleted: true, foldersKept: true }), format: 'json' }
  }),
}
