import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import type { ProjectConfig } from '@solus/contracts/types'
import { worktreeBranchNamingSchema } from '@solus/contracts/worktree-branch-naming'
import { MAX_DEVICE_RUN_PROFILES, deviceRunProfileSchema } from '@solus/contracts/device-types'
import { codebaseNamingSchema, isTaskFolderPath } from '@solus/contracts/codebases'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { git, gitOutputPath } from '../git/exec'


const PROJECT_CONFIG_DIR = '.solus'
const PROJECT_CONFIG_FILE = 'config.json'

const rootByCwd = new Map<string, string>()

const projectConfigInputSchema = z.object({
  serverUrls: z.array(z.string().max(2048).url().refine((raw) => {
    const url = new URL(raw)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && ['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]'].includes(url.hostname)
  }, 'Use a local HTTP or HTTPS URL without credentials.')).max(16).optional(),
  taskDoneOnMerge: z.boolean().optional(),
  worktreeBranchNaming: worktreeBranchNamingSchema.optional().catch(undefined),
  codebaseNaming: codebaseNamingSchema.optional().catch(undefined),
  deviceRuns: z.array(deviceRunProfileSchema).max(MAX_DEVICE_RUN_PROFILES).optional().catch(undefined),
  ignoreRepositories: z.array(z.string().min(1).max(4096)).max(512).optional().catch(undefined),
  worktreeLayout: z.object({
    create: z.string().trim().min(1).max(4096),
    remove: z.string().trim().min(1).max(4096).optional(),
  }).optional().catch(undefined),
})

type ProjectConfigInput = z.infer<typeof projectConfigInputSchema>

export function resolveProjectRoot(cwd: string): string {
  const cached = rootByCwd.get(cwd)
  if (cached) return cached
  let root: string
  try {
    const checkoutRoot = gitOutputPath(cwd, git(['rev-parse', '--show-toplevel'], cwd, { timeout: 5_000 }))
    root = isTaskFolderPath(checkoutRoot) ? repositoryOfWorktree(checkoutRoot) : worktreeProjectRoot(checkoutRoot)
  } catch {
    root = cwd
  }
  rootByCwd.set(cwd, root)
  return root
}

function repositoryOfWorktree(checkoutRoot: string): string {
  const sharedGitDirectory = gitOutputPath(checkoutRoot, git(['rev-parse', '--git-common-dir'], checkoutRoot, { timeout: 5_000 }))
  return basename(sharedGitDirectory) === '.git' ? dirname(sharedGitDirectory) : checkoutRoot
}

export function resolveProjectKey(cwd: string): string {
  return createHash('sha256').update(resolveProjectRoot(cwd)).digest('hex')
}

export function projectConfigPath(cwd: string): string {
  return join(resolveProjectRoot(cwd), PROJECT_CONFIG_DIR, PROJECT_CONFIG_FILE)
}

function normalizeConfig(raw: ProjectConfigInput): ProjectConfig {
  const config: ProjectConfig = { version: 1 }
  if (raw.taskDoneOnMerge !== undefined) {
    config.taskDoneOnMerge = raw.taskDoneOnMerge
  }
  if (raw.worktreeBranchNaming !== undefined) {
    config.worktreeBranchNaming = raw.worktreeBranchNaming
  }
  if (raw.codebaseNaming !== undefined) config.codebaseNaming = raw.codebaseNaming
  if (raw.serverUrls) config.serverUrls = [...new Set(raw.serverUrls)]
  if (raw.deviceRuns?.length) config.deviceRuns = raw.deviceRuns
  if (raw.ignoreRepositories?.length) config.ignoreRepositories = [...new Set(raw.ignoreRepositories)]
  if (raw.worktreeLayout) config.worktreeLayout = raw.worktreeLayout
  return config
}

function parseConfig(text: string): ProjectConfig | null {
  try {
    const result = projectConfigInputSchema.safeParse(JSON.parse(text))
    return result.success ? normalizeConfig(result.data) : null
  } catch {
    return null
  }
}

export async function loadProjectConfig(cwd: string): Promise<ProjectConfig | null> {
  const path = projectConfigPath(cwd)
  return existsSync(path) ? parseConfig(readFileSync(path, 'utf-8')) : null
}

export async function readIgnoredRepositories(folder: string): Promise<string[]> {
  return (await readFolderConfig(folder))?.ignoreRepositories ?? []
}

export async function readWorktreeLayout(folder: string): Promise<NonNullable<ProjectConfig['worktreeLayout']> | null> {
  return (await readFolderConfig(folder))?.worktreeLayout ?? null
}

async function readFolderConfig(folder: string): Promise<ProjectConfig | null> {
  const text = await readFile(join(folder, PROJECT_CONFIG_DIR, PROJECT_CONFIG_FILE), 'utf-8').catch(() => null)
  return text === null ? null : parseConfig(text)
}

export async function saveProjectConfig(cwd: string, config: ProjectConfig): Promise<ProjectConfig> {
  const normalized = normalizeConfig(projectConfigInputSchema.parse(config))
  writeConfigFile(projectConfigPath(cwd), normalized)
  return normalized
}

function writeConfigFile(path: string, config: ProjectConfig): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`)
}
