import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { AgentBackend, PermissionResponder, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunRequest, AgentRunSessionState } from '@solus/server/execution/agents/agent-runner'
import type { AgentConversationUpdate, AgentId, AgentMetadata, IpcContext, NormalizedEvent, SessionRunInput } from '@solus/contracts/types'
import { ORCHESTRATION_LIMITS, parseOrchestrationItems, type SessionReport } from '@solus/contracts/session-exchange'
import { parseSessionHref } from '@solus/contracts/session-link'
import type { Activity } from '@solus/contracts/activity'
import { lastTurnEnding } from '@solus/server/execution/orchestration/exchange-reports'
import type { SessionLoadMessage } from '@solus/contracts/types'

/** The person deciding on a plan in these tests, and how the host records them. */
const BY = { kind: 'user' as const, user: { id: { kind: 'account' as const, accountId: 'decider' }, displayName: 'Decider' } }
const decider = () => ({ ...HOST_ACTOR, user: BY.user })

// WHY: the session orchestration layer is the one owner of a message between
// sessions. These flows run the real control plane with a fake provider and
// check the promises it makes: the sender's card shows the message before
// anything can answer it; a request for a person is shown to the sender and
// answered there; results carry references to what the turn produced and never
// its content; a busy sender wakes once for everything that waited; and a
// sender that stopped the target itself is not told about its own stop.

mock.module('node:sqlite', () => ({ DatabaseSync }))

type SessionRuntimeModule = typeof import('@solus/server/execution/session-runtime')
type RuntimeModule = typeof import('@solus/server/execution/orchestration/orchestrate-sessions')
type DbModule = typeof import('@solus/server/db')
type IndexerModule = typeof import('@solus/server/db/session-indexer')
type AnnotationsModule = typeof import('@solus/server/plans/annotations')
type OrchestratorModule = typeof import('@solus/server/execution/orchestration/session-orchestrator')

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
/** The fake sessions' project: not a git checkout, so a settled turn has no
 *  branch whose pull request the host would look up on GitHub. */
let projectDir: string
let sessionRuntimeModule: SessionRuntimeModule
let runtime: RuntimeModule
let db: DbModule
let indexer: IndexerModule
let annotations: AnnotationsModule
let runtimeModule: OrchestratorModule
/** The host acting for itself (plans/012 §4); imported once `node:sqlite` is mocked. */
let HOST_ACTOR: typeof import('@solus/server/admission/actor')['HOST_ACTOR']

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-session-orchestrator-'))
  process.env.SOLUS_DATA_DIR = dataDir
  projectDir = mkdtempSync(join(tmpdir(), 'solus-session-orchestrator-project-'))
  sessionRuntimeModule = await import('@solus/server/execution/session-runtime')
  runtime = await import('@solus/server/execution/orchestration/orchestrate-sessions')
  db = await import('@solus/server/db')
  indexer = await import('@solus/server/db/session-indexer')
  annotations = await import('@solus/server/plans/annotations')
  runtimeModule = await import('@solus/server/execution/orchestration/session-orchestrator')
  ;({ HOST_ACTOR } = await import('@solus/server/admission/actor'))
})

afterEach(() => {
  db.closeDb()
  for (const file of ['solus.db', 'solus.db-wal', 'solus.db-shm']) rmSync(join(dataDir, file), { force: true })
})

