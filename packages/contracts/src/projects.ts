
import { z } from 'zod'
import { projectBadgeSchema } from './project-badge'
import { projectDetailsSchema, type ProjectDetails } from './shared-projects'

export const PROJECT_ROOTS_MAX = 128
export const PROJECT_ROOTS_MIN = 1
export const CONTAINER_REPOSITORIES_MIN = 2
export const PROJECT_WORKTREE_DEFAULT_MAX = 8

export const projectRootSchema = z.object({
  hostId: z.string().min(1).max(200),
  path: z.string().min(1).max(4096),
  name: z.string().max(200),
  container: z.literal(true).optional(),
  repositoryKey: z.string().min(1).max(512).optional(),
}).strict()
export type ProjectRoot = z.infer<typeof projectRootSchema>

export const projectSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  roots: z.array(projectRootSchema),
  updatedAt: z.number().int().nonnegative(),
  deletedAt: z.number().int().nonnegative().nullable(),
  badge: projectBadgeSchema.optional(),
  details: projectDetailsSchema.optional(),
}).strict()
export type Project = z.infer<typeof projectSchema>

export function hasEnoughFolders(project: { roots: readonly ProjectRoot[]; details?: ProjectDetails | undefined }): boolean {
  return project.roots.length >= PROJECT_ROOTS_MIN || (project.details?.repositories?.length ?? 0) > 0
}

export function isContainerScan(scan: Pick<ProjectFolderScan, 'state' | 'members'>): boolean {
  return scan.state === 'plain' && scan.members.filter((member) => member.discovered && member.state === 'git').length >= CONTAINER_REPOSITORIES_MIN
}

export const projectListOptionsSchema = z.object({
  includeDeleted: z.boolean().optional(),
}).strict()
export type ProjectListOptions = z.infer<typeof projectListOptionsSchema>

export const PROJECT_NAMING_MODES = ['generated', 'folders'] as const
export const projectNamingSchema = z.enum(PROJECT_NAMING_MODES)
export type ProjectNaming = z.infer<typeof projectNamingSchema>
export const DEFAULT_PROJECT_NAMING: ProjectNaming = 'generated'

export const PROJECT_GENERATED_NAME_MAX = 32

export function plainProjectName(folderNames: readonly string[]): string {
  const [first = '', ...others] = folderNames
  if (others.length === 0) return first
  let prefix = first
  for (const name of others) {
    let length = 0
    while (length < prefix.length && length < name.length && prefix.charAt(length).toLowerCase() === name.charAt(length).toLowerCase()) length++
    prefix = prefix.slice(0, length)
  }
  prefix = prefix.replace(/[^\p{L}\p{N}]+$/u, '')
  return prefix.length >= 3 ? prefix : `${first} +${others.length}`
}

export function validGeneratedProjectName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ')
  if (!name || name.length > PROJECT_GENERATED_NAME_MAX) return null
  const words = name.split(' ')
  if (words.length > 3 || words.some((word) => !/^[\p{L}\p{N}]+$/u.test(word))) return null
  return name
}

export type MemberFolderState = 'git' | 'plain' | 'missing'

export interface ProjectMemberFolder {
  path: string
  name: string
  state: MemberFolderState
  repositoryKey: string | null
  rootPath: string
  discovered: boolean
  hasCommit: boolean
  submodule: boolean
}

export interface ProjectFolderSuggestion {
  path: string
  name: string
}

export interface ProjectRootSuggestion extends ProjectFolderSuggestion {
  rootPath: string
}

export interface ProjectMemberFoldersRead {
  members: ProjectMemberFolder[]
  suggestions: ProjectRootSuggestion[]
}

export interface ProjectFolderScan {
  path: string
  state: MemberFolderState
  members: ProjectMemberFolder[]
  suggestions: ProjectFolderSuggestion[]
  outsideSharedRoot?: string
}

export const sessionFolderSourceSchema = z.enum(['codebase', 'attached', 'created', 'observed'])
export type SessionFolderSource = z.infer<typeof sessionFolderSourceSchema>

export const sessionAttachedFolderSchema = z.object({
  path: z.string().min(1).max(4096),
  source: sessionFolderSourceSchema,
  byName: z.boolean().optional(),
}).strict()
export type SessionAttachedFolder = z.infer<typeof sessionAttachedFolderSchema>

export interface SessionFolder {
  path: string
  name: string
  state: 'git' | 'plain'
  repositoryPath: string
  source: SessionFolderSource
  granted: boolean
}

export const TASK_FOLDER_ROOT_NAME = 'solus-task-folders'

export interface TaskFolderRepository {
  repositoryPath: string
  worktreePath: string
  name: string
}

export interface TaskFolder {
  root: string
  anchor: string
  primaryPath: string
  primaryRepositoryPath: string
  primaryIsWorktree: boolean
  branch: string
  repositories: TaskFolderRepository[]
}

const TASK_FOLDER_IN_PATH = new RegExp(`(?:^|[\\\\/])${TASK_FOLDER_ROOT_NAME}[\\\\/][^\\\\/]+-[0-9a-f]{8}(?=[\\\\/]|$)`)

export function taskFolderRootOf(path: string | null | undefined): string | null {
  if (!path) return null
  const match = TASK_FOLDER_IN_PATH.exec(path)
  return match ? path.slice(0, match.index + match[0].length) : null
}

export function isTaskFolderPath(path: string | null | undefined): boolean {
  return taskFolderRootOf(path) !== null
}
