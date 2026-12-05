import { isSolusWorktreePath, type GitCheckout } from '@solus/contracts/types'
import { worktreeDisplayName } from '../../../lib/git-context'

export interface WorktreeMove {
  path?: string
  branch?: string
}

export function worktreeDividerName(
  move: WorktreeMove,
  checkout: GitCheckout | null,
): string {
  const originalName = move.branch ?? ''
  const worktreePath = checkout?.worktreePath
  if (!worktreePath) return originalName
  const matches = move.path
    ? move.path === worktreePath
    : !!originalName && isSolusWorktreePath(worktreePath)
      && worktreePath.endsWith(`/${originalName.replace(/\//g, '-')}`)
  if (!matches) return originalName
  return checkout.branch ? worktreeDisplayName(checkout.branch) : checkout.detachedHeadSha ?? 'detached HEAD'
}
