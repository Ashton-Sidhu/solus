import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { resourceLinks } from '../links/schema'
import { SessionShelf } from '../sessions/session-states'
import { issues } from './schema'
import { taskSessions } from './task-sessions'
import { database, type TaskCategoryChange } from './task-store'

export async function settleTaskSessions(changes: readonly TaskCategoryChange[]): Promise<void> {
  for (const change of changes) {
    const wasFinished = change.from === 'done'
    const isFinished = change.to === 'done'
    if (wasFinished === isFinished) continue
    const working = ((await taskSessions(ANY_ORGANIZATION, change.taskId))[change.taskId] ?? [])
      .filter((link) => link.role !== 'referenced')
      .map((link) => link.sessionId)
    for (const sessionId of working) {
      if (!isFinished) await new SessionShelf(sessionId).reopenFromTask()
      else if (!(await heldByUnfinishedTask(sessionId, change.taskId))) await new SessionShelf(sessionId).settle('issue')
    }
  }
}

async function heldByUnfinishedTask(sessionId: string, finishedTaskId: string): Promise<boolean> {
  const row = z.object({ issue_id: z.string() }).nullish().parse(await database().get(sql`
    SELECT resource_links.source_id AS issue_id FROM ${resourceLinks}
    LEFT JOIN ${issues} ON issues.id = resource_links.source_id
    WHERE resource_links.source_kind = 'issue' AND resource_links.target_kind = 'session' AND resource_links.target_key = ${sessionId}
      AND resource_links.relation = 'works-on' AND resource_links.status = 'active'
      AND resource_links.source_id <> ${finishedTaskId} AND (issues.id IS NULL OR issues.category <> 'done')
    LIMIT 1
  `))
  return !!row
}
