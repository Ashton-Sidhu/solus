import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentRunRequest } from '@solus/server/execution/agents/agent-runner'
import type { AgentBackend, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { SessionSync, SessionSyncRequest, SessionSyncResult, SyncProgress } from '@solus/server/execution/sessions/session-sync'
import type { IpcContext, NormalizedEvent, StatusCardState } from '@solus/contracts/types'

mock.module('node:sqlite', () => ({ DatabaseSync }))

/**
 * The sync of a host that is behind is the `sync` setup step of the turn that
 * needs it (docs/plans/continue-on-another-host.md decision 13): the prompt is
 * admitted and kept as any prompt, Stop ends the step, and a failure leaves a
 * failed turn that Retry runs again.
 */

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let runtimeModule: typeof import('@solus/server/execution/session-runtime')
let db: typeof import('@solus/server/db')
let HOST_ACTOR: typeof import('@solus/server/admission/actor')['HOST_ACTOR']
const projectDir = mkdtempSync(join(tmpdir(), 'solus-sync-setup-project-'))
const restoredDir = mkdtempSync(join(tmpdir(), 'solus-sync-setup-restored-'))

beforeAll(async () => {
  ;(await import('@solus/server/execution/seats/acting-identity')).actAsHostForTests()
  dataDir = mkdtempSync(join(tmpdir(), 'solus-sync-setup-'))
  process.env.SOLUS_DATA_DIR = dataDir
  runtimeModule = await import('@solus/server/execution/session-runtime')
  db = await import('@solus/server/db')
  ;({ HOST_ACTOR } = await import('@solus/server/admission/actor'))
})

afterAll(() => {
  for (const dir of [dataDir, projectDir, restoredDir]) rmSync(dir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

const cleanups: Array<() => void> = []
const roots: string[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  db.closeDb()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A backend whose runs stay open until the test ends them. */
function holdingBackend() {
  const handles = new Map<string, RunHandle>()
  const requests: AgentRunRequest[] = []
  const starts: Array<(request: AgentRunRequest) => void> = []
  const backend = Object.assign(new EventEmitter(), {
    id: 'claude-code',
    metadata: { id: 'claude-code', label: 'Claude Code', models: [], defaultModel: '' },
    loadSession: async () => [],
    permissions: { getPendingInfo: () => undefined, respondToPermission: () => false, respondToQuestion: () => false, clearPendingForSession: () => {}, setCurrentSessionId: () => {} },
    getEnrichedError: () => ({ message: '', stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 }),
    isSessionRunning: (threadId: string) => handles.has(threadId),
    getSessionHandle: (threadId: string) => handles.get(threadId),
    cancelSession: (threadId: string) => {
      if (!handles.has(threadId)) return false
      queueMicrotask(() => { handles.delete(threadId); backend.emit('exit', threadId, null, 'SIGINT') })
      return true
    },
    getPendingHandles: () => [],
    shutdown: () => {},
    startRun(request: AgentRunRequest): RunHandle {
      requests.push(request)
      starts.shift()?.(request)
      const threadId = `thread-${requests.length}`
      const handle: RunHandle = {
        agentSessionId: threadId, persistence: request.persistence, startedAt: Date.now(), toolCallCount: 0,
        sawPermissionRequest: false, permissionDenials: [], abortController: new AbortController(),
        runPromise: new Promise<void>(() => {}), _resolveRun: () => {}, _rejectRun: () => {},
      }
      handles.set(threadId, handle)
      queueMicrotask(() => backend.emit('normalized', threadId, { type: 'session_init', sessionId: threadId, model: 'test', skills: [] } satisfies NormalizedEvent))
      return handle
    },
  })
  return { value: backend as unknown as AgentBackend, requests, nextStart: () => new Promise<AgentRunRequest>((resolve) => starts.push(resolve)) }
}

/** A sync whose answers the test gives, one for each call, in order; each call is recorded. */
function scriptedSync(answers: Array<(signal: AbortSignal, progress: SyncProgress) => Promise<SessionSyncResult>>) {
  const calls: SessionSyncRequest[] = []
  const devices: Array<string | undefined> = []
  let behind = true
  const entered: Array<() => void> = []
  const sync = {
    isBehind: () => behind,
    stopWarmup: () => false,
    async sync(request: SessionSyncRequest, _actor: unknown, deviceId: string | undefined, signal: AbortSignal, progress: SyncProgress) {
      calls.push(request)
      devices.push(deviceId)
      entered.shift()?.()
      const result = await answers.shift()!(signal, progress)
      if (result.state === 'current') behind = false
      return result
    },
  }
  return { value: sync as unknown as SessionSync, calls, devices, nextCall: () => new Promise<void>((resolve) => entered.push(resolve)) }
}

const current = (cwd = restoredDir) => async (): Promise<SessionSyncResult> =>
  ({ state: 'current', head: 'c'.repeat(40), synced: { head: 'c'.repeat(40), cwd, projectRoot: null, checkout: null, provider: 'claude-code', threadId: 'thread-from-host-a' } })
const untilStopped = async (signal: AbortSignal): Promise<SessionSyncResult> => {
  await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
  return { state: 'failed', reason: 'interrupted', message: 'Interrupted' }
}

function ctx(sessionId: string): IpcContext {
  return {
    session: { sessionId, provider: 'claude-code', agentSessionId: null, workingDirectory: projectDir, projectPath: projectDir, origin: 'user',
      gitContext: null, worktreeBaseBranch: null, contextWindow: 1_000_000, preferredModel: 'claude-sonnet-5', permissionMode: 'full-access' },
    window: {},
    statusBar: { activeAgent: 'claude-code', model: 'claude-sonnet-5', reasoningEffort: 'medium', permissionMode: 'full-access', fastMode: false },
  } as unknown as IpcContext
}

function setupCards(events: Array<{ sessionId: string; event: NormalizedEvent }>, sessionId: string): StatusCardState[] {
  return events.flatMap(({ sessionId: id, event }) => id === sessionId && event.type === 'status_card' ? [event.card] : [])
}

function runtimeWith(backend: AgentBackend, sync: SessionSync, queueDirectory?: string) {
  const runtime = new runtimeModule.SessionRuntime(new Map([['claude-code', backend]]), { queueDirectory })
  runtime.on('error', () => {})
  runtime.useSessionSync(sync)
  const events: Array<{ sessionId: string; event: NormalizedEvent }> = []
  runtime.on('event', (sessionId: string, event: NormalizedEvent) => { events.push({ sessionId, event }) })
  cleanups.push(() => runtime.shutdown())
  return { runtime, events }
}

describe('the sync setup step', () => {
  // WHY: the provider must start only on a current host, in the folder the sync
  // restored and on the thread it imported, and the step shows on the setup card.
  test('a prompt to a host that is behind syncs first, then starts in the restored folder', async () => {
    const backend = holdingBackend()
    const sync = scriptedSync([current()])
    const { runtime, events } = runtimeWith(backend.value, sync.value)
    const started = backend.nextStart()
    await runtime.dispatch.submitPrompt(ctx('behind'), { prompt: 'Go on', knownHead: 'c'.repeat(40), sourceHostId: 'host-a' }, { actor: HOST_ACTOR })
    const request = await started
    expect(sync.calls).toEqual([{ sessionId: 'behind', knownHead: 'c'.repeat(40), sourceHostId: 'host-a', receivedTransferId: undefined, repository: undefined }])
    expect(request.cwd).toBe(restoredDir)
    expect(request.conversation).toEqual({ kind: 'resume', threadId: 'thread-from-host-a' })
    const steps = setupCards(events, 'behind').at(-1)!.steps.map((step) => [step.id, step.status])
    expect(steps[0]).toEqual(['sync', 'done'])
    expect(steps.at(-1)![0]).toBe('agent')
  })

  // WHY: a continuation's next prompt comes with the source host's context. After the
  // sync, the run works in this host's folder of the session, and makes no worktree
  // from the source's paths, also when the sync found this host current already.
  test('after its sync a prompt with another host\'s paths runs in this host\'s folder', async () => {
    const { upsertOwnSessionRecord } = await import('@solus/server/data/sessions/session-records')
    await upsertOwnSessionRecord({ sessionId: 'from-source', provider: 'claude-code', projectPath: restoredDir, cwd: restoredDir, lastActivityAt: 1 })
    const backend = holdingBackend()
    const sync = scriptedSync([async () => ({ state: 'current', head: 'c'.repeat(40) })])
    const { runtime } = runtimeWith(backend.value, sync.value)
    const sourceContext = ctx('from-source')
    sourceContext.session.workingDirectory = '/home/source/project'
    sourceContext.session.projectPath = '/home/source/project'
    sourceContext.session.worktreeBaseBranch = 'main'
    const started = backend.nextStart()
    await runtime.dispatch.submitPrompt(sourceContext, { prompt: 'Next step', receivedTransferId: 'transfer-1' }, { actor: HOST_ACTOR })
    expect((await started).cwd).toBe(restoredDir)
  })

  // WHY: a host that has a newer-copy note syncs a prompt that names no repository
  // (decision 14). When the sync must clone the project, the checkout belongs to the
  // device that sent the prompt; without it the clone is refused and the turn fails.
  test('a prompt that names no repository syncs for the device that sent it', async () => {
    const backend = holdingBackend()
    const sync = scriptedSync([current()])
    const { runtime } = runtimeWith(backend.value, sync.value)
    const started = backend.nextStart()
    await runtime.dispatch.submitPrompt(ctx('device'), { prompt: 'Go on' }, { actor: HOST_ACTOR, deviceId: 'device-1' })
    await started
    expect(sync.devices).toEqual(['device-1'])
  })

  // WHY: Stop is available while the sync runs. It ends the sync, and no provider starts.
  test('Stop ends the sync, and no provider starts', async () => {
    const backend = holdingBackend()
    let stopped: AbortSignal | undefined
    const sync = scriptedSync([async (signal) => { stopped = signal; return untilStopped(signal) }])
    const { runtime } = runtimeWith(backend.value, sync.value)
    const entered = sync.nextCall()
    void runtime.dispatch.submitPrompt(ctx('stopped'), { prompt: 'Go on', knownHead: 'c'.repeat(40) }, { actor: HOST_ACTOR }).catch(() => {})
    await entered
    expect(runtime.stopSession('stopped', HOST_ACTOR)).toBe(true)
    expect(stopped?.aborted).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(backend.requests).toHaveLength(0)
    expect(runtime.launcher.failedSetupPrompts.has('stopped')).toBe(false)
  })

  // WHY: a failed sync must not lose the prompt. The turn fails with `recovery: 'sync'`,
  // and Retry runs the same prompt, which syncs again and then starts.
  test('a failed sync leaves a failed turn that Retry runs', async () => {
    const backend = holdingBackend()
    const sync = scriptedSync([
      async () => ({ state: 'failed', reason: 'source-offline', message: 'Host A is offline.' }),
      current(),
    ])
    const { runtime, events } = runtimeWith(backend.value, sync.value)
    await runtime.dispatch.submitPrompt(ctx('failed-sync'), { prompt: 'Keep this text', knownHead: 'c'.repeat(40), sourceHostId: 'host-a' }, { actor: HOST_ACTOR })
      .then(() => { throw new Error('The turn must fail') }, (error: Error) => expect(error.message).toBe('Host A is offline.'))
    const failed = setupCards(events, 'failed-sync').at(-1)!
    expect(failed).toMatchObject({ status: 'error', recovery: 'sync', syncFailureReason: 'source-offline' })
    expect(failed.steps[0]).toMatchObject({ id: 'sync', status: 'error', detail: 'Host A is offline.' })
    expect(backend.requests).toHaveLength(0)

    const started = backend.nextStart()
    await runtime.dispatch.retry(ctx('failed-sync'), { prompt: 'what the client had' }, undefined, HOST_ACTOR)
    const request = await started
    expect(sync.calls.map((call) => call.knownHead)).toEqual(['c'.repeat(40), 'c'.repeat(40)])
    expect(request.prompt).toContain('Keep this text')
  })

  // WHY: the prompt of a sync has a restart receipt as any prompt does. A host that
  // restarts during the sync sends the same prompt again, and it syncs again.
  test('the prompt survives a restart during its sync', async () => {
    const { resetMachineKindForTests } = await import('@solus/server/host/machine-kind')
    resetMachineKindForTests()
    const { setHostConfig } = await import('@solus/server/host/settings')
    setHostConfig({ continueSessionsAfterHostRestart: true })
    const queueDirectory = mkdtempSync(join(tmpdir(), 'solus-sync-setup-restart-'))
    roots.push(queueDirectory)

    const first = holdingBackend()
    const before = scriptedSync([untilStopped])
    const { runtime: firstRuntime } = runtimeWith(first.value, before.value, queueDirectory)
    const entered = before.nextCall()
    void firstRuntime.dispatch.submitPrompt(ctx('restarted'), { prompt: 'Survive the restart', knownHead: 'c'.repeat(40), sourceHostId: 'host-a' }, { actor: HOST_ACTOR }).catch(() => {})
    await entered
    firstRuntime.shutdown()

    const second = holdingBackend()
    const after = scriptedSync([current()])
    const { runtime: secondRuntime } = runtimeWith(second.value, after.value, queueDirectory)
    const started = second.nextStart()
    await secondRuntime.restarts.recoverSessionsAfterRestart()
    const request = await started
    expect(request.prompt).toContain('Survive the restart')
    expect(after.calls).toMatchObject([{ sessionId: 'restarted', knownHead: 'c'.repeat(40), sourceHostId: 'host-a' }])
    expect(first.requests).toHaveLength(0)
  })
})
