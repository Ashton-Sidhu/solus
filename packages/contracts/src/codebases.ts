
import { z } from 'zod'
import { codebaseBadgeSchema } from './codebase-badge'
import { codebaseProjectSchema, type CodebaseProject } from './shared-projects'

export const CODEBASE_ROOTS_MAX = 128
export const CODEBASE_ROOTS_MIN = 1
export const CONTAINER_REPOSITORIES_MIN = 2
export const CODEBASE_WORKTREE_DEFAULT_MAX = 8

export const codebaseRootSchema = z.object({
  installationId: z.string().min(1).max(200),
  path: z.string().min(1).max(4096),
  name: z.string().max(200),
  container: z.literal(true).optional(),
  repositoryKey: z.string().min(1).max(512).optional(),
}).strict()
export type CodebaseRoot = z.infer<typeof codebaseRootSchema>

export const codebaseSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  roots: z.array(codebaseRootSchema),
  updatedAt: z.number().int().nonnegative(),
  deletedAt: z.number().int().nonnegative().nullable(),
  badge: codebaseBadgeSchema.optional(),
  project: codebaseProjectSchema.optional(),
}).strict()
export type Codebase = z.infer<typeof codebaseSchema>

export function hasEnoughFolders(codebase: { roots: readonly CodebaseRoot[]; project?: CodebaseProject | undefined }): boolean {
  return codebase.roots.length >= CODEBASE_ROOTS_MIN || (codebase.project?.repositories?.length ?? 0) > 0
}

export function isContainerScan(scan: Pick<CodebaseFolderScan, 'state' | 'members'>): boolean {
  return scan.state === 'plain' && scan.members.filter((member) => member.discovered && member.state === 'git').length >= CONTAINER_REPOSITORIES_MIN
}

export const codebaseListOptionsSchema = z.object({
  includeDeleted: z.boolean().optional(),
}).strict()
export type CodebaseListOptions = z.infer<typeof codebaseListOptionsSchema>

export const CODEBASE_NAMING_MODES = ['generated', 'folders'] as const
export const codebaseNamingSchema = z.enum(CODEBASE_NAMING_MODES)
export type CodebaseNaming = z.infer<typeof codebaseNamingSchema>
export const DEFAULT_CODEBASE_NAMING: CodebaseNaming = 'generated'

export const CODEBASE_GENERATED_NAME_MAX = 32

export function plainCodebaseName(folderNames: readonly string[]): string {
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

export function validGeneratedCodebaseName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ')
  if (!name || name.length > CODEBASE_GENERATED_NAME_MAX) return null
  const words = name.split(' ')
  if (words.length > 3 || words.some((word) => !/^[\p{L}\p{N}]+$/u.test(word))) return null
  return name
}

export type CodebaseMemberState = 'git' | 'plain' | 'missing'

export interface CodebaseMember {
  path: string
  name: string
  state: CodebaseMemberState
  repositoryKey: string | null
  rootPath: string
  discovered: boolean
  hasCommit: boolean
  submodule: boolean
}

export interface CodebaseFolderSuggestion {
  path: string
  name: string
}

export interface CodebaseRootSuggestion extends CodebaseFolderSuggestion {
  rootPath: string
}

export interface CodebaseMembersRead {
  members: CodebaseMember[]
  suggestions: CodebaseRootSuggestion[]
}

export interface CodebaseFolderScan {
  path: string
  state: CodebaseMemberState
  members: CodebaseMember[]
  suggestions: CodebaseFolderSuggestion[]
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