afterAll(() => {
  db.closeDb()
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

class Permissions implements PermissionResponder {
  readonly permissionAnswers: Array<{ questionId: string; optionId: string }> = []
  readonly questionAnswers: Array<{ questionId: string; answers: Record<string, string> }> = []
  getPendingInfo(): undefined { return undefined }
  respondToPermission(questionId: string, optionId: string): boolean {
    this.permissionAnswers.push({ questionId, optionId })
    return true
  }
  respondToQuestion(questionId: string, answers: Record<string, string>): boolean {
    this.questionAnswers.push({ questionId, answers })
    return true
  }
  clearPendingForSession(): void {}
  setCurrentSessionId(): void {}
}

class Backend extends EventEmitter implements AgentBackend {
  readonly metadata: AgentMetadata
  /** `threadPrefix` keeps two providers' thread ids apart. */
  constructor(readonly id: 'codex' | 'claude-code' = 'codex', private readonly threadPrefix = 'thread') {
    super()
    this.metadata = { id, label: id, models: [], defaultModel: 'gpt-test' }
  }
  readonly permissions = new Permissions()
  readonly handles = new Map<string, RunHandle>()
  readonly requests: AgentRunRequest[] = []
  /** The provider thread each request ran on, by the request's index. */
  readonly threads: string[] = []
  private startWaiters: Array<{ count: number; resolve: () => void }> = []
  starts = 0

  /** Resolves once the backend has been asked for `count` runs and the last has its thread. */
  started(count: number): Promise<void> {
    if (this.requests.length >= count && this.starts === this.requests.length && this.initialized >= count) return Promise.resolve()
    return new Promise((resolve) => this.startWaiters.push({ count, resolve }))
  }

  private initialized = 0
  private runWaiters: Array<{ matches: (request: AgentRunRequest) => boolean; resolve: (request: AgentRunRequest) => void }> = []

  /** Resolves with the first run, from now or already made, that `matches` accepts. */
  run(matches: (request: AgentRunRequest) => boolean): Promise<AgentRunRequest> {
    const made = this.requests.find(matches)
    if (made) return Promise.resolve(made)
    return new Promise((resolve) => this.runWaiters.push({ matches, resolve }))
  }

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    this.requests.push(request)
    for (const waiter of this.runWaiters.filter((candidate) => candidate.matches(request))) waiter.resolve(request)
    this.runWaiters = this.runWaiters.filter((candidate) => !candidate.matches(request))
    const resumedThreadId = request.conversation?.kind === 'resume' ? request.conversation.threadId : null
    const threadId = resumedThreadId ?? `${this.threadPrefix}-${this.starts + 1}`
    let resolve!: () => void
    let reject!: (error: Error) => void
    const handle: RunHandle = {
      agentSessionId: resumedThreadId ?? null,
      // A real backend carries Solus's id, so an early session_init finds its session.
      sessionId: sessionState?.sessionId,
      persistence: request.persistence,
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
    this.threads.push(threadId)
    this.handles.set(threadId, handle)
    // After the launcher's setup awaits, as a real provider's init arrives.
    setTimeout(() => {
      handle.agentSessionId = threadId
      this.emit('normalized', threadId, { type: 'session_init', sessionId: threadId, model: 'gpt-test', skills: [] } satisfies NormalizedEvent)
      this.initialized++
      for (const waiter of this.startWaiters.filter((candidate) => this.initialized >= candidate.count)) waiter.resolve()
    })
    return handle
  }

  complete(threadId: string, result = 'done'): void {
    const handle = this.handles.get(threadId)!
    handle.resultText = result
    this.emit('normalized', threadId, {
      type: 'task_complete', result, costUsd: 0, durationMs: 1, numTurns: 1, usage: {}, sessionId: threadId,
    } satisfies NormalizedEvent)
    handle._resolveRun()
    this.handles.delete(threadId)
    this.emit('exit', threadId, 0, null)
  }

  send(threadId: string, event: NormalizedEvent): void { this.emit('normalized', threadId, event) }

  /** The provider refuses the turn on a spent account and ends it — the shape
   *  that parks the run until `resetsAt` (milliseconds). */
  rateLimit(threadId: string, resetsAt: number): void {
    this.emit('normalized', threadId, {
      type: 'usage_limits', windows: [{ windowDurationMins: 300, usedPercent: 100, resetsAt }],
    } satisfies NormalizedEvent)
    this.emit('normalized', threadId, {
      type: 'rate_limit', status: 'limited', resetsAt: null, rateLimitType: 'Codex 5h', isUsingOverage: false, windowDurationMins: 300,
    } satisfies NormalizedEvent)
    const handle = this.handles.get(threadId)!
    handle._resolveRun()
    this.handles.delete(threadId)
    this.emit('exit', threadId, 0, null)
  }
  getSessionHandle(sessionId: string): RunHandle | undefined { return this.handles.get(sessionId) }
  getPendingHandles(): RunHandle[] { return [] }
  cancelSession(threadId: string): boolean {
    const handle = this.handles.get(threadId)
    if (!handle) return false
    handle.abortController.abort()
    queueMicrotask(() => {
      handle._resolveRun()
      this.handles.delete(threadId)
      this.emit('exit', threadId, null, 'SIGINT')
    })
    return true
  }
  isSessionRunning(sessionId: string): boolean { return this.handles.has(sessionId) }
  /** Threads with work the agent left running after its turn ended. */
  readonly background = new Set<string>()
  hasBackgroundTasks(threadId: string): boolean { return this.background.has(threadId) }
  /** The turn ends while a command it started still runs, as a Codex turn does. */
  completeInBackground(threadId: string, result: string): void {
    this.background.add(threadId)
    this.send(threadId, { type: 'background_task_started', taskId: 'cmd-1', toolUseId: 'cmd-1' })
    this.complete(threadId, result)
  }
  /** A steer joins the open turn, which then answers it. */
  readonly steerOffers: string[] = []
  acceptsSteers = true
  async steerSession(threadId: string, options: { prompt: string }): Promise<RunHandle | null> {
    this.steerOffers.push(options.prompt)
    return this.acceptsSteers ? this.handles.get(threadId) ?? null : null
  }
  loadSession(): Promise<never[]> { return Promise.resolve([]) }
  loadHistory(): Promise<never[]> { return Promise.resolve([]) }
  loadSessionSkills(): Promise<never[]> { return Promise.resolve([]) }
  getEnrichedError() { return { message: 'failed', isError: true, stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 } }
  listPlans(): Promise<never[]> { return Promise.resolve([]) }
  loadPlanContent(): Promise<null> { return Promise.resolve(null) }
  listPluginCommands(): Promise<{ global: never[]; project: never[] }> { return Promise.resolve({ global: [], project: [] }) }
  refreshPluginCommands(): Promise<void> { return Promise.resolve() }
  shutdown(): void {}
}

function input(): SessionRunInput {
  return {
    provider: 'codex', agentSessionId: null, forked: false, workingDirectory: projectDir, projectPath: projectDir,
    gitContext: null, worktreeBaseBranch: null, contextWindow: null,
    model: 'gpt-test', preferredModel: 'gpt-test', reasoningEffort: 'medium', fastMode: false,
    permissionMode: 'full-access', rateLimitBehavior: 'queue', extraInstructions: '',
  }
}

/** Event-loop turns, not wall-clock time: resolves once `ready` holds. */
async function until(ready: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !ready(); turn++) await new Promise((resolve) => setImmediate(resolve))
  expect(ready()).toBe(true)
}

function isReportFor(senderThreadId: string): (request: AgentRunRequest) => boolean {
  return (request) => request.conversation?.kind === 'resume' && request.conversation.threadId === senderThreadId
    && request.prompt.includes('[session report v2')
}

/** The reports in one prompt the sender's model received. */
function reportsIn(prompt: string): SessionReport[] {
  return (parseOrchestrationItems(prompt) ?? []).flatMap((item) => item.type === 'report' ? [item.report] : [])
}

/** The reports the sender's model received, one per run it was woken for. */
function reportRuns(backend: Backend, senderThreadId: string): string[] {
  return backend.requests.filter(isReportFor(senderThreadId)).map((request) => request.prompt)
}

/** Sessions with their turns open: targets solus-target (and solus-second), sender
 *  solus-sender. The orchestrator names them by session id; the fake provider
 *  runs them on threads thread-1 (and thread-3) and thread-2. */
async function sessions(options: { secondTarget?: boolean; claude?: Backend; claudeSender?: boolean } = {}) {
  const backend = new Backend()
  const backends = new Map<AgentId, Backend>([['codex', backend]])
  if (options.claude) backends.set('claude-code', options.claude)
  const plane = new sessionRuntimeModule.SessionRuntime(backends)
  plane.on('error', () => {})
  const orchestrator = runtime.orchestrateSessions(plane)
  const updates: AgentConversationUpdate[] = []
  /** The sender's queued prompts, by queue id, as its clients see them. */
  const senderQueue = new Set<string>()
  plane.on('event', (sessionId: string, event: NormalizedEvent) => {
    if (sessionId !== 'solus-sender') return
    if (event.type === 'agent_conversation_update') updates.push(event.update)
    if (event.type === 'prompt_queued') senderQueue.add(event.queueId)
    if (event.type === 'prompt_dequeued') senderQueue.delete(event.queueId)
  })
  const open = async (sessionId: string, prompt: string) => {
    const lifecycle = await plane.runTurn({
      target: { kind: 'new-session' }, sessionId, input: { ...input(), provider: sessionId === 'solus-sender' && options.claudeSender ? 'claude-code' : 'codex' }, tools: [],
      options: { prompt, promptSource: 'agent' },
    })
    await lifecycle.agentSessionId
  }
  await open('solus-target', 'start')
  await open('solus-sender', 'coordinate')
  if (options.secondTarget) await open('solus-second', 'start too')
  return { backend, plane, orchestrator, updates, senderQueue }
}

describe('session orchestration', () => {
  test('a message waits behind a busy target, runs, and its reply wakes the sender once', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'follow up', delivery: 'queue', notify: true })
      expect(sent.disposition).toBe('queued')
      expect(updates.map((update) => update.phase)).toEqual(['dispatched', 'accepted'])
      expect(updates[0]).toMatchObject({ messageId: sent.exchangeId, sessionId: 'solus-target', prompt: 'follow up' })
      expect(updates[1]).toMatchObject({ state: 'queued' })
      expect(orchestrator.progressOf(sent.exchangeId)).toEqual({ state: 'queued' })
      // The sender stays running while it waits for a reply its model will read.
      expect(orchestrator.isWaitingForAgents('solus-sender')).toBe(true)

      backend.complete('thread-1', 'first')
      await backend.started(3)
      await until(() => updates.some((update) => update.phase === 'accepted' && update.state === 'running'))
      expect(orchestrator.progressOf(sent.exchangeId)).toEqual({ state: 'running' })

      backend.complete('thread-1', 'second')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.at(-1)).toMatchObject({ phase: 'settled', messageId: sent.exchangeId, status: 'completed', replyText: 'second' })
      expect(orchestrator.isWaitingForAgents('solus-sender')).toBe(false)

      // The sender's own turn ends; the one report that waited for it runs.
      backend.complete('thread-2', 'coordinated')
      await backend.run(isReportFor('thread-2'))
      expect(reportsIn(reportRuns(backend, 'thread-2')[0]!)).toEqual([
        { messageId: sent.exchangeId, sessionId: 'solus-target', link: expect.stringContaining('sessionId=solus-target'), provider: 'codex', model: 'gpt-test', status: 'completed', durationMs: expect.any(Number), outputs: [], reply: 'second' },
      ])
    } finally {
      plane.shutdown()
    }
  })

  test('retrying an accepted request uses the same exchange and does not queue more work', async () => {
    const { plane, orchestrator, updates } = await sessions()
    try {
      const message = { prompt: 'implement once', delivery: 'queue' as const, notify: true, requestId: 'implementation-1' }
      const first = await orchestrator.send('solus-sender', 'solus-target', message)
      const second = await orchestrator.send('solus-sender', 'solus-target', message)
      expect(second.exchangeId).toBe(first.exchangeId)
      expect(updates.filter((update) => update.phase === 'dispatched')).toHaveLength(1)
      await expect(orchestrator.send('solus-sender', 'solus-target', { ...message, prompt: 'different work' })).rejects.toThrow('different work')
      expect(orchestrator.readExchange('solus-target', first.exchangeId)).toBeUndefined()
    } finally { plane.shutdown() }
  })

  test('a message to a session that does not exist is refused before the card shows it', async () => {
    const { plane, orchestrator, updates } = await sessions()
    try {
      await expect(orchestrator.send('solus-sender', 'solus-missing', { prompt: 'hello', delivery: 'queue', notify: true })).rejects.toThrow('not found')
      expect(updates).toEqual([])
      expect(orchestrator.progressOf('never-sent')).toBeUndefined()
    } finally {
      plane.shutdown()
    }
  })

  test("a target's question is shown to the sender and answered there, without waking the sender's model", async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'which branch?', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      const questions = [{ id: 'branch', question: 'Which branch?', options: [{ label: 'main' }], multiSelect: false }]
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      await until(() => updates.some((update) => update.phase === 'awaiting_input'))
      expect(updates.find((update) => update.phase === 'awaiting_input')).toEqual({
        phase: 'awaiting_input', sessionId: 'solus-target', messageId: sent.exchangeId,
        request: { kind: 'question', question: { questionId: 'q1', questions } },
      })
      // A reloaded card learns the request from the host.
      expect(orchestrator.progressOf(sent.exchangeId)).toMatchObject({ state: 'awaiting_input', request: { kind: 'question' } })

      // Only the sender waiting on that turn, and the target itself, may answer it.
      expect(orchestrator.mayAnswer('solus-sender', 'solus-target')).toBe(true)
      expect(orchestrator.mayAnswer('solus-target', 'solus-target')).toBe(true)
      expect(orchestrator.mayAnswer('solus-stranger', 'solus-target')).toBe(false)

      // The person's answer, from the sender's card or the target's own tab.
      expect(await plane.inputRequests.respondToQuestion('solus-target', 'q1', { branch: 'main' }, HOST_ACTOR)).toBe(true)
      expect(updates.find((update) => update.phase === 'answered')).toEqual({
        phase: 'answered', sessionId: 'solus-target', messageId: sent.exchangeId, answerText: 'Which branch? → main',
      })

      backend.complete('thread-1', 'shipped on main')
      await until(() => updates.some((update) => update.phase === 'settled'))
      backend.complete('thread-2')
      await backend.run(isReportFor('thread-2'))
      // The report says what was asked and answered.
      expect(reportsIn(reportRuns(backend, 'thread-2')[0]!)[0]).toMatchObject({
        outputs: [{ kind: 'question', question: 'Which branch?', answer: 'main' }],
        reply: 'shipped on main',
      })
    } finally {
      plane.shutdown()
    }
  })

  test('a result names the works and changed files the turn produced, never their content', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'write it up', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      backend.send('thread-1', { type: 'work_created', workId: 'work-1', title: 'Design', docType: 'doc', content: '' })
      backend.send('thread-1', { type: 'session_changed_files_updated', paths: [] })
      backend.send('thread-1', { type: 'session_changed_files_updated', paths: ['src/a.ts'] })
      backend.complete('thread-1', 'written')
      await until(() => updates.some((update) => update.phase === 'settled'))
      // The card gets the paths to list; the model gets a count.
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({
        messageId: sent.exchangeId,
        outputs: [
          { kind: 'work', workId: 'work-1', title: 'Design', workType: 'doc' },
          { kind: 'changed_files', sessionId: 'solus-target', count: 1, paths: ['src/a.ts'] },
        ],
      })
      backend.complete('thread-2')
      await backend.run(isReportFor('thread-2'))
      const prompt = reportRuns(backend, 'thread-2')[0]!
      expect(prompt).not.toContain('src/a.ts')
      const outputs = reportsIn(prompt)[0]?.outputs
      expect(outputs).toMatchObject([
        { kind: 'work', workId: 'work-1', title: 'Design', workType: 'doc' },
        { kind: 'changed_files', sessionId: 'solus-target', count: 1 },
      ])
      expect(outputs?.[1]).not.toHaveProperty('paths')
    } finally {
      plane.shutdown()
    }
  })

  test('a question the turn ended without an answer to comes back unanswered', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'which branch?', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions: [{ id: 'b', question: 'Which branch?', options: [], multiSelect: false }] })
      await until(() => updates.some((update) => update.phase === 'awaiting_input'))
      backend.complete('thread-1', 'gave up waiting')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({ outputs: [{ kind: 'question', question: 'Which branch?' }] })
      const settled = updates.find((update) => update.phase === 'settled')
      expect(settled?.phase === 'settled' && settled.outputs?.[0]).not.toHaveProperty('answer')
    } finally {
      plane.shutdown()
    }
  })

  test("a session the target starts during the turn is one of the turn's outputs", async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const parent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'split the work', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      const attached = new Promise<string>((resolve) => {
        const onAttached = (sessionId: string, event: NormalizedEvent) => {
          if (sessionId !== 'solus-target' || event.type !== 'agent_conversation_update' || event.update.phase !== 'attached') return
          plane.off('event', onAttached)
          resolve(event.update.sessionId)
        }
        plane.on('event', onAttached)
      })
      const grandchild = await orchestrator.spawn('solus-target', {
        prompt: 'Write the tests', provider: 'codex', modelId: 'gpt-test', reasoningEffort: 'medium', contextWindow: null, cwd: projectDir,
      })
      // The card names the session it chose before the provider started, and
      // the started session keeps that one id.
      expect(await attached).toBe(grandchild.sessionId)
      const grandchildRun = await backend.run((request) => request.prompt === 'Write the tests')
      backend.complete('thread-1', 'split')
      await until(() => orchestrator.readExchange('solus-sender', parent.exchangeId)?.state === 'waiting_for_children')
      expect(updates.some((update) => update.phase === 'settled')).toBe(false)
      backend.complete(backend.threads[backend.requests.indexOf(grandchildRun)]!, 'tests passed')
      await backend.run(isReportFor('thread-1'))
      await until(() => orchestrator.readExchange('solus-sender', parent.exchangeId)?.state === 'running')
      backend.complete('thread-1', 'reviewed the test result')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({
        outputs: [{ kind: 'session', sessionId: grandchild.sessionId, title: 'Write the tests' }],
      })
    } finally {
      plane.shutdown()
    }
  })

  test("a target's turn that leaves work running answers with the turn the finished work wakes", async () => {
    // WHY: a Codex turn ends while a command it started still runs. Its first
    // reply is interim; the sender must hear the turn that command's result wakes.
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'run the suite', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.completeInBackground('thread-1', 'suite started in the background')
      await until(() => orchestrator.readExchange('solus-sender', sent.exchangeId)?.state === 'waiting_for_children')
      expect(updates.some((update) => update.phase === 'settled')).toBe(false)

      backend.background.delete('thread-1')
      backend.send('thread-1', { type: 'background_task_settled', taskId: 'cmd-1', toolUseId: 'cmd-1', status: 'completed' })
      backend.emit('background-task-completed', 'thread-1', 'The suite finished: 12 passed.', 'background-command')
      await backend.run((request) => request.prompt.includes('The suite finished: 12 passed.'))
      await until(() => orchestrator.readExchange('solus-sender', sent.exchangeId)?.state === 'running')
      backend.complete('thread-1', 'all 12 tests passed')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({
        messageId: sent.exchangeId, status: 'completed', replyText: 'all 12 tests passed',
      })
    } finally { plane.shutdown() }
  })

  test('background work that ends without a wake settles the request with the turn that left it running', async () => {
    // WHY: a stopped or killed task wakes nobody; the request must not stay open forever.
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'run the suite', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.completeInBackground('thread-1', 'suite started in the background')
      await until(() => orchestrator.readExchange('solus-sender', sent.exchangeId)?.state === 'waiting_for_children')

      backend.background.delete('thread-1')
      backend.send('thread-1', { type: 'background_task_settled', taskId: 'cmd-1', toolUseId: 'cmd-1', status: 'stopped' })
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({
        messageId: sent.exchangeId, status: 'completed', replyText: 'suite started in the background',
      })
    } finally { plane.shutdown() }
  })

  test('stopping a parent between child results ends its incoming request', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      const parent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'coordinate work', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      const child = await orchestrator.spawn('solus-target', {
        prompt: 'Review', provider: 'codex', modelId: 'gpt-test', reasoningEffort: 'medium', contextWindow: null, cwd: projectDir,
      })
      backend.complete('thread-1', 'waiting on review')
      await until(() => orchestrator.readExchange('solus-sender', parent.exchangeId)?.state === 'waiting_for_children')
      expect(await orchestrator.stop('solus-sender', 'solus-target')).toBe(true)
      expect(orchestrator.readExchange('solus-sender', parent.exchangeId)).toMatchObject({ state: 'settled', outcome: 'interrupted' })
      expect(orchestrator.readExchange('solus-target', child.exchangeId)?.deliveryState).toBe('disposed')
    } finally { plane.shutdown() }
  })

  // WHY: a parent whose turn ended while its children work is not finished and
  // not idle. It waits in 'background', as for any other work it waits on: every
  // client, and a client that joins later, sees the same wait; the watchdog does
  // not call it dead; and only the last report, or a Stop, ends the wait.
  describe('a sender that waits on reports', () => {
    const review = { prompt: 'Review', provider: 'codex' as const, modelId: 'gpt-test', reasoningEffort: 'medium' as const, contextWindow: null }

    /** The sender starts a child (thread-3) and ends its turn while the child works. */
    async function waitingSender() {
      const run = await sessions()
      const statuses: string[] = []
      run.plane.on('event', (sessionId: string, event: NormalizedEvent) => {
        if (sessionId === 'solus-sender' && event.type === 'status_change') statuses.push(event.status)
      })
      const started = await run.orchestrator.spawn('solus-sender', { ...review, cwd: projectDir })
      await run.backend.started(3)
      run.backend.complete('thread-2', 'waiting on the review')
      await until(() => run.plane.activeSessions.get('solus-sender')?.status === 'background')
      return { ...run, statuses, started }
    }

    test('waits in background, survives the watchdog, and the report wakes it', async () => {
      const { backend, plane, statuses, started } = await waitingSender()
      try {
        const watched = plane.watchers.watchSession({ sessionId: 'solus-sender', attachRuntime: true }, 'client')
        expect(watched.runtime?.status).toBe('background')
        plane.statuses.checkActiveRuns()
        plane.statuses.checkActiveRuns()
        expect(plane.activeSessions.get('solus-sender')?.status).toBe('background')

        backend.complete('thread-3', 'reviewed')
        await backend.run(isReportFor('thread-2'))
        await backend.started(4)
        expect(reportsIn(reportRuns(backend, 'thread-2')[0]!).map((report) => report.messageId)).toEqual([started.exchangeId])
        backend.complete('thread-2', 'all done')
        await until(() => !plane.activeSessions.has('solus-sender'))
        // The turn that waited never reads as completed: only the woken turn completes.
        expect(statuses).toEqual(['background', 'running', 'completed'])
      } finally {
        plane.shutdown()
      }
    })

    test('a Stop ends the wait as interrupted, and no report wakes the sender', async () => {
      const { backend, plane, orchestrator, statuses, started } = await waitingSender()
      try {
        expect(plane.stopSession('solus-sender', decider())).toBe(true)
        expect(plane.activeSessions.has('solus-sender')).toBe(false)
        await until(() => orchestrator.readExchange('solus-sender', started.exchangeId)?.state === 'settled')
        await until(() => !plane.statuses.isSessionBusy(started.sessionId))
        expect(reportRuns(backend, 'thread-2')).toEqual([])
        expect(statuses).toEqual(['background', 'interrupted'])
      } finally {
        plane.shutdown()
      }
    })

    test('the background Stop stops the child and settles the sender as completed', async () => {
      const { backend, plane, statuses, started } = await waitingSender()
      try {
        expect(await plane.stopBackgroundTasks('solus-sender')).toBe(true)
        await until(() => !plane.activeSessions.has('solus-sender'))
        await until(() => !plane.statuses.isSessionBusy(started.sessionId))
        expect(backend.handles.has('thread-3')).toBe(false)
        expect(reportRuns(backend, 'thread-2')).toEqual([])
        expect(statuses).toEqual(['background', 'completed'])
      } finally {
        plane.shutdown()
      }
    })
  })

  test('a turn that changed no files reports no changed-files output', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'just read', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.send('thread-1', { type: 'session_changed_files_updated', paths: [] })
      backend.complete('thread-1', 'read it')
      await until(() => updates.some((update) => update.phase === 'settled'))
      const settled = updates.find((update) => update.phase === 'settled')
      expect(settled?.phase === 'settled' && settled.outputs).toBeFalsy()
    } finally {
      plane.shutdown()
    }
  })

  test('a long reply reaches the sender cut, pointing at the rest', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'dump it', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.complete('thread-1', 'y'.repeat(ORCHESTRATION_LIMITS.reply * 3))
      backend.complete('thread-2')
      await backend.run(isReportFor('thread-2'))
      const prompt = reportRuns(backend, 'thread-2')[0]!
      // The guidance, the head, and the session's link go with the cut reply.
      expect(prompt.length).toBeLessThan(ORCHESTRATION_LIMITS.reply + 1_500)
      expect(reportsIn(prompt)[0]!.reply).toContain(`read_session_exchange exchange_id=${sent.exchangeId}`)
    } finally {
      plane.shutdown()
    }
  })

  test('results that wait behind one busy sender wake it once, together', async () => {
    const { backend, plane, orchestrator, updates } = await sessions({ secondTarget: true })
    try {
      const toFirst = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'part one', delivery: 'queue', notify: true })
      const toSecond = await orchestrator.send('solus-sender', 'solus-second', { prompt: 'part two', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      backend.complete('thread-3')
      await backend.started(5)
      backend.complete('thread-1', 'one done')
      backend.complete('thread-3', 'two done')
      await until(() => updates.filter((update) => update.phase === 'settled').length === 2)
      // Both reports queued behind the sender's open turn, merged into one prompt.
      await until(() => [toFirst, toSecond].every((sent) => orchestrator.progressOf(sent.exchangeId)?.state === 'reply_queued'))

      backend.complete('thread-2')
      await backend.run(isReportFor('thread-2'))
      expect(reportsIn(reportRuns(backend, 'thread-2')[0]!).map((report) => [report.messageId, report.reply])).toEqual([
        [toFirst.exchangeId, 'one done'],
        [toSecond.exchangeId, 'two done'],
      ])
    } finally {
      plane.shutdown()
    }
  })

  test.each([true, false])('Claude receives a child report once when steer acceptance is %s', async (acceptsSteers) => {
    const claude = new Backend('claude-code', 'report-parent')
    claude.acceptsSteers = acceptsSteers
    const { backend, plane, orchestrator } = await sessions({ claude, claudeSender: true })
    try {
      const sent = await orchestrator.spawn('solus-sender', {
        prompt: 'child task', provider: 'codex', modelId: 'gpt-test', reasoningEffort: 'medium', contextWindow: null, cwd: projectDir,
      })
      await backend.started(2)
      backend.complete('thread-2', 'child result')
      await until(() => claude.steerOffers.length === 1)
      expect(reportsIn(claude.steerOffers[0]!)).toEqual([
        expect.objectContaining({ messageId: sent.exchangeId, reply: 'child result' }),
      ])
      if (acceptsSteers) {
        await until(() => orchestrator.progressOf(sent.exchangeId)?.state === 'settled')
        expect(plane.scheduler.requestQueue.get('solus-sender')).toBeUndefined()
        expect(claude.requests).toHaveLength(1)
      } else {
        await until(() => orchestrator.progressOf(sent.exchangeId)?.state === 'reply_queued')
        claude.complete('report-parent-1')
        const report = await claude.run(isReportFor('report-parent-1'))
        expect(reportsIn(report.prompt)).toHaveLength(1)
        expect(claude.steerOffers).toHaveLength(1)
      }
    } finally {
      plane.shutdown()
    }
  })

  test('one turn that answers two messages from one sender is one report, naming both', async () => {
    // WHY: a parent that steers twice into one turn read the same reply twice,
    // once per message, in a live session.
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const queued = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'later work', delivery: 'queue', notify: false })
      expect(queued.disposition).toBe('queued')
      const first = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'part one', delivery: 'steer', notify: true })
      const second = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'part two', delivery: 'steer', notify: true })
      expect([first.disposition, second.disposition]).toEqual(['steered', 'steered'])
      backend.complete('thread-1', 'both done')
      await until(() => updates.filter((update) => update.phase === 'settled').length === 2)

      backend.complete('thread-2')
      await backend.run(isReportFor('thread-2'))
      expect(reportRuns(backend, 'thread-2')).toHaveLength(1)
      expect(reportsIn(reportRuns(backend, 'thread-2')[0]!)).toEqual([
        expect.objectContaining({ messageId: first.exchangeId, alsoMessageIds: [second.exchangeId], reply: 'both done' }),
      ])
    } finally {
      plane.shutdown()
    }
  })

  test('a sender that stops its target is not told about its own stop', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      expect(await orchestrator.stop('solus-sender', 'solus-target')).toBe(true)
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'stopped')).toEqual({ phase: 'stopped', sessionId: 'solus-target' })
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({ messageId: sent.exchangeId, status: 'interrupted' })
      backend.complete('thread-2')
      await until(() => !plane.statuses.isSessionBusy('solus-sender'))
      expect(reportRuns(backend, 'thread-2')).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  // WHY: a stop the host did for itself names nobody, so the target's transcript
  // read a bare "Stopped". An agent's stop must say an agent ended the run, and
  // which session it was, so a reader does not think a person or a crash did it.
  test("an agent's stop records a stopped activity that names the stopping session", async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      const recorded: Activity[] = []
      plane.on('event', (sessionId: string, event: NormalizedEvent) => {
        if (sessionId === 'solus-target' && event.type === 'activity') recorded.push(event.activity)
      })
      expect(await orchestrator.stop('solus-sender', 'solus-target')).toBe(true)
      await until(() => recorded.length > 0)
      expect(recorded).toEqual([expect.objectContaining({ kind: 'stopped', subject: { kind: 'session', id: 'solus-target' }, by: expect.objectContaining({ kind: 'agent', sessionId: 'solus-sender' }) })])
    } finally {
      plane.shutdown()
    }
  })

  // plans/004-shared-host-collaboration.md D12: Stop ends the running turn only.
  test('a message queued behind a stopped turn stays open and runs next', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const first = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      const second = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'then this', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      expect(await orchestrator.stop('solus-sender', 'solus-target')).toBe(true)
      await until(() => updates.some((update) => update.phase === 'settled' && update.messageId === first.exchangeId))
      expect(updates.some((update) => update.phase === 'settled' && update.messageId === second.exchangeId)).toBe(false)
      await backend.started(4)
      expect(backend.requests.at(-1)?.prompt).toContain('then this')
    } finally {
      plane.shutdown()
    }
  })

  test("a person's plan approval answers the plan's own permission, in place", async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'plan it', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      backend.send('thread-1', planEvent())
      await until(() => updates.some((update) => update.phase === 'awaiting_input'))
      expect(updates.find((update) => update.phase === 'awaiting_input')).toMatchObject({
        messageId: sent.exchangeId,
        request: { kind: 'plan', plan: { questionId: 'plan-q', planToolUseId: 'tool-plan', title: 'Ship the parser', blocking: true } },
      })

      const recorded: Activity[] = []
      plane.on('event', (sessionId: string, event: NormalizedEvent) => {
        if (sessionId === 'solus-target' && event.type === 'activity') recorded.push(event.activity)
      })
      expect(await orchestrator.decidePlan('solus-sender', 'solus-target', 'approve', decider())).toBe(true)
      // WHY: the decision is the deciding person's, recorded once on the target
      // session as it would be in that session (plans/012 §5); the permission it
      // answers is part of the decision, not a second row.
      // A plan is named by its session, not its provider thread (docs/plans/session-identity.md).
      expect(recorded).toEqual([expect.objectContaining({ kind: 'plan_decided', planId: 'solus-target__tool-plan', decision: 'accepted', by: BY })])
      // The event's own allow id — Claude says `allow`, Codex `accept`.
      expect(backend.permissions.permissionAnswers).toEqual([{ questionId: 'plan-q', optionId: 'allow-plan' }])
      expect(updates.find((update) => update.phase === 'answered')).toMatchObject({ messageId: sent.exchangeId, answerText: 'Approved the plan' })
      const stored = await annotations.loadAnnotations('local', 'solus-target', 'tool-plan')
      expect(stored?.status).toBe('accepted')
    } finally {
      plane.shutdown()
    }
  })

  test('asking for changes keeps the same message: the revised plan is its reply', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'plan it', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      backend.send('thread-1', planEvent())
      await until(() => updates.some((update) => update.phase === 'awaiting_input'))

      // Without a comment there is nothing to revise against.
      expect(await orchestrator.decidePlan('solus-sender', 'solus-target', 'request_changes', decider(), '  ')).toBe(false)
      expect(await orchestrator.decidePlan('solus-sender', 'solus-target', 'request_changes', decider(), 'Cover the error path')).toBe(true)
      expect(backend.permissions.permissionAnswers).toEqual([{ questionId: 'plan-q', optionId: 'deny-plan' }])
      // The sender's card shows what the person asked for.
      expect(updates.find((update) => update.phase === 'answered')).toEqual({
        phase: 'answered', sessionId: 'solus-target', messageId: sent.exchangeId, answerText: 'Asked for changes to the plan: Cover the error path',
      })
      // The revision waits behind the turn that held the plan, in plan mode.
      backend.complete('thread-1', 'held plan ended')
      await backend.started(4)
      const revision = backend.requests[3]!
      expect(revision.prompt).toBe('Please revise the plan with these comments:\n\nCover the error path')
      expect(revision.permissionMode).toBe('plan')
      // The run that held the plan ended without ending the message.
      expect(updates.filter((update) => update.phase === 'settled')).toEqual([])

      backend.complete('thread-1', 'revised plan')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.filter((update) => update.phase === 'settled')).toEqual([
        expect.objectContaining({ messageId: sent.exchangeId, status: 'completed', replyText: 'revised plan' }),
      ])
      const stored = await annotations.loadAnnotations('local', 'solus-target', 'tool-plan')
      expect(stored?.status).toBe('rejected')
      expect(stored?.comments.at(-1)).toMatchObject({ comment: 'Cover the error path', author: BY })
    } finally {
      plane.shutdown()
    }
  })

  test('a plan whose turn already ended cannot be decided', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'plan it', delivery: 'queue', notify: true })
      backend.complete('thread-1')
      await backend.started(3)
      // Codex reports its plan with no permission to hold the turn open.
      backend.send('thread-1', { ...planEvent(), options: [] })
      backend.complete('thread-1', 'here is the plan')
      await until(() => updates.some((update) => update.phase === 'settled'))

      const requestsBefore = backend.requests.length
      expect(await orchestrator.decidePlan('solus-sender', 'solus-target', 'approve', decider())).toBe(false)
      expect(backend.requests).toHaveLength(requestsBefore)
    } finally {
      plane.shutdown()
    }
  })

  test('a session that sent the target nothing cannot decide its plan', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      backend.send('thread-1', planEvent())
      expect(await orchestrator.decidePlan('solus-sender', 'solus-target', 'approve', decider())).toBe(false)
      expect(backend.permissions.permissionAnswers).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  test('a restart tells a parent its child was interrupted, and an independent session tells nobody', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const orchestrator = runtime.orchestrateSessions(plane)
    try {
      const cwd = projectDir
      indexer.persistIndexedSessionStart('solus-parent', 'codex', cwd, cwd, 'gpt-test', 'medium')
      indexer.persistIndexedSessionStart('solus-child', 'codex', cwd, cwd, 'gpt-test', 'medium', null, null, {
        parentSessionId: 'solus-parent', rootSessionId: 'solus-parent', depth: 1, messageId: 'm0', createdAt: Date.now(),
      })
      // An independent session has no delegation: it reports to nobody.
      indexer.persistIndexedSessionStart('solus-launched', 'codex', cwd, cwd, 'gpt-test', 'medium')

      orchestrator.reportChildrenInterruptedByRestart(['solus-launched', 'solus-child'])
      await backend.started(1)
      expect(backend.requests).toHaveLength(1)
      expect(backend.requests[0]!.conversation).toEqual({ kind: 'resume', threadId: 'solus-parent' })
      expect(reportsIn(backend.requests[0]!.prompt)).toEqual([
        expect.objectContaining({ messageId: 'm0', sessionId: 'solus-child', status: 'interrupted' }),
      ])
    } finally {
      plane.shutdown()
    }
  })
})

