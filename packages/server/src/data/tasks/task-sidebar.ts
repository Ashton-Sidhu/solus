import type { IssueList } from '@solus/contracts/task-types'
import { getDatabase } from '../../db/database'
import { readTaskPrLinks } from './task-links'
import { listTasks, type TaskReader } from './task-store'
import { taskSessions } from './task-sessions'

export async function readTaskSidebarSnapshot(reader: TaskReader, taskIds?: readonly string[]): Promise<IssueList> {
  return {
    tasks: await listTasks(reader, taskIds),
    sessionsByTask: await taskSessions(reader.scope, taskIds),
    prLinkListsByTask: await readTaskPrLinks(getDatabase(), reader.scope, taskIds),
  }
}
