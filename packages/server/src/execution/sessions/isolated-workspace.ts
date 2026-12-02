import { resolve } from 'node:path'
import { isContainer } from '../../files/codebase-members'
import { runAsync } from '../../git/exec'
import { resolveRepoRoot } from '../../git/git-helpers'
import { getHeadCommit } from '../../git/worktree-manager'
import { resolveHomePath } from '../../platform/paths'
import { holdsTooMuch } from './session-codebase-formation'

/** Where an isolated session starts: the folder, and the branches its worktrees come from. */
export interface IsolatedWorkspace {
  cwd: string
  worktreeBaseBranch: string
  /** The branch at the source commit for the other repositories; null gives each its default. */
  worktreeSiblingBaseBranch?: string | null
}

/**
 * Plans the workspace of a session that gets its own checkout, on the host
 * that runs the session: only that host can read the Git state of `cwd`
 * (docs/plans/session-exchanges-on-session-host.md decision 7). In a
 * repository, the worktree comes from `baseBranch`, or from the commit that is
 * checked out; the other repositories of the work then follow the branch that
 * is checked out. A folder that holds repositories gets a task folder.
 */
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
  // HEAD requests worktree setup. A plain member's worktrees use their own defaults.
  return { cwd: resolveHomePath(folder), worktreeBaseBranch: baseBranch ?? 'HEAD' }
}
