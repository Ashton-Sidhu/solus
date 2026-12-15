import { isChat } from '@solus/contracts/chat'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { isSolusWorktreePath } from '@solus/contracts/types'

export function sessionCheckoutDetail(input: {
  cwd: string | null
  worktreePath?: string | null
  pendingWorktree?: boolean
  isRepository?: boolean
}) {
  if (input.pendingWorktree) return { kind: 'pending', path: null, name: null } as const
  const path = input.worktreePath || input.cwd
  if (!path?.trim() || path === '~' || isChat(path)) return null
  const kind = input.worktreePath || (input.isRepository !== false && isSolusWorktreePath(path))
    ? 'worktree'
    : input.isRepository ? 'checkout' : 'folder'
  return { kind, path, name: hostPathBaseName(path) || path } as const
}
