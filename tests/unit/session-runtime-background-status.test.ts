import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { HOST_ACTOR } from '@solus/server/admission/actor'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { AgentBackend, PermissionResponder, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunRequest, AgentRunSessionState } from '@solus/server/execution/agents/agent-runner'
import type { AgentId, AgentMetadata, IpcContext, NormalizedEvent, SessionRunInput } from '@solus/contracts/types'

mock.module('node:sqlite', () => ({ DatabaseSync }))

type SessionRuntimeModule = typeof import('@solus/server/execution/session-runtime')
type MetricsDbModule = typeof import('@solus/server/data/insights/metrics-db')
type DbModule = typeof import('@solus/server/db')

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let sessionRuntimeModule: SessionRuntimeModule
let metricsDb: MetricsDbModule
let db: DbModule

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-control-plane-background-status-'))
  process.env.SOLUS_DATA_DIR = dataDir
  sessionRuntimeModule = await import('@solus/server/execution/session-runtime')
  metricsDb = await import('@solus/server/data/insights/metrics-db')
  db = await import('@solus/server/db')
})

afterEach(() => {
  mock.restore()
  metricsDb.closeMetricsDb()
  db.closeDb()
})

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

class Permissions implements PermissionResponder {
  getPendingInfo(): undefined { return undefined }
  respondToPermission(): boolean { return false }
  respondToQuestion(): boolean { return false }
  clearPendingForSession(): void {}
  setCurrentSessionId(): void {}
}

const THREAD_ID = 'thread-background'

/** One Claude query that stays open, as the SDK keeps it while a background
 *  task runs: every later prompt must arrive through `steerSession`. */
class Backend extends EventEmitter implements AgentBackend {
  readonly metadata: AgentMetadata

  constructor(readonly id: AgentId = 'claude-code', readonly threadId = THREAD_ID) {
    super()
    this.metadata = { id, label: id, models: [], defaultModel: 'claude-test' }
  }
  readonly permissions = new Permissions()
  readonly handles = new Map<string, RunHandle>()
  starts = 0
  steered: string[] = []
  cancelled: string[] = []
  stoppedTasks: string[] = []

  startRun(_request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    let resolve!: () => void
    let reject!: (error: Error) => void
    const handle: RunHandle = {
      agentSessionId: this.threadId,
      sessionId: sessionState?.sessionId,
      persistence: 'session',
      startedAt: Date.now(),
      toolCallCount: 0,
      sawPermissionRequest: false,
      permissionDenials: [],
      abortController: new AbortController(),
      runPromise: new Promise<void>((res, rej) => { resolve = res; reject = rej }),
      _resolveRun: resolve,
      _rejectRun: reject,
    }
    this.starts++
    this.handles.set(this.threadId, handle)
    queueMicrotask(() => this.init())
    return handle
  }

  init(): void {
    this.emit('normalized', this.threadId, {
      type: 'session_init', sessionId: this.threadId, model: 'claude-test', skills: [],
    } satisfies NormalizedEvent)
  }

  startTask(taskId: string, awaitable?: boolean): void {
    this.emit('normalized', this.threadId, { type: 'background_task_started', taskId, awaitable } satisfies NormalizedEvent)
  }

  settleTask(taskId: string): void {
    this.emit('normalized', this.threadId, { type: 'background_task_settled', taskId, status: 'completed' } satisfies NormalizedEvent)
  }

  result(): void {
    this.emit('normalized', this.threadId, {
      type: 'task_complete', result: 'done', costUsd: 0, durationMs: 1, numTurns: 1, usage: {}, sessionId: this.threadId,
    } satisfies NormalizedEvent)
  }

