import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { HOST_ACTOR } from '../../admission/actor'
import type { RecordScope } from '../../admission/principal'
import { getDatabase } from '../../db/database'
import { resolveRepoRef } from '../../git/git-helpers'
import { createLogger } from '../../logger'
import { loadProjectConfig } from '../../project-config/project-config'
import { listFolders } from '../../project-config/projects-manifest'
import { resourceLinks } from '../links/schema'
import { isDeliveringPullRequestMergeWake, isPullRequestWatchedBySessions } from '../sessions/pull-request-watches'
import { scopeClause } from '../scope'
import { moveTask } from './task'
import { linkedPullRequestIsMerged, readTaskLinks, type PrLinkTarget } from './task-links'
import { taskSessions } from './task-sessions'
import { loadTask } from './task-store'

const log = createLogger('main', 'task-done-on-merge')

export interface MergedPullRequestCompletion {
  mergedAt: string
  isSessionBusy: (sessionId: string) => boolean
  isMerged?: (target: PrLinkTarget) => Promise<boolean>
}

const taskIdRowSchema = z.object({ issue_id: z.string() })

export async function completeTasksForMergedPullRequest(
  scope: RecordScope,
  repositoryScope: string,
  number: number,
  completion: MergedPullRequestCompletion,
): Promise<string[]> {
  const isMerged = completion.isMerged ?? linkedPullRequestIsMerged
  const db = getDatabase()
  const repository = repositoryScope.toLowerCase()
  const inScope = scopeClause(scope, sql`resource_links.organization_id`)
  const rows = taskIdRowSchema.array().parse(await db.all(sql`
    SELECT DISTINCT resource_links.source_id AS issue_id FROM ${resourceLinks}
    WHERE ${inScope} AND resource_links.source_kind = 'issue' AND (
      (resource_links.target_kind = 'pr' AND resource_links.target_key = ${String(number)} AND resource_links.target_scope = ${repository})
      OR (resource_links.target_kind = 'session' AND resource_links.relation = 'works-on' AND resource_links.status = 'active'
        AND EXISTS (
          SELECT 1 FROM ${resourceLinks} AS owned
          WHERE owned.source_kind = 'session' AND owned.source_id = resource_links.target_key AND owned.target_kind = 'pr'
            AND owned.relation = 'pull-request' AND owned.status = 'active'
            AND owned.repository = ${repository} AND owned.number = ${number}
        ))
    )
  `))

  const completed: string[] = []
  for (const { issue_id: taskId } of rows) {
    const task = await loadTask(taskId)
    if (!task || task.category === 'done') continue
    const working = ((await taskSessions(HOST_ACTOR, taskId, scope))[taskId] ?? []).filter((link) => link.role !== 'referenced')
    const sessionIds = working.map((link) => link.sessionId)
    if (sessionIds.some((id) => completion.isSessionBusy(id) || isDeliveringPullRequestMergeWake(id))) continue
    if (await isPullRequestWatchedBySessions(repository, number, sessionIds)) continue
    if (sessionIds.some((id) => completion.isSessionBusy(id) || isDeliveringPullRequestMergeWake(id))) continue
    if (await projectTurnedRuleOff(repository, working.flatMap((link) => link.checkoutPath && !link.executionServerId ? [link.checkoutPath] : []))) continue
    const others = (await readTaskLinks(db, HOST_ACTOR, taskId, scope)).flatMap((link) => {
      if (link.kind !== 'pr') return []
      const linkedNumber = Number(link.targetKey)
      if (!Number.isSafeInteger(linkedNumber) || linkedNumber <= 0) return []
      if (linkedNumber === number && link.targetScope === repository) return []
      return [{ projectScope: link.targetScope, number: linkedNumber }]
    })
    let allMerged = true
    for (const other of others) {
      if (await isMerged(other)) continue
      allMerged = false
      break
    }
    if (!allMerged) continue
    try {
      await moveTask(HOST_ACTOR, taskId, { category: 'done' })
      completed.push(taskId)
    } catch (error) {
      log.warn('task_done_on_merge_failed', { taskId, repository, number, mergedAt: completion.mergedAt, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return completed
}

async function projectTurnedRuleOff(repository: string, checkoutPaths: readonly string[]): Promise<boolean> {
  const listed = (await listFolders()).map((project) => project.path)
  for (const root of new Set([...checkoutPaths.map(worktreeProjectRoot), ...listed])) {
    if ((await loadProjectConfig(root))?.taskDoneOnMerge !== false) continue
    const origin = await resolveRepoRef(root).catch(() => null)
    if (origin && `${origin.host}/${origin.owner}/${origin.repo}`.toLowerCase() === repository) return true
  }
  return false
}
