import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { codebaseNamingSchema, hasEnoughFolders, type Codebase, type CodebaseRoot } from '@solus/contracts/codebases'
import { hostPathKey } from '@solus/contracts/host-path'
import {
  EMPTY_PROJECT_SETUP,
  PROJECT_DESCRIPTION_MAX,
  PROJECT_INSTRUCTIONS_MAX,
  PROJECT_MCP_SERVERS_MAX,
  PROJECT_SETUP_SCRIPT_MAX,
  projectMcpServerSchema,
  type ProjectRepository,
  type ProjectSetUpResult,
  type ProjectSetup,
  type ProjectVisibility,
  type SharedProject,
  type SharedProjectDraft,
} from '@solus/contracts/shared-projects'
import { MAX_ISSUE_SOURCES, issueSourceSchema } from '@solus/contracts/task-sources'
import type { ProjectConfig } from '@solus/contracts/types'
import { worktreeBranchNamingSchema } from '@solus/contracts/worktree-branch-naming'
import { heldElsewhereText, isSameRoot, nextUpdatedAt, rootFor, rootHeldElsewhere, rootRefusal, rootRefusalText } from '@solus/client-core/codebases'
import { startsAtHome } from '../../../files/host-path'
import { resolveHomePath } from '../../../platform/paths'
import type { AgentTool, AgentToolContext } from './agent-tool'
import { asPerson, type PersonCall } from './person-rpc'
import { canEdit, projectNamed, readCatalog, repositoryNamed, rootsHere, sameRepository, type CatalogProject, type ProjectCatalog } from './project-catalog'
import { projectField } from './project-record-tools'
import { addToSession, createFolder } from './project-tools'


const SHARES = ['only_me', 'team', 'everyone'] as const
type Share = (typeof SHARES)[number]

const READ_AGAIN = 'A different person or host changed this project first. Nothing was saved. Read it again with read_project, then try again.'
const NO_ORGANIZATION = 'This session is in no organization. Share a project from a session of the organization.'

const hostPath = z.string().trim().min(1)
  .refine((path) => isAbsolute(path) || startsAtHome(path), 'Use an absolute path or a path under ~ on the host.')
const foldersField = z.array(hostPath).max(32)
const repositoriesField = z.array(z.string().trim().min(1).max(512)).max(64)
const shareField = z.enum(SHARES)
const teamField = z.string().trim().min(1).max(200).optional().describe('With share `team`: a team id or name. Defaults to your first team.')

interface Audience {
  visibility: ProjectVisibility
  teamId: string | null
}

function withRepository(repositories: readonly ProjectRepository[], repository: ProjectRepository): ProjectRepository[] {
  return repositories.some((held) => sameRepository(held.repositoryKey, repository.repositoryKey)) ? [...repositories] : [...repositories, repository]
}

function withoutRepository(repositories: readonly ProjectRepository[], repositoryKey: string): ProjectRepository[] {
  return repositories.filter((held) => !sameRepository(held.repositoryKey, repositoryKey))
}

function repositoryOfRoot(root: CodebaseRoot): ProjectRepository | null {
  return root.repositoryKey ? { repositoryKey: root.repositoryKey, name: root.name, defaultBranch: null } : null
}

function requiredRepository(named: string): ProjectRepository {
  const repository = repositoryNamed(named)
  if (!repository) throw new Error(`${named} is not a Git URL or a repository key such as github.com/acme/api.`)
  return repository
}

async function addRoot(call: PersonCall, catalog: ProjectCatalog, roots: CodebaseRoot[], codebaseId: string | null, path: string): Promise<CodebaseRoot> {
  const scan = await call('codebaseScanFolder', resolveHomePath(path))
  if (scan.state === 'missing') throw new Error(`${path}: ${rootRefusalText('missing')}`)
  const root = rootFor(catalog.installationId, scan)
  const repositoryKey = scan.state === 'git' ? scan.members.find((member) => !member.discovered && member.repositoryKey)?.repositoryKey : undefined
  if (repositoryKey) root.repositoryKey = repositoryKey
  const refusal = rootRefusal(roots, root)
  if (refusal) throw new Error(`${path}: ${rootRefusalText(refusal)}`)
  const holder = rootHeldElsewhere(catalog.codebases, codebaseId, root)
  if (holder) throw new Error(heldElsewhereText(root, holder))
  roots.push(root)
  return root
}

