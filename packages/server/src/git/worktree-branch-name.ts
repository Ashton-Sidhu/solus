import {
  slugifyBranchTitle,
  worktreeBranchNamingSchema,
  worktreeBranchTemplate,
  type WorktreeBranchNamer,
  type WorktreeBranchNaming,
} from '@solus/contracts/worktree-branch-naming'
import { DEFAULT_EXECUTION_PREFERENCES } from '@solus/contracts/settings'
import { loadProjectConfig } from '../project-config/project-config'
import { runAsync } from './exec'

export async function resolveWorktreeBranchNamer(cwd: string, personal: WorktreeBranchNaming | undefined): Promise<WorktreeBranchNamer> {
  const naming = (await loadProjectConfig(cwd))?.worktreeBranchNaming ?? personal ?? DEFAULT_EXECUTION_PREFERENCES.worktreeBranchNaming
  return namerFor(cwd, naming)
}

async function namerFor(cwd: string, naming: WorktreeBranchNaming): Promise<WorktreeBranchNamer> {
  if (!worktreeBranchTemplate(naming).includes('{user}')) return { naming, user: null }
  const name = await runAsync('git', ['config', 'user.name'], cwd).catch(() => '')
  return { naming, user: slugifyBranchTitle(name) || null }
}

const namingConfigKey = (branch: string) => `branch.${branch}.solusNaming`

export async function captureWorktreeBranchNaming(cwd: string, branch: string, naming: WorktreeBranchNaming): Promise<void> {
  await runAsync('git', ['config', namingConfigKey(branch), JSON.stringify(naming)], cwd)
}

export async function capturedWorktreeBranchNamer(cwd: string, branch: string): Promise<WorktreeBranchNamer | null> {
  const stored = await runAsync('git', ['config', '--get', namingConfigKey(branch)], cwd).catch(() => '')
  if (!stored) return null
  let decoded: unknown
  try { decoded = JSON.parse(stored) } catch { return null }
  const parsed = worktreeBranchNamingSchema.safeParse(decoded)
  return parsed.success ? namerFor(cwd, parsed.data) : null
}
