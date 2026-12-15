import { sessionCheckoutDetail } from '@solus/client-core/session-checkout'
import type { CloneCheckout } from '@solus/contracts/types'
import type { SessionEnvironment } from '../../../contexts/git/session-environment.store.svelte'

export function projectRow(folderName: string, projectName?: string) {
  return {
    label: projectName || folderName,
    tooltip: projectName ? `Project ${projectName} · Works in ${folderName}` : undefined,
  }
}

const CHECKOUT_LABELS = {
  worktree: 'Worktree',
  pending: 'New worktree',
  checkout: 'Local checkout',
  folder: 'Folder',
}

export function checkoutRow(env: SessionEnvironment, clone: CloneCheckout | null) {
  const detail = sessionCheckoutDetail(clone ? {
    cwd: null,
    worktreePath: clone.start.kind === 'worktree' ? clone.start.path : null,
    pendingWorktree: clone.start.kind === 'new-worktree',
  } : {
    cwd: env.cwd,
    worktreePath: env.worktreePath,
    pendingWorktree: env.pending,
    isRepository: env.checkout || env.repoRoot ? true : env.status === null ? false : undefined,
  })
  return detail && { ...detail, label: CHECKOUT_LABELS[detail.kind] }
}
