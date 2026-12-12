import { z } from 'zod'
import { apiDatetimeSchema, apiCompleteListSchema, apiVersionSchema } from './api-fields'
import { projectBadgeSchema } from './project-badge'
import { MAX_ISSUE_SOURCES, issueSourceSchema } from './task-sources'

export const PROJECT_DESCRIPTION_MAX = 2_000
export const PROJECT_INSTRUCTIONS_MAX = 32 * 1024
export const PROJECT_SETUP_SCRIPT_MAX = 16 * 1024
export const PROJECT_MCP_SERVERS_MAX = 32
export const PROJECT_REPOSITORIES_MAX = 128
export const PINNED_PROJECTS_MAX = 500

const projectIdSchema = z.string().min(1).max(200)
const mcpServerNameSchema = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/)
const variableNameSchema = z.string().min(1).max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/)

export const projectMcpServerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('url'),
    name: mcpServerNameSchema,
    url: z.url().max(2048),
    variables: z.array(variableNameSchema).max(32),
  }).strict(),
  z.object({
    kind: z.literal('command'),
    name: mcpServerNameSchema,
    command: z.string().min(1).max(1024),
    args: z.array(z.string().max(1024)).max(64),
    variables: z.array(variableNameSchema).max(32),
  }).strict(),
])
export type ProjectMcpServer = z.infer<typeof projectMcpServerSchema>

export const projectSetupSchema = z.object({
  instructions: z.string().max(PROJECT_INSTRUCTIONS_MAX),
  setupScript: z.string().max(PROJECT_SETUP_SCRIPT_MAX),
  mcpServers: z.array(projectMcpServerSchema).max(PROJECT_MCP_SERVERS_MAX),
  taskSources: z.array(issueSourceSchema).max(MAX_ISSUE_SOURCES),
}).strict()
export type ProjectSetup = z.infer<typeof projectSetupSchema>

export const EMPTY_PROJECT_SETUP: ProjectSetup = { instructions: '', setupScript: '', mcpServers: [], taskSources: [] }

export function hasProjectSetup(setup: ProjectSetup | undefined): setup is ProjectSetup {
  return !!setup && (!!setup.instructions.trim() || !!setup.setupScript.trim() || setup.mcpServers.length > 0 || setup.taskSources.length > 0)
}

export const projectRepositorySchema = z.object({
  repositoryKey: z.string().min(1).max(512),
  name: z.string().min(1).max(200),
  defaultBranch: z.string().min(1).max(255).nullable(),
}).strict()
export type ProjectRepository = z.infer<typeof projectRepositorySchema>

export const projectDetailsSchema = z.object({
  sharedProjectId: projectIdSchema.optional(),
  repositories: z.array(projectRepositorySchema).max(PROJECT_REPOSITORIES_MAX).optional(),
  description: z.string().max(PROJECT_DESCRIPTION_MAX).optional(),
  setup: projectSetupSchema.optional(),
}).strict()
export type ProjectDetails = z.infer<typeof projectDetailsSchema>

export const PROJECT_VISIBILITIES = ['private', 'team', 'organization'] as const
export const projectVisibilitySchema = z.enum(PROJECT_VISIBILITIES)
export type ProjectVisibility = z.infer<typeof projectVisibilitySchema>

export const sharedProjectDraftSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(PROJECT_DESCRIPTION_MAX),
  visibility: projectVisibilitySchema,
  teamId: z.string().min(1).max(200).nullable(),
  badge: projectBadgeSchema.optional(),
  repositories: z.array(projectRepositorySchema).max(PROJECT_REPOSITORIES_MAX),
  setup: projectSetupSchema,
}).strict().refine((draft) => (draft.visibility === 'team') === (draft.teamId !== null), { message: 'A project shared with a team names that team, and only then.' })
export type SharedProjectDraft = z.infer<typeof sharedProjectDraftSchema>

