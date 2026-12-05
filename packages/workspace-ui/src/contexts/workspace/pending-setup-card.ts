import { pendingWorktreeSetupCard } from '@solus/contracts/setup-card'
import type { Session } from '@solus/contracts/types'
import { mergeRemoteDispatchProgress } from '../../lib/remote-dispatch-card'
import { checkoutGit, pendingClone, worktreeBaseBranch } from './run-location'

export function showPendingWorktreeSetup(session: Session): void {
  const baseBranch = worktreeBaseBranch(session.run)
  if (!baseBranch || checkoutGit(session.run)?.worktreePath || pendingClone(session.run)) return
  session.statusCard = mergeRemoteDispatchProgress(session.statusCard, pendingWorktreeSetupCard(session.id, baseBranch))
}