function audienceOf(catalog: ProjectCatalog, share: Share, teamNamed: string | undefined): Audience {
  if (share === 'only_me') return { visibility: 'private', teamId: null }
  if (!catalog.organizationId) throw new Error(NO_ORGANIZATION)
  if (share === 'everyone') return { visibility: 'organization', teamId: null }
  const wanted = teamNamed?.toLowerCase()
  const team = wanted
    ? catalog.teams.find((each) => each.id.toLowerCase() === wanted || each.name.toLowerCase() === wanted)
    : catalog.teams.find((each) => each.isMember)
  if (team) return { visibility: 'team', teamId: team.id }
  const names = catalog.teams.map((each) => each.name).join(', ') || 'none'
  throw new Error(wanted ? `The organization has no team "${teamNamed}". Its teams: ${names}.` : 'You are in no team. Give `team`, or share with `everyone`.')
}

function organizationOf(catalog: ProjectCatalog): string {
  if (!catalog.organizationId) throw new Error(NO_ORGANIZATION)
  return catalog.organizationId
}

function newCodebase(name: string, roots: CodebaseRoot[], project: Codebase['project']): Codebase {
  return { id: crypto.randomUUID(), name, roots, updatedAt: Date.now(), deletedAt: null, project }
}

async function saveCodebase(call: PersonCall, next: Codebase): Promise<Codebase> {
  const kept = await call('codebaseSave', next)
  if (kept.updatedAt !== next.updatedAt) throw new Error(READ_AGAIN)
  return kept
}

function clonedPaths(result: ProjectSetUpResult | null): string[] {
  return (result?.rows ?? []).flatMap((row) => row.state === 'done' && row.path ? [row.path] : [])
}

function isHeldByRoot(repository: ProjectRepository, roots: readonly CodebaseRoot[]): boolean {
  return roots.some((root) => !!root.repositoryKey && sameRepository(root.repositoryKey, repository.repositoryKey))
}


const createFields = {
  name: z.string().trim().min(1).max(200).describe('The project name.'),
  description: z.string().max(PROJECT_DESCRIPTION_MAX).optional(),
  folders: foldersField.optional().describe('Folders on this host to add. A folder that holds two or more repositories covers each of them.'),
  repositories: repositoriesField.optional().describe('Repositories to add by Git URL or key (github.com/acme/api). Set up finds a checkout on this host, or clones it.'),
  new_folder: z.boolean().optional().describe('Make a new folder with an empty Git repository, named from the project, in the projects folder of this host (or `parent`).'),
  parent: hostPath.optional().describe('With new_folder: the parent folder on this host.'),
  share: shareField.optional().describe('Who can use the project: `only_me` (default), `team`, or `everyone` in the organization of this session.'),
  team: teamField,
}
type CreateInput = z.output<z.ZodObject<typeof createFields>>

interface NewProject {
  roots: CodebaseRoot[]
  repositories: ProjectRepository[]
  audience: Audience
}

interface SavedNewProject {
  id: string
  setUp: ProjectSetUpResult | null
}

async function newProjectOf(call: PersonCall, catalog: ProjectCatalog, input: CreateInput): Promise<NewProject> {
  const roots: CodebaseRoot[] = []
  for (const path of input.folders ?? []) await addRoot(call, catalog, roots, null, path)
  let repositories = roots.flatMap((root) => repositoryOfRoot(root) ?? []).reduce<ProjectRepository[]>(withRepository, [])
  for (const named of input.repositories ?? []) repositories = withRepository(repositories, requiredRepository(named))
  const audience = audienceOf(catalog, input.share ?? 'only_me', input.team)
  if (roots.length === 0 && repositories.length === 0 && !input.new_folder) throw new Error('Give at least one folder, one repository, or new_folder: true.')
  return { roots, repositories, audience }
}

