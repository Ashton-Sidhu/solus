import { describe, expect, test } from 'bun:test'
import type { BackendSession, NormalizedEvent } from '@solus/contracts/types'
import { BackgroundTasks, hasOpenBackgroundQuery, type TrackedTask } from '@solus/server/execution/sessions/background-work'

const SESSION = 'session-1'

function owner() {
  const events: NormalizedEvent[] = []
  const tasks = new BackgroundTasks((sessionId, event) => {
    if (sessionId === SESSION) events.push(event)
  })
  return { tasks, events }
}

function task(taskId: string, extra: Partial<Omit<TrackedTask, 'awaited'>> = {}): Omit<TrackedTask, 'awaited'> {
  return { taskId, threadId: 'thread-1', backendId: 'codex', awaitable: false, ...extra }
}

const backgroundWork = (events: NormalizedEvent[]) =>
  events.flatMap((event) => (event.type === 'background_work' ? [event.running] : []))

describe('BackgroundTasks', () => {
  // WHY: the clients show the row from these two events alone. One `true` when
  // work begins and one `false` when the last task ends, from one sender, is
  // what keeps the row from staying after its work ended.
  test('tells the clients once when work begins and once when the last task ends', () => {
    const { tasks, events } = owner()
    tasks.start(SESSION, task('a'))
    tasks.start(SESSION, task('b'))
    expect(backgroundWork(events)).toEqual([true])

    expect(tasks.settle(SESSION, 'a', 'completed', 'provider')).toBe(true)
    expect(backgroundWork(events)).toEqual([true])
    expect(tasks.settle(SESSION, 'b', 'completed', 'provider')).toBe(true)
    expect(backgroundWork(events)).toEqual([true, false])
    expect(tasks.isRunning(SESSION)).toBe(false)
  })

  test('a provider settle sends nothing of its own; a host settle reports the task to the clients', () => {
    const { tasks, events } = owner()
    tasks.start(SESSION, task('a'))
    tasks.start(SESSION, task('b'))
    tasks.settle(SESSION, 'a', 'completed', 'provider')
    expect(events.filter((event) => event.type === 'background_task_settled')).toEqual([])

    tasks.settle(SESSION, 'b', 'killed', 'host')
    expect(events.filter((event) => event.type === 'background_task_settled')).toEqual([
      { type: 'background_task_settled', taskId: 'b', status: 'killed' },
    ])
  })

  test('a settle of a task that is not listed changes nothing and sends nothing', () => {
    const { tasks, events } = owner()
    tasks.start(SESSION, task('a'))
    events.length = 0
    expect(tasks.settle(SESSION, 'gone', 'killed', 'host')).toBe(false)
    expect(events).toEqual([])
    expect(tasks.ofThread(SESSION, 'thread-1')).toEqual(['a'])
  })

  test('only work that is not awaitable, or that the agent waits on, holds the thread', () => {
    const { tasks } = owner()
    tasks.start(SESSION, task('dev-server', { awaitable: true }))
    expect(tasks.holds(SESSION, 'thread-1')).toBe(false)
    expect(tasks.markAwaited(SESSION, 'thread-1', ['dev-server', 'gone'], true)).toEqual({ matched: ['dev-server'], unmatched: ['gone'] })
    expect(tasks.holds(SESSION, 'thread-1')).toBe(true)
    tasks.markAwaited(SESSION, 'thread-1', ['dev-server'], false)
    expect(tasks.holds(SESSION, 'thread-1')).toBe(false)

    tasks.start(SESSION, task('child', { kind: 'subagent' }))
    expect(tasks.holds(SESSION, 'thread-1')).toBe(true)
    // The work of another thread never holds this one.
    expect(tasks.holds(SESSION, 'thread-2')).toBe(false)
  })

  // WHY: after a provider handoff, the old provider's task is still in the
  // list. A prompt to the new provider must not go into the old query.
  test('a query is open only for work of its own thread', () => {
    const { tasks } = owner()
    tasks.start(SESSION, task('old-task', { threadId: 'old-thread', backendId: 'claude-code' }))
    const record: BackendSession = {
      sessionId: SESSION, agentSessionId: 'new-thread', backendId: 'codex', status: 'completed',
      pendingInputEvents: [], lastActivityAt: 0, promptCount: 1,
    }
    expect(hasOpenBackgroundQuery(record, tasks)).toBe(false)
    expect(hasOpenBackgroundQuery({ ...record, agentSessionId: 'old-thread' }, tasks)).toBe(true)
  })

  test('names a task by the tool call that started it, and lists only tasks it can name', () => {
    const { tasks } = owner()
    tasks.start(SESSION, task('agent-task', { kind: 'subagent', description: 'Audit', lineageToolUseId: 'tool-1' }))
    tasks.start(SESSION, task('unnamed'))
    expect(tasks.taskForTool(SESSION, 'tool-1')?.taskId).toBe('agent-task')
    expect(tasks.list(SESSION)).toEqual([{ taskId: 'agent-task', kind: 'subagent', description: 'Audit' }])
  })
})
