import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import { HOST_ACTOR } from '../admission/actor'
import { ANY_ORGANIZATION } from '../admission/principal'
import { sessionIdOfThread } from '../data/sessions/session-lineage'
import { readSessionPullRequestInterests } from '../data/sessions/session-pull-requests'
import { settledSessionIds } from '../data/sessions/session-lifecycle'
import { recentBranchSessions } from '../data/tasks/host-records'
import type { PrLinkInterest } from '../data/tasks/task-links'
import { taskSessions } from '../data/tasks/task-sessions'
import { finishedTaskIds } from '../data/tasks/task-store'
import { projectRootOfPath } from '../git/task-folder-store'
import { hasSessionTurnChanges } from '../git/session-snapshots'



export interface LiveCheckout {
  organizationId?: string
  projectScope: string
  branch: string
  sessionId: string
}

export interface LiveTaskSessions {
  checkouts: LiveCheckout[]
  sessionIds: Set<string>
}

export async function liveTaskSessions(): Promise<LiveTaskSessions> {
  const sessions = await taskSessions(HOST_ACTOR)
  const finished = await finishedTaskIds(Object.keys(sessions))
  const checkouts: LiveCheckout[] = []
  const sessionIds = new Set<string>()
  for (const [taskId, attempts] of Object.entries(sessions)) {
    if (finished.has(taskId)) continue
    for (const attempt of attempts) {
      if (attempt.role === 'referenced') continue
      sessionIds.add(attempt.sessionId)
      if (attempt.checkoutPath && attempt.branch && !attempt.executionServerId) {
        checkouts.push({ projectScope: projectRootOfPath(attempt.checkoutPath), branch: attempt.branch, sessionId: attempt.sessionId })
      }
    }
  }
  return { checkouts, sessionIds }
}

export interface SessionFolderCheckout {
  sessionId: string
  path: string
  repositoryPath: string
  branch: string | null
}

const changedRepositories = new Set<string>()

function sessionChangedRepository(sessionId: string, repositoryPath: string): boolean {
  const key = `${sessionId}\0${repositoryPath}`
  if (changedRepositories.has(key)) return true
  if (!hasSessionTurnChanges(repositoryPath, sessionId)) return false
  changedRepositories.add(key)
  return true
}

export function sessionFolderCheckouts(
  folders: readonly SessionFolderCheckout[],
  hasTurnChanges: (sessionId: string, repositoryPath: string) => boolean = sessionChangedRepository,
): LiveCheckout[] {
  return folders.flatMap(({ sessionId, path, repositoryPath, branch }) => {
    if (!branch) return []
    const isOwnWorktree = path !== repositoryPath
    return isOwnWorktree || hasTurnChanges(sessionId, repositoryPath) ? [{ projectScope: repositoryPath, branch, sessionId }] : []
  })
}

export async function liveCheckouts(now: number, ofLiveTasks: LiveTaskSessions, ofSessionFolders: readonly LiveCheckout[] = []): Promise<LiveCheckout[]> {
  const checkouts = [...ofLiveTasks.checkouts]
  const seen = new Set(checkouts.map((checkout) => `${checkout.sessionId}\0${checkout.branch}`))
  const recent = recentBranchSessions(now - SESSION_LIST_IDLE_MS)
    .map((indexed) => ({ ...indexed, sessionId: sessionIdOfThread(indexed.sessionId) }))
  const settled = await settledSessionIds([...recent, ...ofSessionFolders].map((checkout) => checkout.sessionId))
  for (const { sessionId, branch, projectScope } of recent) {
    if (settled.has(sessionId) || seen.has(`${sessionId}\0${branch}`)) continue
    seen.add(`${sessionId}\0${branch}`)
    checkouts.push({ projectScope, branch, sessionId })
  }
  const seenInScope = new Set(checkouts.map((checkout) => `${checkout.sessionId}\0${checkout.branch}\0${checkout.projectScope}`))
  for (const checkout of ofSessionFolders) {
    const key = `${checkout.sessionId}\0${checkout.branch}\0${checkout.projectScope}`
    if (settled.has(checkout.sessionId) || seenInScope.has(key)) continue
    seenInScope.add(key)
    checkouts.push(checkout)
  }
  return checkouts
}

export async function sessionLinkInterests(ofLiveTask: Set<string>): Promise<PrLinkInterest[]> {
  const links = await readSessionPullRequestInterests(ANY_ORGANIZATION)
  const settled = await settledSessionIds([...new Set(links.map((link) => link.sessionId))])
  return links.map((link) => ({
    organizationId: link.organizationId,
    projectScope: link.repository,
    number: link.number,
    isActive: ofLiveTask.has(link.sessionId) || !settled.has(link.sessionId),
    state: link.state,
    updatedAt: link.updatedAt,
  }))
}
