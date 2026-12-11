import { appendFile, mkdir, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { createLogger } from '../../logger'
import { linkTaskSession } from '../../data/tasks/task-attachments'
import { workingTaskOfSession } from '../../data/tasks/task-sessions'
import { readTask } from '../../data/tasks/task-store'
import { formatTaskContext } from '../../data/tasks/task-context'
import { ANY_ORGANIZATION, LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { attributionOf, type Actor } from '../../admission/actor'
import { hostAttribution } from '../../data/stored-attribution'
import { clearForeignTaskSnapshot, setForeignTaskSnapshot } from '../../data/tasks/foreign-tasks'
import { outboxOwnerOf } from '../../sync/outbox/outbox-store'
import type { IssueSnapshot } from '@solus/contracts/task-types'
import type { AgentId, PromptOptions, SessionRunInput } from '@solus/contracts/types'
import { solusDir } from '../../platform/paths'
import type { SessionRunRequest } from '../session-runtime'

const log = createLogger('SessionRuntime', 'run-task-context.ts')

const IS_DEV_MODE = Boolean(process.env.ELECTRON_RENDERER_URL)

const NEW_SESSION_PROMPTS_CSV = join(solusDir(), 'new-session-prompts.csv')

const NEW_SESSION_PROMPTS_CSV_HEADER = 'input_prompt,model,agent_provider,reasoning_level\n'

function csvCell(value: string | null | undefined): string {
  const text = value ?? ''
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export async function taskOfTurn(
  actor: Actor,
  run: SessionRunRequest,
): Promise<{ id: string; title?: string } | null> {
  const { options } = run
  if (options.taskSnapshot) {
    const task = options.taskSnapshot.details.task
    return { id: task.id, title: task.title }
  }
  if (options.issueId) {
    return titledTask(actor, options.issueId)
  }
  try {
    const link = await workingTaskOfSession(ANY_ORGANIZATION, run.sessionId)
    return link ? await titledTask(actor, link.issueId) : null
  } catch {
    return null
  }
}

async function titledTask(actor: Actor, taskId: string): Promise<{ id: string; title?: string }> {
  const task = await readTask(actor, taskId).catch(() => null)
  return task ? { id: taskId, title: task.title } : { id: taskId }
}

export async function linkPreparedTask(run: SessionRunRequest, sessionId: string): Promise<void> {
  const taskId = run.options.issueId
  if (!taskId) return
  if (run.options.taskSnapshot) return
  try {
    await linkTaskSession(LOCAL_ORGANIZATION_ID, taskId, sessionId, 'working', {
      startedBy: run.actor ? attributionOf(run.actor) : hostAttribution(),
    })
  } catch (err) {
    log.error('task_session_link_failed', { taskId, sessionId, error: String(err) })
  }
}

export async function taskSystemContext(
  actor: Actor,
  taskId: string,
  shipped: IssueSnapshot | null,
  sessionId: string,
): Promise<string> {
  if (shipped && shipped.details.task.id === taskId) {
    await setForeignTaskSnapshot(sessionId, shipped, await outboxOwnerOf(actor, sessionId))
    return formatTaskContext(shipped.details.task)
  }
  clearForeignTaskSnapshot(sessionId)
  try {
    const task = await readTask(actor, taskId)
    if (!task) throw new Error('this host has no copy of the task')
    return formatTaskContext(task)
  } catch (err) {
    log.warn('task_context_injection_failed', { taskId, sessionId, shippedSnapshot: !!shipped, error: String(err) })
    return formatTaskContext({ id: taskId })
  }
}

export async function logNewSessionPrompt(input: SessionRunInput, options: PromptOptions, provider: AgentId): Promise<void> {
  if (!IS_DEV_MODE) return

  try {
    const row = [
      options.displayPrompt ?? options.prompt,
      input.model,
      provider,
      input.reasoningEffort,
    ].map(csvCell).join(',')

    await mkdir(dirname(NEW_SESSION_PROMPTS_CSV), { recursive: true })
    let prefix = ''
    try {
      const existing = await stat(NEW_SESSION_PROMPTS_CSV)
      if (existing.size === 0) prefix = NEW_SESSION_PROMPTS_CSV_HEADER
    } catch {
      prefix = NEW_SESSION_PROMPTS_CSV_HEADER
    }
    await appendFile(NEW_SESSION_PROMPTS_CSV, `${prefix}${row}\n`, 'utf8')
  } catch (err) {
    log.warn('new_session_prompt_csv_failed', { error: String(err) })
  }
}
