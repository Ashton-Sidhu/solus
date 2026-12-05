import type { AgentBackend } from '../agents/agent-backend'
import type { AgentId, BackendSession, BackgroundTask, BackgroundTaskKind, NormalizedEvent } from '@solus/contracts/types'

type SettledStatus = Extract<NormalizedEvent, { type: 'background_task_settled' }>['status']
type CommandWaitBackend = Pick<AgentBackend, 'setBackgroundCommandWaiting' | 'backgroundCommandsForWait'>

export interface TrackedTask {
  taskId: string
  threadId: string
  backendId: AgentId
  kind?: BackgroundTaskKind
  description?: string
  lineageToolUseId?: string
  awaitable: boolean
  awaited: boolean
}

export interface AwaitedTasksResult {
  matched: string[]
  unmatched: string[]
  running?: Array<{ id: string; command: string }>
}

export class BackgroundTasks {
  private readonly bySession = new Map<string, Map<string, TrackedTask>>()

  constructor(private readonly publish: (sessionId: string, event: NormalizedEvent) => void) {}

  start(sessionId: string, task: Omit<TrackedTask, 'awaited'>): void {
    let tasks = this.bySession.get(sessionId)
    const isFirst = !tasks?.size
    if (!tasks) this.bySession.set(sessionId, tasks = new Map())
    tasks.set(task.taskId, { ...task, awaited: tasks.get(task.taskId)?.awaited ?? false })
    if (isFirst) this.publish(sessionId, { type: 'background_work', running: true })
  }

  settle(sessionId: string, taskId: string, status: SettledStatus, reporter: 'provider' | 'host'): boolean {
    const tasks = this.bySession.get(sessionId)
    if (!tasks?.delete(taskId)) return false
    if (reporter === 'host') this.publish(sessionId, { type: 'background_task_settled', taskId, status })
    if (!tasks.size) {
      this.bySession.delete(sessionId)
      this.publish(sessionId, { type: 'background_work', running: false })
    }
    return true
  }

  markAwaited(sessionId: string, threadId: string | null, taskIds: readonly string[], waiting: boolean, backend?: CommandWaitBackend): AwaitedTasksResult {
    const result: AwaitedTasksResult = { matched: [], unmatched: [] }
    const tasks = this.bySession.get(sessionId)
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
      }
      result.matched.push(taskId)
    }
    if (backend?.backgroundCommandsForWait && result.unmatched.length && threadId) {
      result.running = backend.backgroundCommandsForWait(threadId)
    }
    return result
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
    return this.tasksOf(sessionId).flatMap(({ taskId, kind, description }) => (kind ? [{ taskId, kind, ...(description && { description }) }] : []))
  }

  taskForTool(sessionId: string, toolUseId: string): TrackedTask | undefined {
    return this.tasksOf(sessionId).find((task) => task.lineageToolUseId === toolUseId)
  }
}

export function hasOpenBackgroundQuery(session: BackendSession, tasks: BackgroundTasks): boolean {
  return session.status === 'background' || tasks.ofThread(session.sessionId, session.agentSessionId).length > 0
}