async function saveNewProject(call: PersonCall, catalog: ProjectCatalog, input: CreateInput, project: NewProject): Promise<SavedNewProject> {
  const needsSetUp = project.repositories.some((repository) => !isHeldByRoot(repository, project.roots))
  if (project.audience.visibility === 'private') {
    const codebase = await saveCodebase(call, newCodebase(input.name, project.roots, { description: input.description ?? '', repositories: project.repositories }))
    return { id: codebase.id, setUp: needsSetUp ? await call('projectSetUp', { codebaseId: codebase.id }) : null }
  }
  const draft: SharedProjectDraft = { name: input.name, description: input.description ?? '', ...project.audience, repositories: project.repositories, setup: EMPTY_PROJECT_SETUP }
  const shared = await call('sharedProjectCreate', organizationOf(catalog), draft)
  if (project.roots.length > 0) await saveCodebase(call, newCodebase(shared.name, project.roots, { projectId: shared.id }))
  return { id: shared.id, setUp: needsSetUp ? await call('projectSetUp', { sharedProjectId: shared.id }) : null }
}

async function createProject(call: PersonCall, input: CreateInput, context: AgentToolContext) {
  const catalog = await readCatalog(call, context)
  const project = await newProjectOf(call, catalog, input)
  const madePaths: string[] = []
  if (input.new_folder) {
    const path = await createFolder(input.parent ? { name: input.name, parent: resolveHomePath(input.parent) } : { name: input.name }, context)
    madePaths.push(path)
    await addRoot(call, catalog, project.roots, null, path)
  }
  const { id, setUp } = await saveNewProject(call, catalog, input, project)
  const session = await addToSession([...madePaths, ...clonedPaths(setUp)], context)
  return { id, name: input.name, folders: project.roots.map((root) => root.path), setUp: setUp?.rows, script: setUp?.script, ...session }
}

export const createProjectAgentTool: AgentTool<typeof createFields> = {
  name: 'create_project',
  description: 'Create a project from folders on this host, repositories, or a new Git folder, and share it if asked. Missing repositories are cloned. A new folder or clone becomes a folder of this session: you can work there (Codex: a write there needs an approval until the next turn). From a chat, move_checkout with that folder continues this chat in the project.',
  inputFields: createFields,
  strictInput: true,
  requiresApproval: true,
  execute: (input, context) => asPerson('create_project', context, async (call) => ({ ok: true, format: 'json', text: JSON.stringify(await createProject(call, input, context)) })),
}


const clears = 'null removes the setting.'
const folderSettingsField = z.object({
  path: hostPath.optional().describe('A folder of the project on this host. Required when the project has more than one there.'),
  task_done_on_merge: z.boolean().nullable().optional().describe(`Move a task to done when its linked pull request merges. ${clears}`),
  worktree_branch_naming: worktreeBranchNamingSchema.nullable().optional().describe(`Overrides the host's worktree branch naming. ${clears}`),
  codebase_naming: codebaseNamingSchema.nullable().optional().describe(`How Solus names a project that it makes from this folder and a second one. ${clears}`),
  server_urls: z.array(z.string()).nullable().optional().describe(`Local preview addresses (http://localhost:...). Replaces the list. ${clears}`),
  ignore_repositories: z.array(z.string().min(1)).nullable().optional().describe(`Repositories inside this folder that the project does not cover, relative to the folder. Replaces the list. ${clears}`),
  worktree_layout: z.object({ create: z.string().trim().min(1), remove: z.string().trim().min(1).optional() }).nullable().optional()
    .describe(`Shell commands that make and remove the task folder of a session in this folder. ${clears}`),
}).strict()
type FolderSettingsInput = z.infer<typeof folderSettingsField>