  getSessionHandle(sessionId: string): RunHandle | undefined { return this.handles.get(sessionId) }
  getPendingHandles(): RunHandle[] { return [] }
  cancelSession(sessionId: string): boolean {
    this.cancelled.push(sessionId)
    return this.handles.has(sessionId)
  }
  async stopBackgroundTask(sessionId: string, taskId: string): Promise<boolean | 'missing'> {
    this.stoppedTasks.push(taskId)
    return this.handles.has(sessionId)
  }
  isSessionRunning(sessionId: string): boolean { return this.handles.has(sessionId) }
  async steerSession(sessionId: string, options: { prompt: string }): Promise<RunHandle | null> {
    this.steered.push(options.prompt)
    return this.handles.get(sessionId) ?? null
  }
  loadHistory(): Promise<never[]> { return Promise.resolve([]) }
  loadSessionSkills(): Promise<never[]> { return Promise.resolve([]) }
  getEnrichedError() { return { message: 'failed', isError: true, stderrTail: [] } }
}

const SESSION_ID = 'solus-background-status'

function input(): SessionRunInput {
  return {
    provider: 'claude-code', agentSessionId: null, forked: false, workingDirectory: process.cwd(), projectPath: process.cwd(),
    gitContext: null, worktreeBaseBranch: null, contextWindow: null,
    model: 'claude-test', preferredModel: 'claude-test', reasoningEffort: 'medium', fastMode: false,
    permissionMode: 'supervised', rateLimitBehavior: 'ask', extraInstructions: '',
  }
}

/** Queued settlements are published on a microtask. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

/** A turn that started a background task (a `wrangler tail`, a dev server) and
 *  then ended its turn while that task still runs. A sub-agent by default; an
 *  `awaitable` task is a Claude shell or Monitor, and `awaited` marks it as the
 *  agent's `background_wait` does. */
async function endTurnWithTaskRunning(task: { awaitable?: boolean; awaited?: boolean } = {}) {
  const backend = new Backend()
  const plane = new sessionRuntimeModule.SessionRuntime(new Map([['claude-code', backend]]))
  plane.on('error', () => {})
  const events: NormalizedEvent[] = []
  plane.on('event', (_sessionId: string, event: NormalizedEvent, to?: { only?: string }) => { if (!to?.only) events.push(event) })

  const lifecycle = await plane.runTurn({
    target: { kind: 'new-session' }, sessionId: SESSION_ID, input: input(), tools: [],
    options: { prompt: 'tail the logs', promptSource: 'typed' },
  })
  lifecycle.done.catch(() => {})
  await lifecycle.agentSessionId
  await flush()

  backend.startTask('tail', task.awaitable)
  if (task.awaited) plane.backgroundTasks.markAwaited(SESSION_ID, THREAD_ID, ['tail'], true)
  backend.result()
  await flush()
  return { backend, plane, events }
}

const statuses = (events: NormalizedEvent[]) =>
  events.flatMap((event) => (event.type === 'status_change' ? [event.status] : []))
const settlements = (events: NormalizedEvent[]) =>
  events.flatMap((event) => (event.type === 'turn_settled' ? [event] : []))