export const sharedProjectSchema = z.object({
  id: projectIdSchema,
  organizationId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  description: z.string().max(PROJECT_DESCRIPTION_MAX),
  visibility: projectVisibilitySchema,
  teamId: z.string().min(1).max(200).nullable(),
  createdBy: z.string().min(1).max(200),
  createdByName: z.string().max(200).nullable(),
  badge: projectBadgeSchema.optional(),
  repositories: z.array(projectRepositorySchema).max(PROJECT_REPOSITORIES_MAX),
  setup: projectSetupSchema,
  version: apiVersionSchema,
  updatedAt: apiDatetimeSchema,
  canEdit: z.boolean(),
}).strict()
export type SharedProject = z.infer<typeof sharedProjectSchema>

export function sharedDraftOf(project: SharedProject): SharedProjectDraft {
  const draft: SharedProjectDraft = {
    name: project.name,
    description: project.description,
    visibility: project.visibility,
    teamId: project.teamId,
    repositories: project.repositories.map((repository) => ({ ...repository })),
    setup: structuredClone(project.setup),
  }
  if (project.badge) draft.badge = structuredClone(project.badge)
  return draft
}

export const sharedProjectListSchema = apiCompleteListSchema(sharedProjectSchema)
export type SharedProjectList = z.infer<typeof sharedProjectListSchema>

export interface ProjectTeam {
  id: string
  name: string
  isMember: boolean
}

export interface SharedProjectDirectory {
  organizationId: string | null
  projects: SharedProject[]
  teams: ProjectTeam[]
  readAt: number | null
  error: string | null
}

export type SharedProjectSaveResult =
  | { kind: 'saved'; project: SharedProject }
  | { kind: 'conflict'; current: SharedProject }

export const SHARED_PROJECT_CONFLICT_TEXT = 'A different person changed this project first. Your change was not saved.'

export const projectSetUpRequestSchema = z.object({
  projectId: z.string().min(1).max(200).optional(),
  sharedProjectId: projectIdSchema.optional(),
  folders: z.array(z.object({ repositoryKey: z.string().min(1).max(512), path: z.string().min(1).max(4096) }).strict()).max(PROJECT_REPOSITORIES_MAX).optional(),
}).strict().refine((request) => (request.projectId === undefined) !== (request.sharedProjectId === undefined), { message: 'Name one project or one shared project.' })
export type ProjectSetUpRequest = z.infer<typeof projectSetUpRequestSchema>

export type ProjectSetUpRowState = 'done' | 'skipped' | 'warning' | 'error'

export interface ProjectSetUpRow {
  repositoryKey: string
  name: string
  state: ProjectSetUpRowState
  path: string | null
  message: string | null
}

export interface ProjectSetUpResult {
  projectId: string
  rows: ProjectSetUpRow[]
  script: { state: 'done' | 'warning' | 'skipped'; output: string } | null
}

export type ProjectHereState =
  | { kind: 'ready'; total: number }
  | { kind: 'partial'; here: number; total: number }
  | { kind: 'not-set-up'; total: number }

export function projectHereState(repositoryKeys: readonly string[], rootRepositoryKeysHere: readonly string[]): ProjectHereState {
  const keys = [...new Set(repositoryKeys.map((key) => key.toLowerCase()))]
  const here = new Set(rootRepositoryKeysHere.map((key) => key.toLowerCase()))
  const found = keys.filter((key) => here.has(key)).length
  if (found === keys.length) return { kind: 'ready', total: keys.length }
  if (found === 0) return { kind: 'not-set-up', total: keys.length }
  return { kind: 'partial', here: found, total: keys.length }
}

export function projectHereText(state: ProjectHereState, hostName: string): string {
  if (state.kind === 'ready') return state.total === 1 ? `On ${hostName}` : `All ${state.total} on ${hostName}`
  if (state.kind === 'partial') return `${state.here} of ${state.total} on ${hostName}`
  return `Not set up on ${hostName}`
}