test('a session that a sender on another host started is recorded under that sender', async () => {
  // WHY: the session lists of a host leave out a session with a parent, and
  // show it in its parent's tree. A session started for a sender on another
  // host has no delegation here, only its place; without the parent in its
  // record it shows as a row of its own on this host.
  const backend = new Backend()
  const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
  plane.on('error', () => {})
  try {
    const started = await plane.dispatch.createSession({
      sessionId: 'remote-child', prompt: 'Work for a sender on another host.', provider: 'codex', modelId: 'gpt-test',
      reasoningEffort: 'medium', contextWindow: null, cwd: projectDir, codebaseId: null,
      place: { parentSessionId: 'sender-on-a', rootSessionId: 'root-on-a', depth: 2 },
    }, HOST_ACTOR)
    expect(started.sessionId).toBe('remote-child')
    const { getSessionRecord } = await import('@solus/server/data/sessions/session-records')
    const { ANY_ORGANIZATION } = await import('@solus/server/admission/principal')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await getSessionRecord(ANY_ORGANIZATION, 'remote-child')).toMatchObject({ parentSessionId: 'sender-on-a', rootSessionId: 'root-on-a' })
  } finally {
    plane.shutdown()
  }
})

test('an idle parent receives a child report while another child is still working', async () => {
  const { backend, plane, orchestrator } = await sessions({ secondTarget: true })
  try {
    const first = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'part one', delivery: 'queue', notify: true })
    const second = await orchestrator.send('solus-sender', 'solus-second', { prompt: 'part two', delivery: 'queue', notify: true })
    backend.complete('thread-2', 'workers started')
    backend.complete('thread-1')
    backend.complete('thread-3')
    await backend.started(5)

    backend.complete('thread-1', 'one done')
    await backend.run(isReportFor('thread-2'))
    expect(reportsIn(reportRuns(backend, 'thread-2')[0]!).map((report) => report.messageId)).toEqual([first.exchangeId])
    expect(orchestrator.isWaitingForAgents('solus-sender')).toBe(true)

    await backend.started(6)
    backend.complete('thread-2', 'one result reviewed')
    backend.complete('thread-3', 'two done')
    await backend.run((request) => isReportFor('thread-2')(request)
      && reportsIn(request.prompt).some((report) => report.messageId === second.exchangeId))
    expect(reportsIn(reportRuns(backend, 'thread-2')[1]!).map((report) => report.messageId)).toEqual([second.exchangeId])
  } finally {
    plane.shutdown()
  }
})