describe.serial('SessionRuntime background status', () => {
  test('a turn that ends with a background task running releases the session but does not settle', async () => {
    const { plane, events } = await endTurnWithTaskRunning()
    try {
      expect(statuses(events).at(-1)).toBe('background')
      // WHY: a settlement is what clients mark unread and notify on. Background
      // work often starts mid-task and the agent resumes when it settles, so a
      // "finished" notification here announced work that had not finished.
      expect(settlements(events)).toEqual([])
      expect(plane.statuses.isSessionBusy(SESSION_ID)).toBe(false)
    } finally {
      plane.shutdown()
    }
  })

  test('a prompt sent in background goes into the open query, never a second run', async () => {
    const { backend, plane } = await endTurnWithTaskRunning()
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'session', sessionId: SESSION_ID }, sessionId: SESSION_ID, input: input(), tools: [],
        // Even an explicit queue: the turn is over, so nothing would drain it.
        options: { prompt: 'what did the tail show?', promptSource: 'typed', delivery: 'queue' },
      })
      expect(lifecycle.disposition).toBe('steered')
      expect(backend.steered).toEqual(['what did the tail show?'])
      expect(backend.starts).toBe(1)
    } finally {
      plane.shutdown()
    }
  })

  test('the agent turn that follows a background turn settles once, as completed', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning()
    try {
      // The SDK resumes the agent in the same query when the task settles.
      backend.settleTask('tail')
      backend.init()
      backend.result()
      await flush()

      expect(statuses(events).slice(-2)).toEqual(['running', 'completed'])
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
    } finally {
      plane.shutdown()
    }
  })

  test('stopping the background work ends the task, not the finished turn', async () => {
    // WHY: the session Stop interrupts a turn. This turn already finished, so
    // using it here reported "Stopped by you" and offered a retry for work that
    // was never stopped.
    const { backend, plane, events } = await endTurnWithTaskRunning()
    try {
      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      expect(backend.stoppedTasks).toEqual(['tail'])
      expect(backend.cancelled).toEqual([])
      expect(statuses(events)).not.toContain('interrupted')
      expect(settlements(events)).toEqual([])

      // The provider settles the task and resumes the agent with it.
      backend.settleTask('tail')
      backend.init()
      backend.result()
      await flush()
      expect(statuses(events).at(-1)).toBe('completed')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
      // Nothing is left to stop, so a second Stop stops nothing.
      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      expect(backend.stoppedTasks).toEqual(['tail'])
    } finally {
      plane.shutdown()
    }
  })

  test('Stop in background cancels the query that keeps the task alive', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning()
    try {
      expect(plane.stopSession(SESSION_ID, HOST_ACTOR)).toBe(true)
      expect(backend.cancelled).toEqual([THREAD_ID])
      expect(statuses(events).at(-1)).toBe('interrupted')
    } finally {
      plane.shutdown()
    }
  })
})

/** A provider whose turn ends while the agent's commands run on, as Codex's
 *  does: no query stays open, so the run exits and the tasks outlive it. */
class TurnEndingBackend extends Backend {
  readonly liveTasks = new Set<string>()

  hasBackgroundTasks(): boolean { return this.liveTasks.size > 0 }

  endTurnWithTask(taskId: string, awaitable = false): void {
    this.liveTasks.add(taskId)
    this.startTask(taskId, awaitable)
    this.result()
    this.handles.delete(this.threadId)
    this.emit('exit', this.threadId, 0, null)
  }

  settle(taskId: string, status: 'completed' | 'stopped' | 'killed'): void {
    this.liveTasks.delete(taskId)
    this.emit('normalized', this.threadId, { type: 'background_task_settled', taskId, status } satisfies NormalizedEvent)
  }

  override async stopBackgroundTask(_sessionId: string, taskId: string): Promise<boolean | 'missing'> {
    this.stoppedTasks.push(taskId)
    return this.liveTasks.has(taskId)
  }

  /** With no run left, cancelling stops the commands the agent left running. */
  override cancelSession(sessionId: string): boolean {
    this.cancelled.push(sessionId)
    this.stoppedTasks.push(...this.liveTasks)
    return this.liveTasks.size > 0
  }
}

async function endCodexTurnWithCommandRunning(awaitable = false) {
  const backend = new TurnEndingBackend()
  const plane = new sessionRuntimeModule.SessionRuntime(new Map([['claude-code', backend]]))
  plane.on('error', () => {})
  const events: NormalizedEvent[] = []
  plane.on('event', (_sessionId: string, event: NormalizedEvent, to?: { only?: string }) => { if (!to?.only) events.push(event) })
  const lifecycle = await plane.runTurn({
    target: { kind: 'new-session' }, sessionId: SESSION_ID, input: input(), tools: [],
    options: { prompt: 'watch the deploy', promptSource: 'typed' },
  })
  lifecycle.done.catch(() => {})
  await lifecycle.agentSessionId
  await flush()
  backend.endTurnWithTask('deploy', awaitable)
  await flush()
  return { backend, plane, events }
}

