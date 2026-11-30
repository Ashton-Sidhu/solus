import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { HOST_ACTOR } from '@solus/server/admission/actor'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import { runToolClient } from './helpers/run-tool-client'
import type { AgentBackend, PermissionResponder, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunRequest, AgentRunSessionState } from '@solus/server/execution/agents/agent-runner'
import type { AgentMetadata, NormalizedEvent, SessionRunInput } from '@solus/contracts/types'
// Imported after the node:sqlite mock below: the normalizer's imports reach the database.
let CodexTurnNormalizer: typeof import('@solus/server/execution/agents/codex/codex-event-normalizer').CodexTurnNormalizer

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
  dataDir = mkdtempSync(join(tmpdir(), 'solus-control-plane-watch-attach-'))
  process.env.SOLUS_DATA_DIR = dataDir
  CodexTurnNormalizer = (await import('@solus/server/execution/agents/codex/codex-event-normalizer')).CodexTurnNormalizer
  sessionRuntimeModule = await import('@solus/server/execution/session-runtime')
  metricsDb = await import('@solus/server/data/insights/metrics-db')
  db = await import('@solus/server/db')
})

afterEach(() => {
  metricsDb.closeMetricsDb()
  db.closeDb()
  // Each test's backend names its first thread thread-1; a thread registered by
  // an earlier test would belong to that test's session.
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dataDir, `solus.db${suffix}`), { force: true })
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

class Backend extends EventEmitter implements AgentBackend {
  readonly id = 'codex' as const
  readonly metadata: AgentMetadata = { id: 'codex', label: 'Codex', models: [], defaultModel: 'gpt-test' }
  readonly permissions = new Permissions()
  readonly handles = new Map<string, RunHandle>()
  readonly pending = new Set<RunHandle>()
  starts = 0
  allowSteering = false
  beforeInit?: Promise<void>
  launchReached?: () => void
  steeredPrompts: string[] = []

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    const threadId = (request.conversation?.kind === 'resume' ? request.conversation.threadId : null) ?? `thread-${this.starts + 1}`
    let resolve!: () => void
    let reject!: (error: Error) => void
    const handle: RunHandle = {
      agentSessionId: (request.conversation?.kind === 'resume' ? request.conversation.threadId : null) ?? null,
      // A real backend names the Solus session on its handle; session_init reads it.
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
    this.pending.add(handle)
    this.starts++
    this.launchReached?.()
    queueMicrotask(async () => {
      if (this.beforeInit) {
        sessionState?.reportStartupPhase?.('mcp')
        await this.beforeInit
      }
      handle.agentSessionId = threadId
      this.pending.delete(handle)
      this.handles.set(threadId, handle)
      this.emit('normalized', threadId, {
        type: 'session_init', sessionId: threadId, model: 'gpt-executed', skills: [],
      } satisfies NormalizedEvent)
    })
    return handle
  }

  complete(threadId: string): void {
    const handle = this.handles.get(threadId)!
    this.emit('normalized', threadId, {
      type: 'task_complete', result: 'done', costUsd: 0, durationMs: 1, numTurns: 1, usage: {}, sessionId: threadId,
    } satisfies NormalizedEvent)
    handle._resolveRun()
    this.handles.delete(threadId)
    this.emit('exit', threadId, 0, null)
  }

  getSessionHandle(sessionId: string): RunHandle | undefined { return this.handles.get(sessionId) }
  getPendingHandles(): RunHandle[] { return [...this.pending] }
  cancelSession(): boolean { return false }
  isSessionRunning(sessionId: string): boolean { return this.handles.has(sessionId) }
  async steerSession(sessionId: string, options: { prompt: string }): Promise<RunHandle | null> {
    if (!this.allowSteering) return null
    this.steeredPrompts.push(options.prompt)
    return this.handles.get(sessionId) ?? null
  }
  loadHistory(): Promise<never[]> { return Promise.resolve([]) }
  loadSessionSkills(): Promise<never[]> { return Promise.resolve([]) }
  getEnrichedError() { return { message: 'failed', isError: true, stderrTail: [] } }
}

function input(): SessionRunInput {
  return {
    provider: 'codex', agentSessionId: null, forked: false, workingDirectory: process.cwd(), projectPath: process.cwd(),
    gitContext: null, worktreeBaseBranch: null, contextWindow: null,
    model: 'gpt-requested', preferredModel: 'gpt-requested', reasoningEffort: 'medium', fastMode: false,
    permissionMode: 'supervised', rateLimitBehavior: 'queue', extraInstructions: '',
  }
}

