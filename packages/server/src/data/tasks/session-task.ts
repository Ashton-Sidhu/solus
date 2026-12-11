import type { Issue } from '@solus/contracts/task-types'
import { createLogger } from '../../logger'
import { cachedTask, moveTask } from './task'
import { linkTaskSession } from './task-attachments'
import { assertTaskKey, readTask } from './task-store'
import type { Actor } from '../../admission/actor'

const log = createLogger('main', 'session-task')

interface PrepareSessionTaskInput {
  existingAgentSessionId?: string | null
  issueId: string
  sessionId?: string
}

export async function prepareSessionTask(actor: Actor, organizationId: string, input: PrepareSessionTaskInput): Promise<Issue | null> {
  if (input.existingAgentSessionId) return null
  assertTaskKey(input.issueId)
  let task = await cachedTask(actor, input.issueId).catch((error) => {
    log.warn('session_task_unreadable', { taskId: input.issueId, error: error instanceof Error ? error.message : String(error) })
    return null
  })
  if (input.sessionId) await linkTaskSession(organizationId, input.issueId, input.sessionId, 'working')
  if (task?.category === 'open') {
    task = await moveTask(actor, input.issueId, { category: 'active' }).catch(async (error) => {
      log.warn('session_task_start_move_failed', { taskId: input.issueId, error: error instanceof Error ? error.message : String(error) })
      return readTask(actor, input.issueId)
    })
  }
  return task
}