describe.serial('SessionRuntime background status when the turn ends first', () => {
  test('a command left running completes the turn, stays stoppable, and survives the watchdog', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning(true)
    try {
      const watched = plane.watchers.watchSession({ sessionId: SESSION_ID, attachRuntime: true }, 'client')
      expect(watched.runtime?.status).toBe('completed')
      expect(watched.runtime?.backgroundWorkRunning).toBe(true)
      plane.statuses.checkActiveRuns()
      plane.statuses.checkActiveRuns()
      await flush()
      expect(statuses(events).at(-1)).toBe('completed')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
      expect(plane.backgroundTasks.ofThread(SESSION_ID, THREAD_ID)).toContain('deploy')
      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      backend.settle('deploy', 'stopped')
      await flush()
      plane.statuses.checkActiveRuns()
      plane.statuses.checkActiveRuns()
      expect(statuses(events)).not.toContain('dead')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
      expect(events.filter((event) => event.type === 'background_work').at(-1)).toEqual({ type: 'background_work', running: false })
    } finally {
      plane.shutdown()
    }
  })

  // WHY: Codex starts a new run for the next prompt while the command still
  // runs. The new run's record dropped the task, so its later end published no
  // `background_work: false`: the clients kept a background row whose Stop
  // could find nothing to stop.
  test('a command that outlives the next prompt stays stoppable, and its end reaches the clients', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning(true)
    try {
      const next = await plane.runTurn({
        target: { kind: 'session', sessionId: SESSION_ID }, sessionId: SESSION_ID,
        input: { ...input(), agentSessionId: THREAD_ID }, tools: [],
        options: { prompt: 'try the sign-in again', promptSource: 'typed' },
      })
      next.done.catch(() => {})
      await next.agentSessionId
      await flush()
      expect(backend.starts).toBe(2)
      expect(plane.backgroundTasks.ofThread(SESSION_ID, THREAD_ID)).toContain('deploy')

      backend.settle('deploy', 'completed')
      await flush()
      expect(events.filter((event) => event.type === 'background_work').at(-1)).toEqual({ type: 'background_work', running: false })
    } finally {
      plane.shutdown()
    }
  })

  // WHY: about six places replace or delete a session's run record. Each one
  // that dropped the tasks with the record left the clients' row on screen for
  // work that had ended. The tasks belong to the session, not to the record.
  test.each(['replaced', 'deleted'] as const)('the end of a task reaches the clients when its run record was %s', async (change) => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning(true)
    try {
      const record = plane.activeSessions.get(SESSION_ID)!
      if (change === 'replaced') plane.activeSessions.set(SESSION_ID, { ...record, pendingInputEvents: [] })
      else plane.activeSessions.delete(SESSION_ID)

      backend.settle('deploy', 'completed')
      await flush()
      expect(plane.backgroundTasks.isRunning(SESSION_ID)).toBe(false)
      expect(events.filter((event) => event.type === 'background_work').at(-1)).toEqual({ type: 'background_work', running: false })
    } finally {
      plane.shutdown()
    }
  })

  // WHY: a client that missed the end of the work keeps its background row.
  // Its Stop found nothing, answered false, and the row stayed with an error,
  // so no action could remove it. Stop is the person's way out of a stale row.
  test('Stop with nothing running tells the clients that no work runs, and succeeds', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning(true)
    try {
      backend.settle('deploy', 'completed')
      await flush()
      events.length = 0

      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      expect(backend.stoppedTasks).toEqual([])
      expect(backend.cancelled).toEqual([])
      expect(events).toEqual([{ type: 'background_work', running: false }])
    } finally {
      plane.shutdown()
    }
  })

  test('a held task survives the watchdog after its provider turn ends', async () => {
    const { plane, events } = await endCodexTurnWithCommandRunning()
    try {
      plane.statuses.checkActiveRuns()
      plane.statuses.checkActiveRuns()
      expect(statuses(events).at(-1)).toBe('background')
      expect(settlements(events)).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  // WHY: Codex ends the turn while its command runs. Settling as completed
  // notified "finished" and offered no Stop for work still going.
  test('the exit settles into background, not completed', async () => {
    const { plane, events } = await endCodexTurnWithCommandRunning()
    try {
      expect(statuses(events).at(-1)).toBe('background')
      expect(settlements(events)).toEqual([])
      expect(plane.statuses.isSessionBusy(SESSION_ID)).toBe(false)
    } finally {
      plane.shutdown()
    }
  })

  test('stopping the background work settles the finished turn once, as completed', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning()
    try {
      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      expect(backend.stoppedTasks).toEqual(['deploy'])
      // A stopped command wakes no agent turn, so its settle ends the wait.
      backend.settle('deploy', 'stopped')
      await flush()
      expect(statuses(events)).not.toContain('interrupted')
      expect(statuses(events).at(-1)).toBe('completed')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
      // A second Stop finds nothing: it stops nothing and settles nothing again.
      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      expect(backend.stoppedTasks).toEqual(['deploy'])
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
    } finally {
      plane.shutdown()
    }
  })

  test.each(['missing', 'error'] as const)('Stop clears a stale task when the provider reports %s', async (outcome) => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning()
    try {
      backend.liveTasks.clear()
      backend.stopBackgroundTask = async () => {
        if (outcome === 'error') throw new Error('stop failed')
        return 'missing'
      }

      await plane.stopBackgroundTasks(SESSION_ID)
      expect(statuses(events).at(-1)).toBe('completed')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
      expect(events.filter((event) => event.type === 'background_work').at(-1)).toEqual({ type: 'background_work', running: false })
    } finally {
      plane.shutdown()
    }
  })

  test('an external exit ends the wait while a command left running stays visible', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning()
    try {
      backend.endTurnWithTask('dev-server', true)
      backend.settle('deploy', 'killed')
      expect(statuses(events).at(-1)).toBe('completed')
      expect(plane.backgroundTasks.ofThread(SESSION_ID, THREAD_ID)).toEqual(['dev-server'])
      expect(events.filter((event) => event.type === 'background_work').at(-1)).toEqual({ type: 'background_work', running: true })
    } finally {
      plane.shutdown()
    }
  })

  test('Stop in background stops the commands, as it ends Claude\'s query', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning()
    try {
      expect(plane.stopSession(SESSION_ID, HOST_ACTOR)).toBe(true)
      expect(backend.stoppedTasks).toEqual(['deploy'])
      expect(statuses(events).at(-1)).toBe('interrupted')
      // The command's later settle does not settle the turn a second time.
      backend.settle('deploy', 'stopped')
      await flush()
      expect(settlements(events).map((event) => event.outcome)).toEqual(['interrupted'])
    } finally {
      plane.shutdown()
    }
  })

  test('a command that finishes on its own leaves the session waiting for the wake turn', async () => {
    const { backend, plane, events } = await endCodexTurnWithCommandRunning()
    try {
      backend.settle('deploy', 'completed')
      await flush()
      // The agent's wake turn settles the session, not the command's end.
      expect(statuses(events).at(-1)).toBe('background')
      expect(settlements(events)).toEqual([])
    } finally {
      plane.shutdown()
    }
  })
})