// WHY: a parent that starts sessions together must not spend one model turn on
// each session that ends (docs/plans/meta-thread.md). The reports of one
// start_sessions call reach it in one prompt, when the last session ends, and
// that prompt asks for the final report. A session that needs the person does
// not wait: it wakes the parent at once, and the reports that waited go along.
describe('the sessions of one start_sessions call', () => {
  const order = (prompt: string) => ({ prompt, provider: 'codex' as const, modelId: 'gpt-test', reasoningEffort: 'medium' as const, contextWindow: null, cwd: projectDir, codebaseId: null })

  /** Two children of solus-sender on thread-3 and thread-4, started as one batch; the sender's own turn has ended. */
  async function batch() {
    const started = await sessions()
    const { backend, orchestrator } = started
    const [first, second] = await Promise.all([
      orchestrator.spawn('solus-sender', order('part one'), 0, undefined, undefined, 'batch-1'),
      orchestrator.spawn('solus-sender', order('part two'), 0, undefined, undefined, 'batch-1'),
    ])
    await backend.started(4)
    backend.complete('thread-2', 'workers started')
    const threadOf = (sessionId: string) => backend.threads[backend.requests.findIndex((request) => request.prompt.includes(sessionId === first!.sessionId ? 'part one' : 'part two'))]!
    return { ...started, first: first!, second: second!, threadOf }
  }

  test('wake the parent once, together, when the last one ends', async () => {
    const { backend, plane, orchestrator, updates, first, second, threadOf } = await batch()
    try {
      backend.complete(threadOf(first.sessionId), 'Update: finished part one.\none done')
      await until(() => updates.some((update) => update.phase === 'settled'))
      // The card shows the session done; the parent's model is not woken for it.
      expect(orchestratorRuns(backend, 'thread-2')).toEqual([])
      // The person sees the line the session wrote for them, live and after a reload, while its report waits.
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({ messageId: first.exchangeId, updateLine: 'finished part one.' })
      expect(orchestrator.progressOf(first.exchangeId)).toEqual({ state: 'reply_queued', updateLine: 'finished part one.' })
      expect(orchestrator.standingOf('solus-sender')).toContain('done: finished part one.')
      expect(orchestrator.isWaitingForAgents('solus-sender')).toBe(true)

      backend.complete(threadOf(second.sessionId), 'Update: finished part two.\ntwo done')
      await orchestratorRun(backend, 'thread-2')
      const [prompt, ...more] = orchestratorRuns(backend, 'thread-2')
      expect(more).toEqual([])
      expect(reportsIn(prompt!).map((report) => [report.messageId, report.reply])).toEqual([
        [first.exchangeId, 'Update: finished part one.\none done'],
        [second.exchangeId, 'Update: finished part two.\ntwo done'],
      ])
      expect(prompt).toContain('All your sessions are done: give the final report.')
      // The last session's report wakes the parent, so the parent tells the person: no line shows for it.
      expect(updates.filter((update) => update.phase === 'settled').map((update) => update.phase === 'settled' && update.updateLine)).toEqual(['finished part one.', undefined])
      expect(reportsIn(prompt!).map((report) => report.updateShown)).toEqual([true, undefined])
    } finally {
      plane.shutdown()
    }
  })

  test('a question wakes the parent at once, with the report that waited and what still works', async () => {
    const { backend, plane, updates, first, second, threadOf } = await batch()
    try {
      backend.complete(threadOf(first.sessionId), 'one done')
      await until(() => updates.some((update) => update.phase === 'settled'))
      backend.send(threadOf(second.sessionId), { type: 'question_request', questionId: 'q1', questions: [{ id: 'db', question: 'Which database?', options: [{ label: 'SQLite' }], multiSelect: false }] })
      await orchestratorRun(backend, 'thread-2')
      const prompt = orchestratorRuns(backend, 'thread-2')[0]!
      expect(parseOrchestrationItems(prompt)?.map((item) => item.type)).toEqual(['report', 'notice'])
      expect(prompt).toContain('1 of your sessions still works: give a short update')
    } finally {
      plane.shutdown()
    }
  })

  test('a parent that stops the last session of the batch itself still gets the report that waited', async () => {
    const { backend, plane, orchestrator, updates, first, second } = await batch()
    try {
      const threadOfFirst = backend.threads[backend.requests.findIndex((request) => request.prompt.includes('part one'))]!
      backend.complete(threadOfFirst, 'one done')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(await orchestrator.stop('solus-sender', second.sessionId)).toBe(true)
      await orchestratorRun(backend, 'thread-2')
      expect(reportsIn(orchestratorRuns(backend, 'thread-2')[0]!).map((report) => report.messageId)).toEqual([first.exchangeId])
    } finally {
      plane.shutdown()
    }
  })

  test('a stopped parent is not told later about a report that waited', async () => {
    const { backend, plane, orchestrator, updates, first, threadOf } = await batch()
    try {
      backend.complete(threadOf(first.sessionId), 'one done')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(orchestrator.progressOf(first.exchangeId)?.state).toBe('reply_queued')
      orchestrator.cancelSentBy('solus-sender')
      await until(() => orchestrator.progressOf(first.exchangeId)?.state === 'settled')
      expect(orchestratorRuns(backend, 'thread-2')).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  test('each report names its session with the link that shows as the session chip', async () => {
    const { backend, plane, first, second, threadOf } = await batch()
    try {
      backend.complete(threadOf(first.sessionId), 'one done')
      backend.complete(threadOf(second.sessionId), 'two done')
      await orchestratorRun(backend, 'thread-2')
      const links = reportsIn(orchestratorRuns(backend, 'thread-2')[0]!).map((report) => report.link)
      expect(links.map((link) => parseSessionHref(/\((session:[^)]+)\)$/.exec(link ?? '')?.[1] ?? '')?.sessionId)).toEqual([first.sessionId, second.sessionId])
    } finally {
      plane.shutdown()
    }
  })
})

/** Resolves once the orchestrator has woken the sender's model. */
async function orchestratorRun(backend: Backend, senderThreadId: string): Promise<void> {
  await backend.run((request) => request.conversation?.kind === 'resume' && request.conversation.threadId === senderThreadId
    && parseOrchestrationItems(request.prompt) !== null)
}

/** Every prompt the sender's model received that the orchestrator wrote. */
function orchestratorRuns(backend: Backend, senderThreadId: string): string[] {
  return backend.requests
    .filter((request) => request.conversation?.kind === 'resume' && request.conversation.threadId === senderThreadId)
    .map((request) => request.prompt)
    .filter((prompt) => parseOrchestrationItems(prompt) !== null)
}

// WHY: a person who stops a session means to stop the work it set going. The
// sessions it started and that still work for it stop with it, down the tree,
// whatever their provider. A host stop (a plan accepted, an agent's
// stop_session) stops only its own session, and a child that finished its
// parent's work is not the parent's to stop.
describe('a person stopping a parent', () => {
  const child = (provider: AgentId) => ({
    prompt: `Work on ${provider}`, provider, modelId: 'gpt-test', reasoningEffort: 'medium' as const, contextWindow: null, cwd: projectDir,
  })

  test('stops the Claude child it started and the Codex grandchild that child started', async () => {
    const claude = new Backend('claude-code', 'claude-thread')
    const { backend, plane, orchestrator } = await sessions({ claude })
    try {
      const started = await orchestrator.spawn('solus-sender', child('claude-code'))
      await claude.started(1)
      const grandchild = await orchestrator.spawn(started.sessionId, child('codex'))
      await backend.started(3)
      expect(plane.statuses.isSessionBusy(started.sessionId)).toBe(true)
      expect(plane.statuses.isSessionBusy(grandchild.sessionId)).toBe(true)

      expect(plane.stopSession('solus-sender', decider())).toBe(true)
      await until(() => !plane.statuses.isSessionBusy(started.sessionId) && !plane.statuses.isSessionBusy(grandchild.sessionId))
      expect(claude.handles.size).toBe(0)
      expect(backend.handles.has('thread-3')).toBe(false)
      await until(() => orchestrator.readExchange('solus-sender', started.exchangeId)?.state === 'settled'
        && orchestrator.readExchange(started.sessionId, grandchild.exchangeId)?.state === 'settled')
      expect(orchestrator.readExchange('solus-sender', started.exchangeId)).toMatchObject({ state: 'settled', outcome: 'interrupted' })
      expect(orchestrator.readExchange(started.sessionId, grandchild.exchangeId)).toMatchObject({ state: 'settled', outcome: 'interrupted' })
      // A session the parent did not start keeps running.
      expect(plane.statuses.isSessionBusy('solus-target')).toBe(true)
    } finally {
      plane.shutdown()
    }
  })

  test('a host stop leaves the children running', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      const started = await orchestrator.spawn('solus-sender', child('codex'))
      await backend.started(3)
      expect(plane.stopSession('solus-sender', HOST_ACTOR)).toBe(true)
      await until(() => !plane.statuses.isSessionBusy('solus-sender'))
      expect(plane.statuses.isSessionBusy(started.sessionId)).toBe(true)
    } finally {
      plane.shutdown()
    }
  })

  test('a child that finished its work and now runs for another session keeps running', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      const started = await orchestrator.spawn('solus-sender', child('codex'))
      await backend.started(3)
      backend.complete('thread-3', 'done')
      await until(() => orchestrator.readExchange('solus-sender', started.exchangeId)?.state === 'settled')
      await orchestrator.send('solus-target', started.sessionId, { prompt: 'another job', delivery: 'queue', notify: false })
      await until(() => plane.statuses.isSessionBusy(started.sessionId))

      expect(plane.stopSession('solus-sender', decider())).toBe(true)
      await until(() => !plane.statuses.isSessionBusy('solus-sender'))
      expect(plane.statuses.isSessionBusy(started.sessionId)).toBe(true)
    } finally {
      plane.shutdown()
    }
  })
})