const updateFields = {
  project: projectField,
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(PROJECT_DESCRIPTION_MAX).optional(),
  add_folders: foldersField.optional().describe('Folders on this host to add. A reader of a shared project can add a checkout of its repositories.'),
  remove_folders: foldersField.optional().describe('Folders to take out of the project. They stay on disk.'),
  add_repositories: repositoriesField.optional().describe('Repositories to add by Git URL or key. Set up on the Projects page clones them.'),
  remove_repositories: repositoriesField.optional().describe('Repository keys to take out of the project.'),
  instructions: z.string().max(PROJECT_INSTRUCTIONS_MAX).optional().describe('Markdown that each session of the project gets as agent instructions. Replaces the text.'),
  setup_script: z.string().max(PROJECT_SETUP_SCRIPT_MAX).optional().describe('A shell script that runs after Set up and after Solus makes a worktree or task folder. Replaces the text.'),
  mcp_servers: z.array(projectMcpServerSchema).max(PROJECT_MCP_SERVERS_MAX).optional().describe('The MCP servers of the project. Each person signs in to them. Replaces the list.'),
  task_sources: z.array(issueSourceSchema).max(MAX_ISSUE_SOURCES).optional().describe('The issue boards of the project. Replaces the list.'),
  share: shareField.optional().describe('Who can use the project: `only_me`, `team`, or `everyone` in the organization. A shared project stays in the organization; `only_me` keeps it for its creator.'),
  team: teamField,
  folder_settings: folderSettingsField.optional().describe('The .solus/config.json settings of one folder of the project on this host. The change shows in Git.'),
}
type UpdateInput = z.output<z.ZodObject<typeof updateFields>>

const SHARED_KEYS = ['name', 'description', 'add_repositories', 'remove_repositories', 'instructions', 'setup_script', 'mcp_servers', 'task_sources', 'share'] as const
const PROJECT_KEYS = [...SHARED_KEYS, 'add_folders', 'remove_folders'] as const

function rootNamed(roots: readonly CodebaseRoot[], path: string, installationId: string): CodebaseRoot {
  const matches = roots.filter((root) => hostPathKey(root.path) === hostPathKey(path))
  const here = matches.find((root) => root.installationId === installationId)
  if (here) return here
  if (matches.length > 1) throw new Error(`${path} is a folder of this project on more than one host. Remove it on the project page, in Projects.`)
  if (!matches[0]) throw new Error(`${path} is not a folder of this project.`)
  return matches[0]
}

interface NextProject {
  name: string
  description: string
  repositories: ProjectRepository[]
  roots: CodebaseRoot[]
  setup: ProjectSetup
}

interface SavedProject {
  id: string
  rootsHere: CodebaseRoot[]
}

async function changeFolders(call: PersonCall, catalog: ProjectCatalog, project: CatalogProject, input: UpdateInput, next: NextProject): Promise<void> {
  const editor = canEdit(project)
  for (const path of input.add_folders ?? []) {
    const repository = repositoryOfRoot(await addRoot(call, catalog, next.roots, project.codebase?.id ?? null, path))
    if (repository && editor) next.repositories = withRepository(next.repositories, repository)
  }
  for (const path of input.remove_folders ?? []) {
    const root = rootNamed(next.roots, resolveHomePath(path), catalog.installationId)
    next.roots.splice(next.roots.findIndex((held) => isSameRoot(held, root)), 1)
    if (root.repositoryKey && editor) next.repositories = withoutRepository(next.repositories, root.repositoryKey)
  }
}

function changeRepositories(input: UpdateInput, next: NextProject): void {
  for (const named of input.add_repositories ?? []) next.repositories = withRepository(next.repositories, requiredRepository(named))
  for (const named of input.remove_repositories ?? []) {
    const key = repositoryNamed(named)?.repositoryKey ?? named
    if (!next.repositories.some((held) => sameRepository(held.repositoryKey, key))) throw new Error(`${named} is not a repository of this project.`)
    next.repositories = withoutRepository(next.repositories, key)
  }
}

