import { realpath } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { HOST_ACTOR } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { readWorktreeCleanupProtection, sessionFoldersNamed } from '../../data/sessions/worktree-cleanup-protection'
import { membersOf } from '../../files/project-members'
import { sweepManagedWorktrees, WORKTREE_CLEANUP_GRACE_MS, WORKTREE_CLEANUP_INTERVAL_MS } from '../../git/managed-worktrees'
import { listTaskFolders } from '../../git/task-folder-store'
import { getHostConfig } from '../../host/settings'
import { createLogger } from '../../logger'
import { isInsideRoot } from '../../paths'
import { listFolders } from '../../project-config/projects-manifest'
import { withHostScope } from '../seats/acting-identity'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('main', 'managed-worktree-cleanup')

async function directoriesInside(folder: string, directories: ReadonlySet<string>, realPaths: Map<string, string>): Promise<Set<string>> {
  const unknown = [folder, ...directories].filter((directory) => !realPaths.has(directory))
  await Promise.all(unknown.map(async (directory) => {
    const real = await realpath(directory).catch(() => null)
    if (real) realPaths.set(directory, real)
  }))
  const real = realPaths.get(folder) ?? resolve(folder)
  return new Set([...directories].filter((directory) => isInsideRoot(folder, directory) || isInsideRoot(real, realPaths.get(directory) ?? directory)))
}

export function startManagedWorktreeCleanup(runtime: SessionRuntime, terminalFolders: () => string[], hasKnownStanding: () => boolean): () => Promise<void> {
  let pending: Promise<void> | undefined
  let stopped = false
  const enabled = () => !stopped && getHostConfig().config.worktreeCleanupEnabled === true && hasKnownStanding()
  const checkoutMayChange = () => runtime.hasWorkForUpdate()
    || runtime.workspaceMoves.size > 0 || runtime.admittingTurns.size > 0 || runtime.sessionCheckouts.worktreeMoves.size > 0
  const timer = setInterval(() => {
    if (pending || !enabled()) return
    const since = Date.now() - WORKTREE_CLEANUP_GRACE_MS
    const realPaths = new Map<string, string>()
    pending = withHostScope(() => sweepManagedWorktrees({
      enabled,
      taskFolders: listTaskFolders,
      projectPaths: async () => {
        const projects = await projectsFor(HOST_ACTOR).list()
        const members = (await Promise.all(projects.map((project) => membersOf(project, getHostId())))).flat()
        const folders = await listFolders()
        return [...new Set([...folders, ...members.filter((member) => member.state === 'git' && !member.submodule)].map(({ path }) => path))]
      },
      async isProtected(folder, ownerSessionId) {
        if (checkoutMayChange()) return true
        const sessions = await readWorktreeCleanupProtection(since, ownerSessionId)
        const checkoutPaths = runtime.sessionCheckouts.sessionCheckoutPaths
        const terminals = terminalFolders()
        const directories = new Set([...terminals, ...checkoutPaths.values(), ...sessions.flatMap((session) => session.directories)])
        const inside = await directoriesInside(folder, directories, realPaths)
        if (checkoutMayChange()) return true
        if (terminals.some((directory) => inside.has(directory))) return true
        const isLive = (sessionId: string) => runtime.statuses.isSessionBusy(sessionId)
          || runtime.statuses.isStoppingProviderRun(sessionId)
          || runtime.watchers.watches.has(sessionId)
        if (ownerSessionId && isLive(ownerSessionId)) return true
        for (const [sessionId, directory] of checkoutPaths) {
          if (isLive(sessionId) && (!directories.has(directory) || inside.has(directory))) return true
        }
        if (ownerSessionId && !sessions.some(({ sessionId, directories }) => sessionId === ownerSessionId && directories.some((directory) => inside.has(directory)))) return true
        return sessions.some(({ sessionId, isProtected, directories }) =>
          isProtected && (sessionId === ownerSessionId || directories.some((directory) => inside.has(directory))))
      },
      async noteReclaimed(folder, names) {
        const sessions = await sessionFoldersNamed(basename(folder))
        const inside = await directoriesInside(folder, new Set(sessions.map(({ cwd }) => cwd)), realPaths)
        for (const { sessionId, cwd } of sessions) {
          if (inside.has(cwd)) await runtime.recordActivity({ kind: 'session', id: sessionId }, null, { kind: 'worktree_space_reclaimed', folders: names })
        }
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