// WHY: the user spends most of the time in the parent, so the parent must hear
// at once when a child is blocked on a person — but never act on a question
// that is already answered, never be told twice about one request, and never
// be told about a child it launched without asking to hear back.
describe('notices to the parent', () => {
  const questions = [{ id: 'db', question: 'Which database?', options: [{ label: 'SQLite' }, { label: 'Postgres' }], multiSelect: false }]

  test('an idle parent is woken at once by a question, with the question and no more', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'pick a database', delivery: 'queue', notify: true })
      backend.complete('thread-2', 'waiting on the child')
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      await orchestratorRun(backend, 'thread-2')
      const [item] = parseOrchestrationItems(orchestratorRuns(backend, 'thread-2')[0]!)!
      expect(item).toEqual({ type: 'notice', notice: {
        messageId: sent.exchangeId, sessionId: 'solus-target', provider: 'codex',
        kind: 'question', questionId: 'q1', questions: [{ question: 'Which database?', options: ['SQLite', 'Postgres'] }],
      } })
    } finally {
      plane.shutdown()
    }
  })

  test('a question answered before a busy parent reads it is taken back; the report says how it ended', async () => {
    const { backend, plane, orchestrator, senderQueue } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'pick a database', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      await until(() => orchestrator.progressOf(sent.exchangeId)?.state === 'awaiting_input')
      await until(() => senderQueue.size === 1)
      expect(await plane.inputRequests.respondToQuestion('solus-target', 'q1', { db: 'SQLite' }, HOST_ACTOR)).toBe(true)
      await until(() => senderQueue.size === 0)

      backend.complete('thread-1', 'using SQLite')
      backend.complete('thread-2', 'coordinated')
      await backend.run(isReportFor('thread-2'))
      const prompts = orchestratorRuns(backend, 'thread-2')
      expect(prompts).toHaveLength(1)
      expect(parseOrchestrationItems(prompts[0]!)).toEqual([{ type: 'report', report: expect.objectContaining({
        outputs: [{ kind: 'question', question: 'Which database?', answer: 'SQLite' }],
        reply: 'using SQLite',
      }) }])
    } finally {
      plane.shutdown()
    }
  })

  test('a notice and a report that wait for one busy parent reach it together, in order', async () => {
    const { backend, plane, orchestrator, senderQueue } = await sessions({ secondTarget: true })
    try {
      const toFirst = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'pick a database', delivery: 'queue', notify: true })
      const toSecond = await orchestrator.send('solus-sender', 'solus-second', { prompt: 'write docs', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      backend.complete('thread-3', 'first')
      await backend.started(5)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      await until(() => senderQueue.size === 1)
      backend.complete('thread-3', 'docs written')
      await until(() => [toFirst, toSecond].some((sent) => orchestrator.progressOf(sent.exchangeId)?.state === 'reply_queued'))
      // Still one queued prompt: the report merged into the notice's.
      expect(senderQueue.size).toBe(1)

      backend.complete('thread-2', 'coordinated')
      await orchestratorRun(backend, 'thread-2')
      expect(parseOrchestrationItems(orchestratorRuns(backend, 'thread-2')[0]!)?.map((item) => item.type)).toEqual(['notice', 'report'])
    } finally {
      plane.shutdown()
    }
  })

  test('a parent that launched a child without asking to hear back is never told', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'go', delivery: 'queue', notify: false })
      backend.complete('thread-2', 'launched')
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      // The card still shows it for a person.
      await until(() => updates.some((update) => update.phase === 'awaiting_input'))
      expect(await plane.inputRequests.respondToQuestion('solus-target', 'q1', { db: 'SQLite' }, HOST_ACTOR)).toBe(true)
      backend.complete('thread-1', 'done')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(orchestratorRuns(backend, 'thread-2')).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  test('a plan notice names the plan and never carries its text', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'plan it', delivery: 'queue', notify: true })
      backend.complete('thread-2', 'waiting')
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.send('thread-1', planEvent())
      await orchestratorRun(backend, 'thread-2')
      const prompt = orchestratorRuns(backend, 'thread-2')[0]!
      expect(prompt).not.toContain('1. Parse')
      expect(parseOrchestrationItems(prompt)).toEqual([{ type: 'notice', notice: expect.objectContaining({
        kind: 'plan', title: 'Ship the parser', planToolUseId: 'tool-plan', questionId: 'plan-q',
      }) }])
    } finally {
      plane.shutdown()
    }
  })
})

