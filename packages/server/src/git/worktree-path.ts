import { statSync } from 'fs'
import path from 'path'
import { SOLUS_WORKTREE_DIR } from '@solus/contracts/types'

export function worktreePathFor(projectPath: string, slug: string): string {
  const gitDir = path.join(projectPath, '.git')
  if (!statSync(gitDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(
      `Cannot place a worktree for ${projectPath}: ${gitDir} is not a directory. Resolve the main repository root first.`,
    )
  }
  return path.join(projectPath, SOLUS_WORKTREE_DIR, slug)
}
