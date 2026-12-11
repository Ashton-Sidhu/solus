import type { IssueList } from '@solus/contracts/task-types'
import { getDatabase } from '../../db/database'
import { readTaskPrLinks } from './task-links'
import type { Actor } from '../../admission/actor'
import { listTasks } from './task-store'
import { taskSessions } from './task-sessions'

export async function readTaskSidebarSnapshot(actor: Actor, taskIds?: readonly string[]): Promise<IssueList> {
  return {
    tasks: await listTasks(actor, taskIds),
    sessionsByTask: await taskSessions(actor, taskIds),
    prLinkListsByTask: await readTaskPrLinks(getDatabase(), actor, taskIds),
  }
}