// WHY: most work is async, but a parent sometimes cannot continue without the
// answer. A waiting call gets the outcome as its own result — the report, or the
// notice that the child is blocked — and then nothing else is queued for it, so
// the parent never reads one outcome twice. When the time runs out the call
// returns and the child keeps going: a wait never stops the work.
describe('waiting for an outcome inside the call', () => {
  const questions = [{ id: 'db', question: 'Which database?', options: [], multiSelect: false }]

  test('a turn that ends in time is the call\'s result, and no report is queued', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      backend.complete('thread-1', 'first')
      await until(() => !backend.handles.has('thread-1'))
      const sending = orchestrator.send('solus-sender', 'solus-target', { prompt: 'quick check', delivery: 'queue', notify: true, waitMs: 60_000 })
      await backend.started(3)
      backend.complete('thread-1', 'checked')
      const sent = await sending
      expect(sent.waited).toEqual({ type: 'report', report: expect.objectContaining({ messageId: sent.exchangeId, status: 'completed', reply: 'checked' }) })
      // The card still settles.
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({ messageId: sent.exchangeId, replyText: 'checked' })
      backend.complete('thread-2', 'done')
      await until(() => !plane.statuses.isSessionBusy('solus-sender'))
      expect(orchestratorRuns(backend, 'thread-2')).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  test('a question ends the wait at once with its notice; the report still comes later', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      backend.complete('thread-1', 'first')
      await until(() => !backend.handles.has('thread-1'))
      const sending = orchestrator.send('solus-sender', 'solus-target', { prompt: 'pick one', delivery: 'queue', notify: true, waitMs: 60_000 })
      await backend.started(3)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      const sent = await sending
      expect(sent.waited).toEqual({ type: 'notice', notice: expect.objectContaining({ kind: 'question', questionId: 'q1' }) })

      expect(await plane.inputRequests.respondToQuestion('solus-target', 'q1', { db: 'SQLite' }, HOST_ACTOR)).toBe(true)
      backend.complete('thread-1', 'using SQLite')
      backend.complete('thread-2', 'waiting')
      await orchestratorRun(backend, 'thread-2')
      // Only the report: the notice already reached the caller.
      expect(parseOrchestrationItems(orchestratorRuns(backend, 'thread-2')[0]!)?.map((item) => item.type)).toEqual(['report'])
    } finally {
      plane.shutdown()
    }
  })

  test('when the time runs out the call returns, the child keeps running, and the report comes later', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      backend.complete('thread-1', 'first')
      await until(() => !backend.handles.has('thread-1'))
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true, waitMs: 1 })
      expect(sent.waited).toBeNull()
      await backend.started(3)
      expect(backend.handles.has('thread-1')).toBe(true)
      backend.complete('thread-1', 'long job done')
      backend.complete('thread-2', 'moved on')
      await orchestratorRun(backend, 'thread-2')
      expect(reportsIn(orchestratorRuns(backend, 'thread-2')[0]!).map((report) => report.reply)).toEqual(['long job done'])
    } finally {
      plane.shutdown()
    }
  })

  test("a parent whose turn ends while its call still waits is woken once by the late report", async () => {
    // pingdotgg/t3code#32573: the waiting call outlived the parent's turn
    // (a Stop, an interrupt, a provider tool timeout). The late report then
    // went to a call nobody read, and the idle parent was never woken.
    const { backend, plane, orchestrator } = await sessions()
    try {
      backend.complete('thread-1', 'first')
      await until(() => !backend.handles.has('thread-1'))
      const sending = orchestrator.send('solus-sender', 'solus-target', { prompt: 'slow check', delivery: 'queue', notify: true, waitMs: 60_000 })
      await backend.started(3)
      backend.complete('thread-2', 'gave up waiting')
      // The call ends with the turn, without the report.
      expect((await sending).waited).toBeNull()
      await until(() => !plane.statuses.isSessionBusy('solus-sender'))

      backend.complete('thread-1', 'slow check done')
      await orchestratorRun(backend, 'thread-2')
      expect(orchestratorRuns(backend, 'thread-2').map((prompt) => reportsIn(prompt).map((report) => report.reply)))
        .toEqual([['slow check done']])
    } finally {
      plane.shutdown()
    }
  })

  test('a turn that answers a message is asked to end with a summary; an ordinary turn is not', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'do the part', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      const answering = await backend.run((request) => request.prompt === 'do the part')
      expect(answering.systemPrompt).toContain(runtimeModule.ANSWERING_ANOTHER_SESSION)
      expect(backend.requests[0]!.systemPrompt ?? '').not.toContain(runtimeModule.ANSWERING_ANOTHER_SESSION)
      // A worker that watched its own pull request would wake later with no one
      // to answer; the session that sent the work watches it instead.
      expect(answering.systemPrompt).toContain('Do not watch or poll a pull request for that session')
      expect(backend.requests[0]!.systemPrompt ?? '').not.toContain('Do not watch or poll a pull request')
      // A worker's question parks until a person opens its card, and the sender
      // only asked for the work: it decides what it can, and an ordinary turn may ask.
      expect(answering.systemPrompt).toContain('Do not stop to ask a question you can settle yourself')
      expect(backend.requests[0]!.systemPrompt ?? '').not.toContain('Do not stop to ask a question')
    } finally {
      plane.shutdown()
    }
  })
})