async function nextProjectOf(call: PersonCall, catalog: ProjectCatalog, project: CatalogProject, input: UpdateInput): Promise<NextProject> {
  const setup = project.setup
  const next: NextProject = {
    name: input.name ?? project.name,
    description: input.description ?? project.description,
    repositories: [...project.repositories],
    roots: project.folder ? rootsHere(project, catalog.installationId) : [...project.codebase?.roots ?? []],
    setup: {
      instructions: input.instructions ?? setup.instructions,
      setupScript: input.setup_script ?? setup.setupScript,
      mcpServers: input.mcp_servers ?? setup.mcpServers,
      taskSources: input.task_sources ?? setup.taskSources,
    },
  }
  await changeFolders(call, catalog, project, input, next)
  changeRepositories(input, next)
  if (!project.isShared && !hasEnoughFolders({ roots: next.roots, project: { repositories: next.repositories } })) {
    throw new Error('A project keeps at least one folder or repository. To remove it, use delete_project.')
  }
  return next
}

async function saveLocal(call: PersonCall, project: CatalogProject, next: NextProject): Promise<string> {
  const fields = { description: next.description, repositories: next.repositories, setup: next.setup }
  const current = project.codebase
  if (!current) return (await saveCodebase(call, newCodebase(next.name, next.roots, fields))).id
  await saveCodebase(call, { ...current, name: next.name, roots: next.roots, updatedAt: nextUpdatedAt(current, Date.now()), project: { ...current.project, ...fields } })
  return current.id
}

async function saveRootsOfShared(call: PersonCall, project: CatalogProject, projectId: string, next: NextProject): Promise<void> {
  const current = project.codebase
  if (!current) {
    if (next.roots.length > 0) await saveCodebase(call, newCodebase(next.name, next.roots, { projectId }))
    return
  }
  const updatedAt = nextUpdatedAt(current, Date.now())
  if (next.roots.length === 0) await saveCodebase(call, { ...current, updatedAt, deletedAt: updatedAt })
  else await saveCodebase(call, { ...current, name: next.name, roots: next.roots, updatedAt, project: { ...current.project, projectId } })
}

function audienceOfShared(catalog: ProjectCatalog, project: CatalogProject, input: UpdateInput): Audience {
  if (input.share) return audienceOf(catalog, input.share, input.team)
  if (!project.shared) throw new Error('Solus cannot read this shared project now. Try again later.')
  return { visibility: project.shared.visibility, teamId: project.shared.teamId }
}

async function saveSharedDraft(call: PersonCall, organizationId: string, shared: SharedProject | null, draft: SharedProjectDraft): Promise<SharedProject> {
  if (!shared) return call('sharedProjectCreate', organizationId, draft)
  const answer = await call('sharedProjectUpdate', organizationId, shared.id, shared.revision, draft)
  if (answer.kind === 'conflict') throw new Error(READ_AGAIN)
  return answer.project
}

function changesSharedRecord(project: CatalogProject, next: NextProject, input: UpdateInput): boolean {
  if (!project.shared || SHARED_KEYS.some((key) => input[key] !== undefined)) return true
  const keys = (repositories: readonly ProjectRepository[]) => repositories.map((repository) => repository.repositoryKey.toLowerCase()).join('\n')
  return keys(next.repositories) !== keys(project.repositories)
}

async function saveShared(call: PersonCall, catalog: ProjectCatalog, project: CatalogProject, next: NextProject, input: UpdateInput): Promise<string> {
  if (project.isShared && !changesSharedRecord(project, next, input)) {
    const projectId = project.shared?.id ?? project.codebase?.project?.projectId ?? project.id
    await saveRootsOfShared(call, project, projectId, next)
    return projectId
  }
  const draft: SharedProjectDraft = { name: next.name, description: next.description, ...audienceOfShared(catalog, project, input), repositories: next.repositories, setup: next.setup }
  const badge = project.shared?.badge ?? project.codebase?.badge
  if (badge) draft.badge = badge
  const saved = await saveSharedDraft(call, organizationOf(catalog), project.shared, draft)
  await saveRootsOfShared(call, project, saved.id, next)
  return saved.id
}

