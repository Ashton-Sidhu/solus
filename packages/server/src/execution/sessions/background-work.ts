import type { AgentBackend } from '../agents/agent-backend'
import type { AgentId, BackendSession, BackgroundTask, BackgroundTaskKind, NormalizedEvent } from '@solus/contracts/types'

type SettledStatus = Extract<NormalizedEvent, { type: 'background_task_settled' }>['status']
type CommandWaitBackend = Pick<AgentBackend, 'setBackgroundCommandWaiting' | 'backgroundCommandsForWait'>

/** One background task: work an agent started that runs after its turn. */
export interface TrackedTask {
  taskId: string
  /** The provider thread that owns the task. */
  threadId: string
  backendId: AgentId
  kind?: BackgroundTaskKind
  description?: string
  /** The tool call that a Stop on its card names, for a sub-agent or a workflow. */
  lineageToolUseId?: string
  /** Holds the session only while the agent waits on it: a Claude shell or Monitor, a Codex command. */
  awaitable: boolean
  /** The agent waits on it (`background_wait`). */
  awaited: boolean
}

export interface AwaitedTasksResult {
  matched: string[]
  unmatched: string[]
  running?: Array<{ id: string; command: string }>
}

/**
 * The background tasks of each Solus session, across its runs and provider
 * threads (docs/plans/background-tasks-owner.md). A run record can be replaced
 * or deleted without effect on them. This is the one sender of
 * `background_work`: `true` when a session's list gets its first task, `false`
 * when its last task settles.
 */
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

  /**
   * A task leaves the list. The host is the reporter when no provider event
   * will tell the clients (its process exited, its thread was released, Stop
   * found it missing): then this sends `background_task_settled` too. False
   * when the task was not in the list: nothing changes and nothing is sent.
   */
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

  /** Mark or unmark the tasks the agent of a thread waits on. An id that is
   *  not in flight comes back unmatched and changes nothing. */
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
      // Commands are announced as background tasks only when the turn ends.
      // A command from an older turn already has state to update here.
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

  /** Background work runs: the clients show the row. */
  isRunning(sessionId: string): boolean {
    return !!this.bySession.get(sessionId)?.size
  }

  /**
   * The thread's work holds the session in 'background' (docs/background-work.md).
   * A sub-agent holds. A shell or Monitor is as often a dev server or its
   * watchdog as a wait, and only the agent knows which: it holds only while the
   * agent marks it as awaited with `background_wait`. Codex commands hold by
   * default; waiting=false explicitly leaves them running.
   */
  holds(sessionId: string, threadId: string | null | undefined): boolean {
    return this.tasksOf(sessionId).some((task) => task.threadId === threadId && (!task.awaitable || task.awaited))
  }

  tasksOf(sessionId: string): TrackedTask[] {
    return [...this.bySession.get(sessionId)?.values() ?? []]
  }

  ofThread(sessionId: string, threadId: string | null | undefined): string[] {
    return threadId ? this.tasksOf(sessionId).filter((task) => task.threadId === threadId).map((task) => task.taskId) : []
  }

  /** What each running task is, for a client that joins. */
  list(sessionId: string): BackgroundTask[] {
    return this.tasksOf(sessionId).flatMap(({ taskId, kind, description }) => (kind ? [{ taskId, kind, ...(description && { description }) }] : []))
  }

  taskForTool(sessionId: string, toolUseId: string): TrackedTask | undefined {
    return this.tasksOf(sessionId).find((task) => task.lineageToolUseId === toolUseId)
  }
}

/** The provider query of the record's thread is still open for background
 *  work, held or not: a new prompt goes into it, and Stop on the session
 *  cancels it. */
export function hasOpenBackgroundQuery(session: BackendSession, tasks: BackgroundTasks): boolean {
  return session.status === 'background' || tasks.ofThread(session.sessionId, session.agentSessionId).length > 0
}