describe.serial('SessionRuntime background status for Claude shells and Monitors', () => {
  // WHY: a dev server or its watchdog Monitor runs for the life of the query.
  // Holding 'background' for it kept a finished session "working" and never
  // told the user it was done. Only work the agent waits on holds.
  test('an unmarked shell completes the turn and notifies, with the query still open', async () => {
    const { plane, events } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      expect(statuses(events).at(-1)).toBe('completed')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
      expect(plane.statuses.hasActiveWork()).toBe(false)
      expect(plane.backgroundTasks.ofThread(SESSION_ID, THREAD_ID)).toContain('tail')
    } finally {
      plane.shutdown()
    }
  })

  // WHY: after the turn completes, the SDK can wake the agent in the open query
  // (a task settled, a prompt was steered in). That wake is a new turn. It kept
  // the id of the turn that had already settled, so its own end settled
  // nothing: Stop left the session "running" in every list, for good.
  test('a wake after the completed turn is a new turn that Stop settles', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      const [finished] = settlements(events)
      backend.init()
      await flush()
      expect(statuses(events).at(-1)).toBe('running')

      expect(plane.stopSession(SESSION_ID, HOST_ACTOR)).toBe(true)
      await flush()
      const [, stopped] = settlements(events)
      expect(stopped?.outcome).toBe('interrupted')
      expect(stopped?.turnId).not.toBe(finished?.turnId)
    } finally {
      plane.shutdown()
    }
  })

  test('a wake after the completed turn completes on its own result, with work still running', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      backend.init()
      backend.result()
      await flush()
      expect(statuses(events).slice(-2)).toEqual(['running', 'completed'])
      const [finished, woken] = settlements(events)
      expect(woken?.outcome).toBe('completed')
      expect(woken?.turnId).not.toBe(finished?.turnId)
    } finally {
      plane.shutdown()
    }
  })

  test('a prompt after an unmarked shell goes into the open query, never a second run', async () => {
    const { backend, plane } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'session', sessionId: SESSION_ID }, sessionId: SESSION_ID, input: input(), tools: [],
        options: { prompt: 'is the server up?', promptSource: 'typed' },
      })
      expect(lifecycle.disposition).toBe('steered')
      expect(backend.starts).toBe(1)
    } finally {
      plane.shutdown()
    }
  })

  test('Stop on the session still cancels the query an unmarked shell keeps open', async () => {
    const { backend, plane } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      expect(plane.stopSession(SESSION_ID, HOST_ACTOR)).toBe(true)
      expect(backend.cancelled).toEqual([THREAD_ID])
    } finally {
      plane.shutdown()
    }
  })

  // WHY: the session completes, so its status no longer says that work runs.
  // Without this fact no client shows the background row and its Stop, and the
  // dev server runs on with only its own tool row to say so.
  test('the clients learn that unmarked work runs while the session is completed, and when it ends', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning({ awaitable: true })
    const backgroundWork = () => events.flatMap((event) => (event.type === 'background_work' ? [event.running] : []))
    try {
      expect(statuses(events).at(-1)).toBe('completed')
      expect(backgroundWork()).toEqual([true])

      // The row's Stop: only the task, never an interrupt of the finished turn.
      expect(await plane.stopBackgroundTasks(SESSION_ID)).toBe(true)
      expect(backend.stoppedTasks).toEqual(['tail'])
      expect(backend.cancelled).toEqual([])
      backend.settleTask('tail')
      await flush()
      expect(backgroundWork()).toEqual([true, false])
    } finally {
      plane.shutdown()
    }
  })

  test('a client that joins sees the completed turn and the work that runs, not a running turn', async () => {
    const { plane } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      const watched = plane.watchers.watchSession({ sessionId: SESSION_ID, attachRuntime: true }, 'late-client')
      expect(watched.runtime?.status).toBe('completed')
      expect(watched.runtime?.backgroundWorkRunning).toBe(true)
    } finally {
      plane.shutdown()
    }
  })

  test('the exit of the Claude process ends the work the clients show', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning({ awaitable: true })
    try {
      backend.handles.delete(THREAD_ID)
      backend.emit('exit', THREAD_ID, 0, null)
      await flush()
      expect(events.filter((event) => event.type === 'background_work').at(-1)).toEqual({ type: 'background_work', running: false })
    } finally {
      plane.shutdown()
    }
  })

  test('an awaited shell holds background until the wake turn completes', async () => {
    const { backend, plane, events } = await endTurnWithTaskRunning({ awaitable: true, awaited: true })
    try {
      expect(statuses(events).at(-1)).toBe('background')
      expect(settlements(events)).toEqual([])
      expect(plane.statuses.hasActiveWork()).toBe(true)

      backend.settleTask('tail')
      expect(plane.backgroundTasks.tasksOf(SESSION_ID)).toEqual([])
      backend.init()
      backend.result()
      await flush()
      expect(statuses(events).at(-1)).toBe('completed')
      expect(settlements(events).map((event) => event.outcome)).toEqual(['completed'])
    } finally {
      plane.shutdown()
    }
  })

  test('waiting=false removes the mark, and unknown ids come back unmatched', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['claude-code', backend]]))
    plane.on('error', () => {})
    const events: NormalizedEvent[] = []
    plane.on('event', (_sessionId: string, event: NormalizedEvent, to?: { only?: string }) => { if (!to?.only) events.push(event) })
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: SESSION_ID, input: input(), tools: [],
        options: { prompt: 'run the tests', promptSource: 'typed' },
      })
      lifecycle.done.catch(() => {})
      await lifecycle.agentSessionId
      await flush()
      backend.startTask('tests', true)
      expect(plane.backgroundTasks.markAwaited(SESSION_ID, THREAD_ID, ['tests', 'gone'], true)).toEqual({ matched: ['tests'], unmatched: ['gone'] })
      expect(plane.backgroundTasks.markAwaited(SESSION_ID, THREAD_ID, ['tests'], false)).toEqual({ matched: ['tests'], unmatched: [] })
      backend.result()
      await flush()
      expect(statuses(events).at(-1)).toBe('completed')
    } finally {
      plane.shutdown()
    }
  })

  test('a sub-agent holds background without a mark', async () => {
    const { plane, events } = await endTurnWithTaskRunning()
    try {
      expect(statuses(events).at(-1)).toBe('background')
    } finally {
      plane.shutdown()
    }
  })

  test('Codex can unmark and restore a command by terminal ID, without unmarking children', async () => {
    const { plane } = await endCodexTurnWithCommandRunning()
    const commandBackend = {
      setBackgroundCommandWaiting: (_sessionId: string, taskId: string) => taskId === 'terminal' ? 'deploy' : null,
    }
    try {
      expect(plane.backgroundTasks.markAwaited(SESSION_ID, THREAD_ID, ['terminal'], false, commandBackend)).toEqual({ matched: ['terminal'], unmatched: [] })
      expect(plane.backgroundTasks.holds(SESSION_ID, THREAD_ID)).toBe(false)
      expect(plane.backgroundTasks.markAwaited(SESSION_ID, THREAD_ID, ['terminal'], true, commandBackend).matched).toEqual(['terminal'])
      expect(plane.backgroundTasks.holds(SESSION_ID, THREAD_ID)).toBe(true)
      expect(plane.backgroundTasks.markAwaited(SESSION_ID, THREAD_ID, ['child'], false, commandBackend)).toEqual({ matched: [], unmatched: ['child'] })
    } finally {
      plane.shutdown()
    }
  })

  test('background_wait requires a calling session for Codex', async () => {
    const { awaitBackgroundTasks } = await import('@solus/server/execution/agents/tools/background-wait-tool')
    const result = awaitBackgroundTasks({ task_ids: ['b1'] }, 'codex', undefined)
    expect(result.ok).toBe(false)
    expect(result.text).toContain('needs a calling session')
  })
})

