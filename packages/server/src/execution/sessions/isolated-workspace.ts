import { resolve } from 'node:path'
import { isContainer } from '../../files/codebase-members'
import { runAsync } from '../../git/exec'
import { resolveRepoRoot } from '../../git/git-helpers'
import { getHeadCommit } from '../../git/worktree-manager'
import { resolveHomePath } from '../../platform/paths'
import { holdsTooMuch } from './session-codebase-formation'

export interface IsolatedWorkspace {
  cwd: string
  worktreeBaseBranch: string
  worktreeSiblingBaseBranch?: string | null
}

export async function planIsolatedWorkspace(folderPath: string, baseBranch: string | undefined): Promise<IsolatedWorkspace | { error: string }> {
  const cwd = resolveHomePath(folderPath)
  const [root, commit] = await Promise.all([resolveRepoRoot(cwd), getHeadCommit(cwd)])
  if (root && commit) {
    const workspace: IsolatedWorkspace = { cwd: resolveHomePath(root), worktreeBaseBranch: baseBranch ?? commit }
    if (baseBranch) return workspace
    workspace.worktreeSiblingBaseBranch = null
    const ref = await runAsync('git', ['symbolic-ref', '--quiet', 'HEAD'], cwd).catch(() => null)
    if (!ref?.startsWith('refs/heads/')) return workspace
    const branchCommit = await runAsync('git', ['rev-parse', '--verify', ref], resolveHomePath(root)).catch(() => null)
    if (branchCommit === commit) workspace.worktreeSiblingBaseBranch = ref.slice('refs/heads/'.length)
    return workspace
  }
  const folder = resolve(cwd)
  if (root || await holdsTooMuch(folder) || !await isContainer(folder)) {
    return { error: 'An isolated session needs a Git repository with a commit or a folder that contains multiple repositories.' }
  }
  return { cwd: resolveHomePath(folder), worktreeBaseBranch: baseBranch ?? 'HEAD' }
}