function applySetting<K extends Exclude<keyof ProjectConfig, 'version'>>(config: ProjectConfig, key: K, value: ProjectConfig[K] | null | undefined): boolean {
  if (value === undefined) return false
  if (value === null) delete config[key]
  else config[key] = value
  return true
}

function folderOfSettings(roots: readonly CodebaseRoot[], settings: FolderSettingsInput): string {
  const path = settings.path ? resolveHomePath(settings.path) : roots[0]?.path
  if (!path) throw new Error('This project has no folder on this host.')
  if (!settings.path && roots.length > 1) throw new Error('The project has more than one folder on this host. Give folder_settings.path.')
  if (!roots.some((root) => hostPathKey(root.path) === hostPathKey(path))) throw new Error(`${path} is not a folder of this project on this host.`)
  return path
}

async function saveFolderSettings(call: PersonCall, roots: readonly CodebaseRoot[], settings: FolderSettingsInput) {
  const path = folderOfSettings(roots, settings)
  const next: ProjectConfig = { ...await call('projectConfigLoad', path) ?? { version: 1 } }
  const named = [
    applySetting(next, 'taskDoneOnMerge', settings.task_done_on_merge),
    applySetting(next, 'worktreeBranchNaming', settings.worktree_branch_naming),
    applySetting(next, 'codebaseNaming', settings.codebase_naming),
    applySetting(next, 'serverUrls', settings.server_urls),
    applySetting(next, 'ignoreRepositories', settings.ignore_repositories),
    applySetting(next, 'worktreeLayout', settings.worktree_layout),
  ]
  if (!named.includes(true)) throw new Error('Give at least one setting in folder_settings.')
  return { path, settings: await call('projectConfigSave', path, next) }
}

function assertMayChange(project: CatalogProject, input: UpdateInput): void {
  if (canEdit(project) || !SHARED_KEYS.some((key) => input[key] !== undefined)) return
  throw new Error(project.shared
    ? 'You cannot change this project. Its creator, its team, and the organization owners and admins can change it. You can add or remove its folders on this host.'
    : 'Solus cannot read this shared project now. Try again later.')
}

async function saveProject(call: PersonCall, catalog: ProjectCatalog, project: CatalogProject, input: UpdateInput): Promise<SavedProject> {
  const next = await nextProjectOf(call, catalog, project, input)
  const sharing = project.isShared || (input.share !== undefined && input.share !== 'only_me')
  const id = sharing ? await saveShared(call, catalog, project, next, input) : await saveLocal(call, project, next)
  return { id, rootsHere: next.roots.filter((root) => root.installationId === catalog.installationId) }
}

async function updateProject(call: PersonCall, input: UpdateInput, context: AgentToolContext) {
  const catalog = await readCatalog(call, context)
  const project = await projectNamed(catalog, input.project, context)
  const changed = PROJECT_KEYS.filter((key) => input[key] !== undefined)
  if (changed.length === 0 && !input.folder_settings) throw new Error('Give at least one change.')
  assertMayChange(project, input)
  const saved = changed.length > 0 ? await saveProject(call, catalog, project, input) : { id: project.id, rootsHere: rootsHere(project, catalog.installationId) }
  if (!input.folder_settings) return { id: saved.id, changed }
  try {
    return { id: saved.id, changed, folderSettings: await saveFolderSettings(call, saved.rootsHere, input.folder_settings) }
  } catch (error) {
    if (changed.length === 0) throw error
    throw new Error(`The project was saved, but not the folder settings: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

export const updateProjectAgentTool: AgentTool<typeof updateFields> = {
  name: 'update_project',
  description: 'Change a project (default: this session\'s): name, description, folders, repositories, shared setup (instructions, setup script, MCP servers, issue boards), sharing, or the .solus/config.json settings of one of its folders. Omitted fields keep their value. A shared project changes for everyone.',
  inputFields: updateFields,
  strictInput: true,
  requiresApproval: true,
  execute: (input, context) => asPerson('update_project', context, async (call) => ({ ok: true, format: 'json', text: JSON.stringify(await updateProject(call, input, context)) })),
}