// WHY: a report's reply is what the parent acts on. It must be this turn's own
// reply, never an earlier turn's, and a turn that failed without a word must
// say why — found in a live test, where a provider refused the model and the
// parent read only "no final assistant reply".
describe('how a turn ended', () => {
  const message = (role: string, content: string) => ({ role, content, timestamp: 1 }) as SessionLoadMessage

  test('reads the tail of a transcript when it holds the last prompt', async () => {
    // WHY: this runs when a turn settles with no reply, and a long session's
    // whole transcript is a large read for its last few lines.
    const limits: Array<number | undefined> = []
    const ending = await lastTurnEnding(async (limit) => {
      limits.push(limit)
      return [message('user', 'go'), message('assistant', 'done')]
    })
    expect(ending).toEqual({ reply: 'done' })
    expect(limits).toHaveLength(1)
    expect(limits[0]).toBeGreaterThan(0)
  })

  test('reads the whole transcript when a full tail cut the turn', async () => {
    // WHY: a long turn can end in tool rows past its last words. The reply is
    // older than the tail, and a report with no reply would say nothing.
    const toolRows = Array.from({ length: 500 }, () => message('assistant', ''))
    const whole = [message('user', 'go'), message('assistant', 'the reply'), ...toolRows]
    const ending = await lastTurnEnding(async (limit) => limit ? whole.slice(-limit) : whole)
    expect(ending).toEqual({ reply: 'the reply' })
  })

  test("reads only the last turn's reply, and the error a failed turn stopped on", () => {
    const earlier = [
      { role: 'user', content: 'first job', timestamp: 1 },
      { role: 'assistant', content: 'first job done', timestamp: 2 },
    ]
    expect(runtimeModule.turnEnding(earlier)).toEqual({ reply: 'first job done' })
    const failed = [
      ...earlier,
      { role: 'user', content: 'second job', timestamp: 3 },
      { role: 'system', content: 'Error: {"message":"The model is not supported."}', timestamp: 4 },
    ]
    expect(runtimeModule.turnEnding(failed)).toEqual({ error: 'Error: {"message":"The model is not supported."}' })
    // A subagent's words are not the turn's reply.
    expect(runtimeModule.turnEnding([{ role: 'user', content: 'go', timestamp: 1 }, { role: 'assistant', content: 'inner', parentToolUseId: 't1', timestamp: 2 }])).toEqual({})
  })
})

// WHY: a child parked on its provider's rate limit can wait hours. The card and
// the parent must say so at once instead of showing "working"; the parked turn
// must resume on its own with its message still open; and the parent — which
// can itself be limited — must lose nothing that was sent to it meanwhile.
describe('rate limits', () => {
  const inAnHour = () => Math.ceil((Date.now() + 3_600_000) / 1000) * 1000

  // WHY: a limit resumes on its own, so it needs no judgment from the parent.
  // The card shows it; the parent's model is not woken for it.
  test('a child parked on a limit shows it on the card, wakes nobody, and resumes on its own', async () => {
    const { backend, plane, orchestrator, updates, senderQueue } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      const parkedForReset: string[] = []
      plane.on('event', (sessionId: string, event: NormalizedEvent) => {
        if (sessionId === 'solus-target' && event.type === 'prompt_queued' && event.reason === 'rate_limit') parkedForReset.push(event.queueId)
      })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      const resetsAt = inAnHour()
      backend.rateLimit('thread-1', resetsAt)
      await until(() => updates.some((update) => update.phase === 'rate_limited'))
      const limited = updates.find((update) => update.phase === 'rate_limited')
      expect(limited).toMatchObject({ messageId: sent.exchangeId, sessionId: 'solus-target', limitType: 'Codex 5h' })
      // The reset the provider stated, give or take Codex's send buffer.
      expect(limited?.phase === 'rate_limited' && limited.resetsAt! >= resetsAt).toBe(true)
      expect(orchestrator.progressOf(sent.exchangeId)).toMatchObject({ state: 'rate_limited' })
      // Parked, not ended: nothing settled. The message waits in the child's
      // queue for the reset — not on a decision nobody at the child's tab makes.
      expect(updates.some((update) => update.phase === 'settled')).toBe(false)
      expect(parkedForReset).toHaveLength(1)
      expect(senderQueue.size).toBe(0)

      // The limit ends: the same message runs again.
      expect(plane.rateLimitPark.resolveRateLimit({ session: { sessionId: 'solus-target' } } as IpcContext, 'send_now', HOST_ACTOR)).toBe(true)
      await backend.started(4)
      const parkedAt = updates.findIndex((update) => update.phase === 'rate_limited')
      await until(() => updates.findLastIndex((update) => update.phase === 'accepted' && update.state === 'running') > parkedAt)
      expect(senderQueue.size).toBe(0)
      backend.complete('thread-1', 'finished after the reset')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({ messageId: sent.exchangeId, status: 'completed', replyText: 'finished after the reset' })

      backend.complete('thread-2')
      await orchestratorRun(backend, 'thread-2')
      expect(parseOrchestrationItems(orchestratorRuns(backend, 'thread-2')[0]!)?.map((item) => item.type)).toEqual(['report'])
    } finally {
      plane.shutdown()
    }
  })

  test('a message to a held child says the limit holds it, and the sender can release the hold', async () => {
    // WHY: "Queued" reads as "runs next", but a limit holds the message until the
    // reset, perhaps for days. When the person resets the limit, the host cannot
    // see it, so the sender must be able to release the hold as Send now does.
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      const resetsAt = inAnHour()
      backend.rateLimit('thread-1', resetsAt)
      await until(() => updates.some((update) => update.phase === 'rate_limited'))

      const resent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'continue', delivery: 'queue', notify: true })
      expect(resent.disposition).toBe('queued')
      expect(resent.rateLimitHold).toMatchObject({ limitType: 'Codex 5h' })
      expect(resent.rateLimitHold!.resetsAt! >= resetsAt).toBe(true)

      expect(orchestrator.releaseRateLimit('solus-sender', 'solus-target')).toBe(true)
      // The held job runs first, then the message that waited behind it.
      await backend.started(4)
      // A session that works is not held: a release must not set it idle.
      expect(orchestrator.releaseRateLimit('solus-sender', 'solus-target')).toBe(false)
      expect(plane.activeSessions.get('solus-target')?.status).toBe('running')
      backend.complete('thread-1', 'job done')
      await backend.started(5)
    } finally {
      plane.shutdown()
    }
  })

  test('a message that releases the hold is not held itself', async () => {
    // WHY: the person said the limit is reset, so the message must not wait for the old reset time.
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.rateLimit('thread-1', inAnHour())
      await until(() => updates.some((update) => update.phase === 'rate_limited'))

      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'continue', delivery: 'queue', notify: true, releaseRateLimit: true })
      expect(sent.rateLimitReleased).toBe(true)
      expect(sent.rateLimitHold).toBeUndefined()
      await backend.started(4)
    } finally {
      plane.shutdown()
    }
  })

  // WHY: the person sees each session's card and update line. When they talk
  // to the parent, its model must know the same facts, or it contradicts the
  // thread: a limit it was not woken for, and a report that waits for its batch.
  test("the parent's own turn is told where its sessions stand", async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      expect(orchestrator.standingOf('solus-sender')).toBeNull()
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      backend.complete('thread-2', 'waiting')
      backend.complete('thread-1', 'first')
      await backend.started(3)
      expect(orchestrator.standingOf('solus-sender')).toContain('sessionId=solus-target')
      expect(orchestrator.standingOf('solus-sender')).toContain('still works')
      backend.rateLimit('thread-1', inAnHour())
      await until(() => updates.some((update) => update.phase === 'rate_limited'))
      expect(orchestrator.standingOf('solus-sender')).toContain('paused by a rate limit until')
      // No prompt woke the parent for the limit.
      expect(orchestratorRuns(backend, 'thread-2')).toEqual([])

      // The person's own message to the parent carries it.
      await plane.runTurn({ target: { kind: 'session', sessionId: 'solus-sender' }, sessionId: 'solus-sender', input: input(), tools: [], options: { prompt: 'how is it going?', promptSource: 'user' } })
      const asked = await backend.run((request) => request.prompt === 'how is it going?')
      expect(asked.systemPrompt).toContain('Sessions you started, as the user sees them now:')
      expect(asked.systemPrompt).toContain('paused by a rate limit until')
    } finally {
      plane.shutdown()
    }
  })

  test('a person stopping the parked child from its own tab settles the message interrupted', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'long job', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      backend.rateLimit('thread-1', inAnHour())
      await until(() => updates.some((update) => update.phase === 'rate_limited'))
      expect(plane.rateLimitPark.resolveRateLimit({ session: { sessionId: 'solus-target' } } as IpcContext, 'stop', HOST_ACTOR)).toBe(true)
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(updates.find((update) => update.phase === 'settled')).toMatchObject({ messageId: sent.exchangeId, status: 'interrupted' })
    } finally {
      plane.shutdown()
    }
  })

  test('a parent parked on its own limit receives every report once it resumes', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      await orchestrator.send('solus-sender', 'solus-target', { prompt: 'part one', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(3)
      // The parent's own turn hits the limit and parks.
      backend.rateLimit('thread-2', inAnHour())
      backend.complete('thread-1', 'part one done')
      await until(() => updates.some((update) => update.phase === 'settled'))
      expect(orchestratorRuns(backend, 'thread-2')).toEqual([])

      expect(plane.rateLimitPark.resolveRateLimit({ session: { sessionId: 'solus-sender' } } as IpcContext, 'send_now', HOST_ACTOR)).toBe(true)
      // The parent's own parked turn runs first; the report waits behind it.
      await backend.run((request) => request.conversation?.kind === 'resume' && request.conversation.threadId === 'thread-2' && request.prompt === 'coordinate')
      await until(() => backend.handles.has('thread-2'))
      backend.complete('thread-2', 'coordinated')
      await orchestratorRun(backend, 'thread-2')
      expect(reportsIn(orchestratorRuns(backend, 'thread-2')[0]!).map((report) => report.reply)).toEqual(['part one done'])
    } finally {
      plane.shutdown()
    }
  })
})

