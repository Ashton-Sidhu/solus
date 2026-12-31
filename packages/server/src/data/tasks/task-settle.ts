import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { HOST_ACTOR } from '../../admission/actor'
import { resourceLinks } from '../links/schema'
import { changeSessionsAutomatically } from '../sessions/session-settlement'
import { issues } from './schema'
import { taskSessions } from './task-sessions'
import { database, type TaskCategoryChange } from './task-store'

export async function settleTaskSessions(changes: readonly TaskCategoryChange[]): Promise<void> {
  for (const change of changes) {
    const wasFinished = change.from === 'done'
    const isFinished = change.to === 'done'
    if (wasFinished === isFinished) continue
    const working = ((await taskSessions(HOST_ACTOR, change.taskId))[change.taskId] ?? [])
      .filter((link) => link.role !== 'referenced')
      .map((link) => link.sessionId)
    if (!isFinished) {
      await changeSessionsAutomatically(working, { kind: 'reopen-finished-task' })
      continue
    }
    const finished: string[] = []
    for (const sessionId of working) if (!(await heldByUnfinishedTask(sessionId, change.taskId))) finished.push(sessionId)
    await changeSessionsAutomatically(finished, { kind: 'settle', by: 'issue' })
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