describe.serial('provider handoff with background work', () => {
  test.each([
    { provider: 'claude-code', queued: false },
    { provider: 'codex', queued: false },
    { provider: 'claude-code', queued: true },
  ] as const)('$provider keeps its old work and isolates its events (queued: $queued)', async ({ provider, queued: isQueued }) => {
    const old = provider === 'codex' ? new TurnEndingBackend(provider, 'old-codex') : new Backend(provider, isQueued ? 'old-claude-queued' : 'old-claude')
    const next = new Backend(provider === 'codex' ? 'claude-code' : 'codex', `next-from-${old.threadId}`)
    const sessionId = `handoff-from-${provider}-${isQueued ? "queued" : "direct"}`
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([[old.id, old], [next.id, next]]), {
      buildHandoff: async () => ({ transcriptFilePath: null, reasoningFilePath: null }),
    })
    plane.on('error', () => {})
    const events: NormalizedEvent[] = []
    plane.on('event', (_sessionId: string, event: NormalizedEvent, to?: { only?: string }) => { if (!to?.only) events.push(event) })
    try {
      const first = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId, input: { ...input(), provider }, tools: [],
        options: { prompt: 'start a background task', promptSource: 'typed' },
      })
      await first.agentSessionId
      const oldHandle = old.handles.get(old.threadId)!
      const endForeground = () => {
        if (old instanceof TurnEndingBackend) old.endTurnWithTask('old-task')
        else {
          old.startTask('old-task', true)
          old.result()
        }
      }
      const request = {
        target: { kind: 'session' as const, sessionId }, sessionId,
        input: { ...input(), provider: next.id, agentSessionId: old.threadId }, tools: [],
        options: { prompt: 'continue on the next provider', promptSource: 'typed' as const },
      }
      if (isQueued) {
        expect((await plane.runTurn(request)).disposition).toBe('queued')
        expect(next.starts).toBe(0)
        const initialized = once(next, 'normalized')
        endForeground()
        await initialized
      } else {
        endForeground()
        await flush()
        expect(plane.activeSessions.get(sessionId)?.status).toBe(provider === 'codex' ? 'background' : 'completed')
        await expect(plane.resetSession({ session: { sessionId } } as IpcContext)).rejects.toThrow('background work')
        const switched = await plane.runTurn(request)
        expect(switched.disposition).toBe('started')
        expect(await switched.agentSessionId).toEqual({ agentSessionId: next.threadId })
      }
      const currentTurn = plane.turns.current(sessionId)
      expect(currentTurn?.phase.phase).toBe('running')
      expect(old.cancelled).toEqual([])
      expect(plane.watchers.watchSession({ sessionId, attachRuntime: true }, 'late-client').runtime?.backgroundTaskIds).toEqual(['old-task'])

      if (isQueued) {
        const nextHandle = next.handles.get(next.threadId)!
        next.result()
        next.handles.delete(next.threadId)
        next.emit('exit', next.threadId, 0, null, nextHandle)
        nextHandle._resolveRun()
        await flush()
        expect(plane.activeSessions.has(sessionId)).toBe(false)
        expect(plane.watchers.watchSession({ sessionId, attachRuntime: true }, 'after-exit').runtime).toMatchObject({
          status: 'completed', backgroundWorkRunning: true, backgroundTaskIds: ['old-task'],
        })
        expect(plane.stopSession(sessionId, HOST_ACTOR)).toBe(true)
        expect(old.cancelled).toEqual([old.threadId])
        expect(next.cancelled).toEqual([])
        old.handles.delete(old.threadId)
        old.emit('exit', old.threadId, null, 'SIGINT', oldHandle)
        expect(plane.statuses.derive(sessionId)).toBe('completed')
        expect(plane.watchers.watchSession({ sessionId, attachRuntime: true }, 'after-stop').runtime).toBeNull()
        return
      }

      const queued = await plane.runTurn({ ...request, options: { ...request.options, delivery: 'queue' } })
      expect(queued.disposition).toBe('queued')
      expect(await plane.stopBackgroundTasks(sessionId)).toBe(true)
      expect(old.stoppedTasks).toEqual(['old-task'])
      expect(next.cancelled).toEqual([])

      const firstLateEvent = events.length
      old.init()
      old.emit('normalized', old.threadId, { type: 'text_chunk', text: 'old output' } satisfies NormalizedEvent)
      old.result()
      if (old instanceof TurnEndingBackend) {
        old.settle('old-task', 'completed')
        old.emit('background-task-completed', old.threadId, 'old wake', undefined)
      } else {
        old.settleTask('old-task')
        old.handles.delete(old.threadId)
        old.emit('exit', old.threadId, 0, null, oldHandle)
      }
      old.emit('error', old.threadId, new Error('old provider error'))
      old.emit('exit', null, 1, null, oldHandle)
      await flush()
      expect(plane.turns.current(sessionId)).toBe(currentTurn)
      expect(plane.activeSessions.get(sessionId)?.agentSessionId).toBe(next.threadId)
      expect(plane.activeSessions.get(sessionId)?.status).toBe('running')
      expect(plane.scheduler.queuedPromptsForSession(sessionId).map((prompt) => prompt.text)).toEqual([request.options.prompt])
      expect(events.slice(firstLateEvent).map((event) => event.type)).toEqual(['background_work', 'background_task_settled'])
      // The old work ended: the background Stop finds nothing and leaves the next turn alone.
      expect(await plane.stopBackgroundTasks(sessionId)).toBe(true)
      expect(next.cancelled).toEqual([])
      expect(plane.stopSession(sessionId, HOST_ACTOR)).toBe(true)
      expect(next.cancelled).toEqual([next.threadId])
    } finally {
      plane.shutdown()
    }
  })
})