// WHY: an answer is a person's decision for one session. Delivered to another
// session, it runs that session's tool or picks its branch without anyone
// having seen the question — so the host sends it only to the session that is
// waiting on that exact question, once, while its turn still waits.
describe('answer routing', () => {
  const questions = [{ id: 'branch', question: 'Which branch?', options: [{ label: 'main' }], multiSelect: false }]

  test('an answer goes only to the session waiting on that question, and only once', async () => {
    const { backend, plane, orchestrator } = await sessions({ secondTarget: true })
    try {
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      await until(() => plane.inputRequests.pendingInputEventsForSession('solus-target').length === 1)

      // Named for a session that is not waiting on it: refused, nothing reaches a provider.
      expect(orchestrator.mayAnswer('solus-second', 'solus-second')).toBe(true)
      expect(await plane.inputRequests.respondToQuestion('solus-second', 'q1', { branch: 'main' }, HOST_ACTOR)).toBe(false)
      expect(backend.permissions.questionAnswers).toEqual([])

      expect(await plane.inputRequests.respondToQuestion('solus-target', 'q1', { branch: 'main' }, HOST_ACTOR)).toBe(true)
      expect(backend.permissions.questionAnswers).toEqual([{ questionId: 'q1', answers: { branch: 'main' } }])

      // The other surface answers second: refused, the first answer stands.
      expect(await plane.inputRequests.respondToQuestion('solus-target', 'q1', { branch: 'dev' }, HOST_ACTOR)).toBe(false)
      expect(backend.permissions.questionAnswers).toHaveLength(1)
    } finally {
      plane.shutdown()
    }
  })

  test('a permission answer is refused for another session and after its turn ended', async () => {
    const { backend, plane } = await sessions({ secondTarget: true })
    try {
      backend.send('thread-1', {
        type: 'permission_request', questionId: 'p1', toolName: 'Bash', toolInput: { command: 'rm -rf build' },
        options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }],
      })
      await until(() => plane.inputRequests.pendingInputEventsForSession('solus-target').length === 1)
      expect(plane.inputRequests.respondToPermission('solus-second', 'p1', 'allow', undefined, HOST_ACTOR)).toBe(false)
      expect(backend.permissions.permissionAnswers).toEqual([])

      // The turn ends while the request waits: the answer has nothing left to reach.
      backend.complete('thread-1', 'gave up')
      await until(() => !plane.statuses.isSessionBusy('solus-target'))
      expect(plane.inputRequests.respondToPermission('solus-target', 'p1', 'allow', undefined, HOST_ACTOR)).toBe(false)
      expect(backend.permissions.permissionAnswers).toEqual([])
    } finally {
      plane.shutdown()
    }
  })

  test('a conversation may answer only its own requests and those of a session it sent work to', async () => {
    const { backend, plane, orchestrator } = await sessions({ secondTarget: true })
    try {
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'which branch?', delivery: 'queue', notify: true })
      backend.complete('thread-1', 'first')
      await backend.started(4)
      backend.send('thread-1', { type: 'question_request', questionId: 'q1', questions })
      await until(() => orchestrator.progressOf(sent.exchangeId)?.state === 'awaiting_input')
      expect(orchestrator.mayAnswer('solus-sender', 'solus-target')).toBe(true)
      expect(orchestrator.mayAnswer('solus-sender', 'solus-target')).toBe(true)
      // A session the sender sent nothing to, and a session that sent nothing.
      expect(orchestrator.mayAnswer('solus-sender', 'solus-second')).toBe(false)
      expect(orchestrator.mayAnswer('solus-second', 'solus-target')).toBe(false)
    } finally {
      plane.shutdown()
    }
  })
})

function planEvent(): Extract<NormalizedEvent, { type: 'plan' }> {
  return {
    type: 'plan',
    planContent: '# Ship the parser\n\n1. Parse\n2. Test',
    planFilePath: '',
    questionId: 'plan-q',
    planToolUseId: 'tool-plan',
    options: [
      { id: 'allow-plan', kind: 'allow', label: 'Approve' },
      { id: 'deny-plan', kind: 'deny', label: 'Keep planning' },
    ],
  }
}

// WHY: parity with T3 Code's thread tools. A sender that sees its target go the
// wrong way restarts it with one message; a sender can move a message to another
// model, or hand the session to another provider when its own is out of usage.
describe('a sender that restarts or moves a session', () => {
  test('a restart stops the turn in progress, and the new message runs next and reports', async () => {
    const { backend, plane, orchestrator, updates } = await sessions()
    try {
      const running = backend.handles.get('thread-1')!
      const sent = await orchestrator.send('solus-sender', 'solus-target', { prompt: 'use the other approach', delivery: 'queue', notify: true, restart: true })
      expect(running.abortController.signal.aborted).toBe(true)
      await backend.run((request) => request.prompt.includes('use the other approach'))
      await until(() => backend.handles.has('thread-1'))
      backend.complete('thread-1', 'done the other way')
      // The stop settled the sender's earlier messages, never this one.
      await until(() => updates.some((update) => update.phase === 'settled' && update.messageId === sent.exchangeId))
      expect(updates.find((update) => update.phase === 'settled' && update.messageId === sent.exchangeId)).toMatchObject({ status: 'completed', replyText: 'done the other way' })
    } finally {
      plane.shutdown()
    }
  })

  test('a message on another model of the same provider runs on that model', async () => {
    const { backend, plane, orchestrator } = await sessions()
    try {
      backend.complete('thread-1', 'first')
      await orchestrator.send('solus-sender', 'solus-target', {
        prompt: 'think harder', delivery: 'queue', notify: false, model: { provider: 'codex', modelId: 'gpt-larger', reasoningEffort: 'high' },
      })
      const request = await backend.run((candidate) => candidate.prompt.includes('think harder'))
      expect(request).toMatchObject({ model: 'gpt-larger', reasoningEffort: 'high' })
    } finally {
      plane.shutdown()
    }
  })

  test('a message on another provider hands the session off to it', async () => {
    const claude = new Backend('claude-code', 'claude-thread')
    const { backend, plane, orchestrator } = await sessions({ claude })
    // The handoff reads the old thread's history to carry its context.
    Object.assign(backend, { loadSessionPage: async () => ({ messages: [{ role: 'user', content: 'start', timestamp: 1 }, { role: 'assistant', content: 'first', timestamp: 2 }], before: null }) })
    try {
      backend.complete('thread-1', 'first')
      await orchestrator.send('solus-sender', 'solus-target', {
        prompt: 'continue on claude', delivery: 'queue', notify: false, model: { provider: 'claude-code', modelId: 'claude-test', reasoningEffort: 'medium' },
      })
      const request = await claude.run((candidate) => candidate.prompt.includes('continue on claude'))
      expect(request.model).toBe('claude-test')
      expect(backend.requests.some((candidate) => candidate.prompt.includes('continue on claude'))).toBe(false)
      // The session's thread is Claude's now; later messages continue there.
      const { resolveSessionLineageById } = await import('@solus/server/data/sessions/session-lineage')
      await until(() => resolveSessionLineageById('solus-target')?.active.provider === 'claude-code')
      await claude.started(1)
      claude.complete('claude-thread-1', 'on claude')
      await until(() => !plane.statuses.isSessionBusy('solus-target'))
    } finally {
      plane.shutdown()
    }
  })
})

// WHY: an agent forks a session with fork_session and starts the fork with
// send_session. Its first message must start a new provider thread from the
// source at the fork point, as a person's first prompt in a fork does, never
// continue the fork's own empty thread.
test('a message to a new fork starts it from the source thread at the fork point', async () => {
  const { backend, plane, orchestrator } = await sessions()
  const { forkSessionFromResponse } = await import('@solus/server/execution/sessions/session-forks')
  const { HOST_ACTOR: host } = await import('@solus/server/admission/actor')
  Object.assign(backend, { loadSessionPage: async () => ({
    messages: [{ role: 'user', content: 'start', timestamp: 1 }, { role: 'assistant', content: 'first', forkPointId: 'point-1', timestamp: 2 }], before: null,
  }) })
  try {
    backend.complete('thread-1', 'first')
    const { upsertOwnSessionRecord } = await import('@solus/server/data/sessions/session-records')
    await upsertOwnSessionRecord({ sessionId: 'solus-target', provider: 'codex', projectPath: projectDir, cwd: projectDir, title: 'Target', lastActivityAt: Date.now() })
    const forkId = crypto.randomUUID()
    const reads = { sessionInfo: (id: string) => plane.history.getSessionInfo(id), loadPage: () => { throw new Error('unused') } }
    await forkSessionFromResponse(plane, { sessionId: 'solus-target', sourceThreadId: 'thread-1', targetSessionId: forkId, pointId: 'point-1' }, { actor: host, reads })
    await orchestrator.send('solus-sender', forkId, { prompt: 'try the other branch', delivery: 'queue', notify: false })
    const request = await backend.run((candidate) => candidate.prompt.includes('try the other branch'))
    expect(request.conversation).toMatchObject({ kind: 'fork', sourceThreadId: 'thread-1', pointId: 'point-1' })
  } finally {
    plane.shutdown()
  }
})
