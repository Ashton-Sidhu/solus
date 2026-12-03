import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { HOST_ACTOR } from '../../admission/actor'
import { getInstallationId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { readWorktreeCleanupProtection } from '../../data/sessions/worktree-cleanup-protection'
import { membersOf } from '../../files/codebase-members'
import { sweepManagedWorktrees, WORKTREE_CLEANUP_GRACE_MS, WORKTREE_CLEANUP_INTERVAL_MS } from '../../git/managed-worktrees'
import { listTaskFolders } from '../../git/task-folder-store'
import { getHostConfig } from '../../host/settings'
import { createLogger } from '../../logger'
import { isInsideRoot } from '../../paths'
import { listProjects } from '../../project-config/projects-manifest'
import { withHostScope } from '../seats/acting-identity'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('main', 'managed-worktree-cleanup')

function physicalPath(directory: string): string {
  try { return realpathSync(directory) } catch { return resolve(directory) }
}

export function startManagedWorktreeCleanup(runtime: SessionRuntime, hasKnownStanding: () => boolean): () => Promise<void> {
  let pending: Promise<void> | undefined
  let stopped = false
  const enabled = () => !stopped && getHostConfig().config.worktreeCleanupEnabled === true && hasKnownStanding()
  // Wait while a turn or a checkout move could change which folders are in use.
  const checkoutMayChange = () => runtime.hasWorkForUpdate()
    || runtime.workspaceMoves.size > 0 || runtime.admittingTurns.size > 0 || runtime.sessionCheckouts.worktreeMoves.size > 0
  const timer = setInterval(() => {
    if (pending || !enabled()) return
    const since = Date.now() - WORKTREE_CLEANUP_GRACE_MS
    pending = withHostScope(() => sweepManagedWorktrees({
      enabled,
      taskFolders: listTaskFolders,
      projectPaths: async () => {
        const codebases = await codebasesFor(HOST_ACTOR).list()
        const members = (await Promise.all(codebases.map((codebase) => membersOf(codebase, getInstallationId())))).flat()
        const projects = await listProjects()
        return [...new Set([...projects, ...members.filter((member) => member.state === 'git' && !member.submodule)].map(({ path }) => path))]
      },
      async isProtected(folder, ownerSessionId) {
        if (checkoutMayChange()) return true
        const sessions = await readWorktreeCleanupProtection(since, ownerSessionId)
        if (checkoutMayChange()) return true
        const isLive = (sessionId: string) => runtime.statuses.isSessionBusy(sessionId)
          || runtime.statuses.isStoppingProviderRun(sessionId)
          || runtime.watchers.watches.has(sessionId)
        if (ownerSessionId && isLive(ownerSessionId)) return true
        const real = physicalPath(folder)
        const inside = (directory: string) => isInsideRoot(folder, directory) || isInsideRoot(real, physicalPath(directory))
        for (const [sessionId, directory] of runtime.sessionCheckouts.sessionCheckoutPaths) {
          if (isLive(sessionId) && inside(directory)) return true
        }
        if (ownerSessionId && !sessions.some(({ sessionId, directories }) => sessionId === ownerSessionId && directories.some(inside))) return true
        return sessions.some(({ sessionId, isProtected, directories }) =>
          isProtected && (sessionId === ownerSessionId || directories.some(inside)))
      },
    })).catch((error) => log.warn('managed_worktree_sweep_failed', { error: String(error) }))
      .finally(() => { pending = undefined })
  }, WORKTREE_CLEANUP_INTERVAL_MS)
  timer.unref()
  return async () => {
    stopped = true
    clearInterval(timer)
    await pending
  }
}
