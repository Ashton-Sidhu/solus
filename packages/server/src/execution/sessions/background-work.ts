import type { AgentBackend } from '../agents/agent-backend'
import type { AgentId, BackendSession, BackgroundTask, BackgroundTaskKind, NormalizedEvent } from '@solus/contracts/types'

type SettledStatus = Extract<NormalizedEvent, { type: 'background_task_settled' }>['status']
type CommandWaitBackend = Pick<AgentBackend, 'setBackgroundCommandWaiting' | 'backgroundCommandsForWait'>

export interface TrackedTask {
  taskId: string
  threadId: string
  backendId: AgentId
  personKey?: string
  kind?: BackgroundTaskKind
  description?: string
  lineageToolUseId?: string
  awaitable: boolean
  awaited: boolean
  needsUserActionAt?: number
  byService?: boolean
}

export interface AwaitedTasksResult {
  matched: string[]
  unmatched: string[]
  running?: Array<{ id: string; command: string }>
}

export class BackgroundTasks {
  private readonly bySession = new Map<string, Map<string, TrackedTask>>()

  constructor(
    private readonly publish: (sessionId: string, event: NormalizedEvent) => void,
    private readonly userActionChanged: (sessionId: string) => void = () => {},
  ) {}

  start(sessionId: string, task: Omit<TrackedTask, 'awaited' | 'needsUserActionAt'>): void {
    let tasks = this.bySession.get(sessionId)
    const isFirst = !tasks?.size
    if (!tasks) this.bySession.set(sessionId, tasks = new Map())
    const known = tasks.get(task.taskId)
    tasks.set(task.taskId, {
      ...task,
      personKey: known?.personKey ?? task.personKey,
      ...(known?.byService && { byService: true }),
      awaited: known?.awaited ?? false,
      ...(known?.needsUserActionAt !== undefined && { needsUserActionAt: known.needsUserActionAt }),
    })
    if (isFirst) this.publish(sessionId, { type: 'background_work', running: true })
  }

  settle(sessionId: string, taskId: string, status: SettledStatus, reporter: 'provider' | 'host'): boolean {
    const tasks = this.bySession.get(sessionId)
    const task = tasks?.get(taskId)
    if (!tasks || !task) return false
    tasks.delete(taskId)
    if (reporter === 'host') this.publish(sessionId, { type: 'background_task_settled', taskId, status })
    if (!tasks.size) {
      this.bySession.delete(sessionId)
      this.publish(sessionId, { type: 'background_work', running: false })
    }
    if (task.needsUserActionAt !== undefined) this.userActionChanged(sessionId)
    return true
  }

  markAwaited(sessionId: string, threadId: string | null, taskIds: readonly string[], waiting: boolean, backend?: CommandWaitBackend, needsUserAction = false): AwaitedTasksResult {
    const result: AwaitedTasksResult = { matched: [], unmatched: [] }
    const tasks = this.bySession.get(sessionId)
    let userActionMoved = false
    const setCommandWaiting = threadId && backend?.setBackgroundCommandWaiting?.bind(backend, threadId)
    for (const taskId of new Set(taskIds)) {
      const commandId = setCommandWaiting
        ? setCommandWaiting(taskId, waiting)
        : tasks?.has(taskId) ? taskId : null
      if (!commandId) {
        result.unmatched.push(taskId)
        continue
      }
      const task = tasks?.get(commandId)
      if (task) {
        if (setCommandWaiting) task.awaitable = true
        task.awaited = waiting
        if (markUserAction(task, needsUserAction)) {
          userActionMoved = true
          this.publish(sessionId, { type: 'background_task_action', taskId: task.taskId, needsUserAction: task.needsUserActionAt !== undefined })
        }
      }
      result.matched.push(taskId)
    }
    if (userActionMoved) this.userActionChanged(sessionId)
    if (backend?.backgroundCommandsForWait && result.unmatched.length && threadId) {
      result.running = backend.backgroundCommandsForWait(threadId)
    }
    return result
  }

  userAction(sessionId: string): TrackedTask | undefined {
    let newest: TrackedTask | undefined
    for (const task of this.bySession.get(sessionId)?.values() ?? []) {
      if ((task.needsUserActionAt ?? -1) >= (newest?.needsUserActionAt ?? 0)) newest = task
    }
    return newest
  }

  isRunning(sessionId: string): boolean {
    return !!this.bySession.get(sessionId)?.size
  }

  holds(sessionId: string, threadId: string | null | undefined): boolean {
    return this.tasksOf(sessionId).some((task) => task.threadId === threadId && (!task.awaitable || task.awaited))
  }

  tasksOf(sessionId: string): TrackedTask[] {
    return [...this.bySession.get(sessionId)?.values() ?? []]
  }

  ofThread(sessionId: string, threadId: string | null | undefined): string[] {
    return threadId ? this.tasksOf(sessionId).filter((task) => task.threadId === threadId).map((task) => task.taskId) : []
  }

  list(sessionId: string): BackgroundTask[] {
    return this.tasksOf(sessionId).flatMap(({ taskId, kind, description, needsUserActionAt }) => kind ? [{
      taskId, kind, ...(description && { description }), ...(needsUserActionAt !== undefined && { needsUserAction: true }),
    }] : [])
  }

  taskForTool(sessionId: string, toolUseId: string): TrackedTask | undefined {
    return this.tasksOf(sessionId).find((task) => task.lineageToolUseId === toolUseId)
  }
}

function markUserAction(task: TrackedTask, needsUserAction: boolean): boolean {
  if (task.awaited && needsUserAction && task.backendId === 'claude-code') {
    task.needsUserActionAt = Date.now()
    return true
  }
  if (task.needsUserActionAt === undefined) return false
  delete task.needsUserActionAt
  return true
}

export function hasOpenBackgroundQuery(session: BackendSession, tasks: BackgroundTasks): boolean {
  return session.status === 'background' || tasks.ofThread(session.sessionId, session.agentSessionId).length > 0
}