describe.serial('SessionRuntime watchSession runtime attach', () => {
  test('a joining client receives the current provider step before a thread exists', async () => {
    const backend = new Backend()
    const launch = Promise.withResolvers<void>()
    const initialize = Promise.withResolvers<void>()
    backend.launchReached = launch.resolve
    backend.beforeInit = initialize.promise
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    const sessionId = 'startup-before-provider-thread'
    const delivered: NormalizedEvent[] = []
    plane.on('event', (_id, event: NormalizedEvent, options?: { only?: string }) => {
      if (options?.only === 'joining-client') delivered.push(event)
    })
    try {
      const running = plane.runTurn({
        target: { kind: 'new-session' }, sessionId, input: input(), tools: [],
        options: { prompt: 'inspect it', promptSource: 'typed' },
      })
      await launch.promise
      await Promise.resolve()
      expect(plane.watchers.watchSession({ sessionId, attachRuntime: true }, 'joining-client').runtime?.status).toBe('connecting')
      expect(delivered.filter((event) => event.type === 'provider_startup').at(-1)?.startup)
        .toEqual({ provider: 'codex', phase: 'mcp' })
      initialize.resolve()
      const lifecycle = await running
      const { agentSessionId } = await lifecycle.agentSessionId
      backend.complete(agentSessionId)
      await lifecycle.done
    } finally {
      initialize.resolve()
      plane.shutdown()
    }
  })

  test('an answer steers an active Codex turn without stopping it', async () => {
    const backend = new Backend()
    backend.allowSteering = true
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: 'async-steer-session', input: input(), tools: [],
        options: { prompt: 'inspect it', promptSource: 'typed' },
      })
      await lifecycle.agentSessionId
      backend.emit('normalized', 'thread-1', {
        type: 'question_request', questionId: 'codex-async:thread-1:steer-question', responseMode: 'message',
        questions: [{ id: '0', question: 'Which package?', options: [], multiSelect: false }],
      } satisfies NormalizedEvent)
      expect(await plane.inputRequests.respondToQuestion('async-steer-session', 'codex-async:thread-1:steer-question', { '0': 'pnpm' }, HOST_ACTOR)).toBe(true)
      expect(backend.steeredPrompts).toEqual(['Which package?\npnpm'])
      expect(backend.starts).toBe(1)
      expect(plane.statuses.liveSessionStatus('async-steer-session')).toBe('running')
      backend.complete('thread-1')
      await lifecycle.done
    } finally { plane.shutdown() }
  })

  test('native async question survives turn end and its answer resumes Codex', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const events: NormalizedEvent[] = []
    plane.on('event', (_sessionId, event: NormalizedEvent) => events.push(event))
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: 'async-question-session', input: input(), tools: [],
        options: { prompt: 'inspect it', promptSource: 'typed' },
      })
      await lifecycle.agentSessionId
      const [question] = new CodexTurnNormalizer({ planMode: false }).push({
        method: 'item/completed', params: {
          threadId: 'thread-1', item: {
            type: 'agentMessage', id: 'question-1', delivery: 'async', text: 'Which package?',
            questions: [{ title: 'Which package?', options: [] }],
          },
        },
      })
      expect(question?.type).toBe('question_request')
      if (question?.type !== 'question_request') throw new Error('Codex async question was not normalized')
      backend.emit('normalized', 'thread-1', question)
      expect(plane.statuses.liveSessionStatus('async-question-session')).toBe('running')
      expect(plane.attention.get('thread-1')?.kind).toBe('question')
      expect(plane.watchers.watchSession({ sessionId: 'async-question-session'}, 'first').pendingQuestions)
        .toEqual([{ questionId: question.questionId, questions: question.questions, responseMode: 'message' }])

      backend.complete('thread-1')
      await lifecycle.done
      expect(plane.attention.get('thread-1')?.kind).toBe('question')
      expect(plane.watchers.watchSession({ sessionId: 'async-question-session', attachRuntime: true }, 'second'))
        .toMatchObject({ runtime: null, pendingQuestions: [{ questionId: question.questionId }] })
      expect(await plane.inputRequests.respondToQuestion('async-question-session', question.questionId, { '0': 'pnpm' }, HOST_ACTOR)).toBe(true)
      expect(backend.starts).toBe(2)
      expect(plane.watchers.watchSession({ sessionId: 'async-question-session'}, 'third').pendingQuestions)
        .toBeUndefined()
      expect(events).toContainEqual(expect.objectContaining({
        type: 'question_answered', answer: expect.objectContaining({ questionId: question.questionId }),
      }))
      expect(events).toContainEqual(expect.objectContaining({
        type: 'user_message', via: 'question-answer', text: 'Which package?\npnpm',
      }))
      const history = [{ role: 'user', content: 'Which package?\npnpm', timestamp: 1, questionAnswer: undefined as import('@solus/contracts/types').QuestionAnswer | undefined }]
      const questions = await import('@solus/server/data/sessions/async-questions')
      questions.asyncQuestionStore.restoreAnswers('thread-1', history)
      expect(history[0].questionAnswer?.answers).toEqual({ '0': 'pnpm' })
      const questionEventsBeforeReplay = events.filter((event) => event.type === 'question_request').length
      backend.emit('normalized', 'thread-1', question)
      expect(events.filter((event) => event.type === 'question_request')).toHaveLength(questionEventsBeforeReplay)
      expect(await plane.inputRequests.respondToQuestion('async-question-session', question.questionId, { '0': 'npm' }, HOST_ACTOR)).toBe(false)
      backend.complete('thread-1')
    } finally { plane.shutdown() }
  })

  test('another session answers a pending question through MCP and is named in its activity', async () => {
    const { solusToolbox } = await import('@solus/server/execution/agents/tools/solus-toolbox')
    const { setSessionController } = await import('@solus/server/execution/agents/tools/session-tools')
    const backend = new Backend()
    backend.allowSteering = true
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const sessionId = 'asking-session'
    const trackedActivity = Promise.withResolvers<NormalizedEvent>()
    plane.on('event', (_sessionId, event: NormalizedEvent) => {
      if (event.type === 'activity' && event.activity.kind === 'question_answered') trackedActivity.resolve(event)
    })
    setSessionController({
      getSessionInfo: async () => null,
      loadSessionTail: async () => [],
      liveStatus: () => null,
      pendingInputEvents: (target) => plane.inputRequests.pendingInputEventsForSession(target),
      answerPendingQuestion: (target, id, answers, agent) => plane.inputRequests.respondToQuestion(target, id, answers, HOST_ACTOR, agent),
      loadPlanContent: async () => null,
      listPlans: async () => [],
      invalidatePlanCaches: () => {},
    })
    const client = await runToolClient(Object.values(solusToolbox.sessions), {
      provider: 'claude-code', cwd: dataDir, sessionId: () => 'answering-session',
      abortSignal: new AbortController().signal, emit: () => {},
    })
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId, input: input(), tools: [],
        options: { prompt: 'inspect it', promptSource: 'typed' },
      })
      await lifecycle.agentSessionId
      const questions = [{ id: 'package', question: 'Which package?', options: [{ label: 'pnpm' }], multiSelect: false }]
      backend.emit('normalized', 'thread-1', { type: 'question_request', questionId: 'standard', responseMode: 'message', questions } satisfies NormalizedEvent)
      backend.emit('normalized', 'thread-1', { type: 'question_request', questionId: 'form', kind: 'mcp_form', questions } satisfies NormalizedEvent)
      const call = (action: string, request_id?: string, answers?: Record<string, string>, target = sessionId) => client.callTool({
        name: 'pending_request', arguments: { action, session_id: target, request_id, answers },
      })
      expect((await call('list')).structuredContent).toEqual({ request_ids: ['standard'] })
      expect((await call('read', 'standard')).structuredContent).toEqual({ request_id: 'standard', questions })
      expect((await call('respond', 'form', { package: 'pnpm' })).isError).toBe(true)
      expect((await call('respond', 'standard', { other: 'pnpm' })).isError).toBe(true)
      expect((await call('respond', 'standard', { package: 'pnpm' }, 'other-session')).isError).toBe(true)
      // Close the unrelated form so the provider can take the message in its active turn.
      backend.emit('normalized', 'thread-1', { type: 'permission_resolved', questionId: 'form' } satisfies NormalizedEvent)
      expect((await call('respond', 'standard', { package: 'pnpm' })).structuredContent).toEqual({ request_id: 'standard', answered: true })
      expect((await call('respond', 'standard', { package: 'npm' })).isError).toBe(true)
      expect(backend.steeredPrompts).toEqual(['Which package?\npnpm'])
      expect(await trackedActivity.promise).toMatchObject({
        activity: { by: { kind: 'agent', sessionId: 'answering-session', provider: 'claude-code' } },
      })
      const respondToBackend = mock(() => true)
      backend.permissions.respondToQuestion = respondToBackend
      backend.emit('normalized', 'thread-1', { type: 'question_request', questionId: 'blocking', questions } satisfies NormalizedEvent)
      expect((await call('respond', 'blocking', { package: 'pnpm' })).structuredContent).toEqual({ request_id: 'blocking', answered: true })
      expect(respondToBackend).toHaveBeenCalledWith('blocking', { package: 'pnpm' })
      expect(backend.steeredPrompts).toHaveLength(1)

      const formQuestions = [...questions, { id: 'package_other', question: 'Other', options: [], multiSelect: false }]
      backend.emit('normalized', 'thread-1', {
        type: 'question_request', kind: 'mcp_form', questionId: 'agy-form',
        questions: formQuestions, agentAnswerableForm: { requiredFields: ['package'] },
      } satisfies NormalizedEvent)
      expect((await call('list')).structuredContent).toEqual({ request_ids: ['agy-form'] })
      expect((await call('read', 'agy-form')).structuredContent).toEqual({
        request_id: 'agy-form',
        questions: [{ ...formQuestions[0], required: true }, { ...formQuestions[1], required: false }],
      })
      expect((await call('respond', 'agy-form', { package_other: 'yarn' })).isError).toBe(true)
      expect((await call('respond', 'agy-form', { package: 'pnpm', __action: 'cancel' })).isError).toBe(true)
      expect((await call('respond', 'agy-form', { package: 'made-up' })).isError).toBe(true)
      expect((await call('respond', 'agy-form', { package: 'pnpm' })).structuredContent).toEqual({ request_id: 'agy-form', answered: true })
      expect(respondToBackend).toHaveBeenLastCalledWith('agy-form', { package: 'pnpm' })
      backend.complete('thread-1')
      await lifecycle.done
    } finally {
      await client.close()
      plane.shutdown()
    }
  })

  test('the status feed says a non-blocking question waits on the person until it is dismissed', async () => {
    // WHY: a sidebar row or mobile list item has no transcript. A message-mode
    // question leaves the status at running or completed, so only this fact on
    // `session.statusChanged` tells those readers the session needs input.
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    type StatusEvent = import('@solus/contracts/host-events').HostEventMap['session.statusChanged']
    const feed: Array<{ via: string; event: StatusEvent }> = []
    plane.on('session-status', (event: StatusEvent) => feed.push({ via: 'status', event }))
    plane.on('session-question', (event: StatusEvent) => feed.push({ via: 'question', event }))
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: 'pending-fact-session', input: input(), tools: [],
        options: { prompt: 'inspect it', promptSource: 'typed' },
      })
      await lifecycle.agentSessionId
      feed.length = 0
      backend.emit('normalized', 'thread-1', {
        type: 'question_request', questionId: 'codex-async:thread-1:pending-fact', responseMode: 'message',
        questions: [{ id: '0', question: 'Which package?', options: [], multiSelect: false }],
      } satisfies NormalizedEvent)
      expect(feed).toEqual([{ via: 'question', event: expect.objectContaining({ sessionId: 'pending-fact-session', status: 'running', hasPendingQuestion: true }) }])

      backend.complete('thread-1')
      await lifecycle.done
      expect(feed.at(-1)).toEqual({ via: 'status', event: expect.objectContaining({ status: 'completed', hasPendingQuestion: true }) })

      // An empty answer dismisses the question; the fact goes with it.
      expect(await plane.inputRequests.respondToQuestion('pending-fact-session', 'codex-async:thread-1:pending-fact', {}, HOST_ACTOR)).toBe(true)
      const cleared = feed.at(-1)
      expect(cleared?.via).toBe('question')
      expect(cleared?.event.status).toBe('completed')
      expect(cleared?.event.hasPendingQuestion).toBeUndefined()
    } finally { plane.shutdown() }
  })

  test('an async question survives reopening the host database', async () => {
    const questions = await import('@solus/server/data/sessions/async-questions')
    const event: Extract<NormalizedEvent, { type: 'question_request' }> = {
      type: 'question_request', questionId: 'codex-async:stored-thread:stored-question', responseMode: 'message',
      questions: [{ id: '0', question: 'Which branch?', options: [], multiSelect: false }],
    }
    questions.asyncQuestionStore.saveQuestion('stored-session', 'stored-thread', event)
    db.closeDb()
    expect(questions.asyncQuestionStore.pendingQuestions('stored-session')).toEqual([event])
    expect(questions.asyncQuestionStore.claim('stored-session', event.questionId)).toMatchObject({ agentSessionId: 'stored-thread' })
    questions.asyncQuestionStore.settle(event.questionId, 'dismissed')
    expect(questions.asyncQuestionStore.pendingQuestions('stored-session')).toEqual([])
  })

  test('a watch that asks to attach answers with the live runtime in the same call', async () => {
    // WHY: opening a session used to be a watch followed by a bind, two round
    // trips for one question. The watch carries the bind's answer so a client
    // joining a live session pays one.
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const replayed: Array<{ sessionId: string; event: NormalizedEvent; only?: string }> = []
    plane.on('event', (sessionId, event: NormalizedEvent, options?: { only?: string }) => {
      replayed.push({ sessionId, event, only: options?.only })
    })

    const lifecycle = await plane.runTurn({
      target: { kind: 'new-session' }, sessionId: 'solus-watch-attach', input: input(), tools: [],
      options: { prompt: 'inspect it', promptSource: 'typed' },
    })
    await lifecycle.agentSessionId
    await Promise.resolve()

    const plainWatch = plane.watchers.watchSession({ sessionId: 'solus-watch-attach'}, 'client-plain')
    expect(plainWatch).toEqual({})

    const attached = plane.watchers.watchSession(
      { sessionId: 'solus-watch-attach', attachRuntime: true },
      'client-attached',
    )
    expect(attached.runtime).toMatchObject({
      status: 'running',
      permissionMode: 'supervised',
      modelConfig: { modelId: 'gpt-requested', reasoningEffort: 'medium' },
    })
    // Both clients are watching: the attach did not replace the watch.
    expect(plane.watchers.clientsWatching('solus-watch-attach')).toEqual(expect.arrayContaining(['client-plain', 'client-attached']))

    backend.complete('thread-1')
    await lifecycle.done
    const afterExit = plane.watchers.watchSession(
      { sessionId: 'solus-watch-attach', attachRuntime: true },
      'client-late',
    )
    // Asked and answered: no runtime is a null, never an absent field.
    expect(afterExit.runtime).toBeNull()
    plane.shutdown()
  })
  test('a resumed watch receives only the retained suffix and refuses a cursor from before settlement', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const sessionId = 'resume-active-turn'
    const lifecycle = await plane.runTurn({ target: {kind: 'new-session'}, sessionId, input: input(), tools: [], options: {prompt: 'resume', promptSource: 'typed'} })
    await lifecycle.agentSessionId
    const first: NormalizedEvent = { type: 'assistant_message', text: 'already seen' }
    const second: NormalizedEvent = { type: 'assistant_message', text: 'missed' }
    plane.publish(sessionId, first)
    const afterEvent = plane.eventCursor(first)!
    plane.publish(sessionId, second)
    const delivered: NormalizedEvent[] = []
    plane.on('event', (_sessionId, event, to) => { if (to?.only === 'rejoined') delivered.push(event) })
    expect(plane.watchers.watchSession({sessionId, attachRuntime: true, afterEvent}, 'rejoined').resumed).toBe(true)
    expect(delivered).toContain(second)
    expect(delivered).not.toContain(first)
    expect(plane.watchers.watchSession({sessionId, attachRuntime: true, afterEvent: 'wrong'}, 'other')).toEqual({resumed: false})
    expect(plane.watchers.clientsWatching(sessionId)).not.toContain('other')
    backend.complete('thread-1')
    await lifecycle.done
    expect(plane.watchers.watchSession({sessionId, attachRuntime: true, afterEvent}, 'late')).toEqual({resumed: false})
    plane.shutdown()
  })

  test('reconnect replays delivered blocks without flushing or duplicating a partial paragraph', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const events: Array<{ event: NormalizedEvent; only?: string }> = []
    plane.on('event', (_sessionId, event: NormalizedEvent, options?: { only?: string }) => {
      events.push({ event, only: options?.only })
    })
    try {
      const lifecycle = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: 'reconnect-text', input: input(), tools: [],
        options: { prompt: 'inspect it', promptSource: 'typed' },
      })
      await lifecycle.agentSessionId
      plane.watchers.watchSession({ sessionId: 'reconnect-text' }, 'first')
      backend.emit('normalized', 'thread-1', { type: 'text_chunk', text: 'Complete.\n\nPartial' })
      plane.watchers.unwatchSession('reconnect-text', 'first')
      events.length = 0
      plane.watchers.watchSession({ sessionId: 'reconnect-text', attachRuntime: true }, 'second')
      expect(events.filter(item => item.event.type === 'text_chunk')).toEqual([
        { event: { type: 'text_chunk', text: 'Complete.\n\n', streaming: true }, only: 'second' },
      ])
      events.length = 0
      backend.complete('thread-1')
      await lifecycle.done
      expect(events.filter(item => item.event.type === 'text_chunk')).toEqual([
        { event: { type: 'text_chunk', text: 'Partial', streaming: false }, only: undefined },
      ])
    } finally { plane.shutdown() }
  })

})
