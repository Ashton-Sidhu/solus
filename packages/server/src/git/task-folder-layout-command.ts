import { hostPathKey } from '@solus/contracts/host-path'
import { runOneAtATime } from '../lib/concurrency'
import { createLogger } from '../logger'
import { runAsync } from './exec'


const log = createLogger('TaskFolders', 'task-folder-layout-command.ts')

const LAYOUT_COMMAND_TIMEOUT_MS = 10 * 60_000

export interface LayoutCommandRun {
  command: string
  workingMember: string
  root: string
  primaryPath: string
  branch: string
  baseBranch: string | null
  repositories: readonly string[]
  signal?: AbortSignal
}

export function runLayoutCommand(run: LayoutCommandRun): Promise<void> {
  return runOneAtATime(`worktree-layout:${hostPathKey(run.workingMember)}`, async () => {
    const [shell, ...shellArgs] = process.platform === 'win32' ? ['cmd.exe', '/d', '/s', '/c'] : ['sh', '-c']
    log.info('task_folder_layout_command_started', { root: run.root, workingMember: run.workingMember })
    try {
      await runAsync(shell, [...shellArgs, run.command], run.workingMember, {
        signal: run.signal,
        timeout: LAYOUT_COMMAND_TIMEOUT_MS,
        env: {
          SOLUS_CODEBASE_ROOT: run.workingMember,
          SOLUS_WORKTREE_ROOT: run.root,
          SOLUS_WORKTREE_PRIMARY_PATH: run.primaryPath,
          SOLUS_WORKTREE_BRANCH: run.branch,
          SOLUS_WORKTREE_BASE: run.baseBranch ?? '',
          SOLUS_WORKTREE_REPOSITORIES: run.repositories.join('\n'),
          GIT_DIR: undefined,
          GIT_WORK_TREE: undefined,
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.warn('task_folder_layout_command_failed', { root: run.root, workingMember: run.workingMember, error: message })
      throw new Error(`The worktree layout command of ${run.workingMember} failed: ${message.trim().split('\n').slice(-5).join('\n')}`, { cause: error })
    }
  })
}
