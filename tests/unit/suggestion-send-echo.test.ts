import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import { localOwnerCtx } from './helpers/handler-ctx'
import type { AgentBackend, PermissionResponder, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunRequest, AgentRunSessionState } from '@solus/server/execution/agents/agent-runner'
import type { AgentMetadata, IpcContext, NormalizedEvent, SessionRunInput } from '@solus/contracts/types'
import { SessionSuggestions } from '@solus/server/sharing/session-suggestions'
import { registerSuggestionHandlers } from '@solus/server/transport/handlers/suggestion-handlers'
import { SolusServer } from '@solus/server/transport/server'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// docs/plans/turn-request.md decision 5: every client gets every user message,
// the client that sent it too, with the turn's id set. The person who presses
// Send on a suggestion composed nothing, so the host's user message is the only
// one their client gets; without it, that client shows the next reply joined to
// the previous one ("…help you with?Test message received."). A client that
// shows its own copy swaps it by the id.

type SessionRuntimeModule = typeof import('@solus/server/execution/session-runtime')

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let sessionRuntimeModule: SessionRuntimeModule
let db: typeof import('@solus/server/db')
let metricsDb: typeof import('@solus/server/data/insights/metrics-db')

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-suggestion-send-echo-'))
  process.env.SOLUS_DATA_DIR = dataDir
  sessionRuntimeModule = await import('@solus/server/execution/session-runtime')
  db = await import('@solus/server/db')
  metricsDb = await import('@solus/server/data/insights/metrics-db')
})

afterEach(() => {
  metricsDb.closeMetricsDb()
  db.closeDb()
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

/** A backend that starts a run and keeps it open. */
class Backend extends EventEmitter implements AgentBackend {
  readonly id = 'codex' as const
  readonly metadata: AgentMetadata = { id: 'codex', label: 'Codex', models: [], defaultModel: 'gpt-test' }
  readonly permissions = new Permissions()
  readonly handles = new Map<string, RunHandle>()

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    const handle: RunHandle = {
      agentSessionId: null, sessionId: sessionState?.sessionId, persistence: request.persistence,
      startedAt: Date.now(), toolCallCount: 0, sawPermissionRequest: false, permissionDenials: [],
      abortController: new AbortController(),
      runPromise: new Promise<void>(() => {}),
      _resolveRun: () => {}, _rejectRun: () => {},
    }
    queueMicrotask(() => {
      handle.agentSessionId = 'thread-1'
      this.handles.set('thread-1', handle)
      this.emit('normalized', 'thread-1', { type: 'session_init', sessionId: 'thread-1', model: 'gpt-test', skills: [] } satisfies NormalizedEvent)
    })
    return handle
  }

  getSessionHandle(sessionId: string): RunHandle | undefined { return this.handles.get(sessionId) }
  getPendingHandles(): RunHandle[] { return [] }
  cancelSession(): boolean { return false }
  isSessionRunning(sessionId: string): boolean { return this.handles.has(sessionId) }
  async steerSession(): Promise<RunHandle | null> { return null }
  loadHistory(): Promise<never[]> { return Promise.resolve([]) }
  loadSessionSkills(): Promise<never[]> { return Promise.resolve([]) }
  getEnrichedError() { return { message: 'failed', isError: true, stderrTail: [] } }
}

function input(): SessionRunInput {
  return {
    provider: 'codex', agentSessionId: null, forked: false, workingDirectory: process.cwd(), projectPath: process.cwd(),
    gitContext: null, worktreeBaseBranch: null, contextWindow: null,
    model: 'gpt-test', preferredModel: 'gpt-test', reasoningEffort: 'medium', fastMode: false,
    permissionMode: 'supervised', rateLimitBehavior: 'queue', extraInstructions: '',
  }
}

/** The user messages each client receives: a broadcast, or an event for it only. */
function receivedBy(runtime: InstanceType<SessionRuntimeModule['SessionRuntime']>, clientId: string): Array<Extract<NormalizedEvent, { type: 'user_message' }>> {
  const messages: Array<Extract<NormalizedEvent, { type: 'user_message' }>> = []
  runtime.on('event', (_id: string, event: NormalizedEvent, to?: { only?: string }) => {
    if (event.type !== 'user_message') return
    if (to?.only && to.only !== clientId) return
    messages.push(event)
  })
  return messages
}

describe.serial('every client gets every user message', () => {
  test('the client that sent a prompt with no id gets it too, with the turn id the host gave it', async () => {
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', new Backend()]]))
    runtime.on('error', () => {})
    try {
      const sender = receivedBy(runtime, 'sender')
      const other = receivedBy(runtime, 'other')
      const lifecycle = await runtime.runTurn({
        target: { kind: 'new-session' }, sessionId: 'plain-session', input: input(), tools: [], sourceClientId: 'sender',
        options: { prompt: 'hello', promptSource: 'typed' },
      })
      await lifecycle.agentSessionId
      expect(sender).toHaveLength(1)
      expect(other).toEqual(sender)
      expect(sender[0]?.clientPromptId).toBeString()
    } finally { runtime.shutdown() }
  })

  test('a queued prompt keeps the turn id it was given when it was accepted', async () => {
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', new Backend()]]))
    runtime.on('error', () => {})
    try {
      const queued: string[] = []
      runtime.on('event', (_id: string, event: NormalizedEvent) => { if (event.type === 'prompt_queued' && event.clientPromptId) queued.push(event.clientPromptId) })
      const first = await runtime.runTurn({ target: { kind: 'new-session' }, sessionId: 'busy-session', input: input(), tools: [], options: { prompt: 'first', promptSource: 'typed' } })
      await first.agentSessionId
      const second = await runtime.runTurn({
        target: { kind: 'session', sessionId: 'busy-session' }, sessionId: 'busy-session', input: { ...input(), agentSessionId: 'thread-1' }, tools: [],
        options: { prompt: 'second', delivery: 'queue', promptSource: 'typed' },
      })
      expect(second.disposition).toBe('queued')
      expect(queued).toHaveLength(1)
      expect(runtime.scheduler.queuedPromptsForSession('busy-session')[0]?.clientPromptId).toBe(queued[0])
    } finally { runtime.shutdown() }
  })
})

describe.serial('sending a suggestion', () => {
  test('the client that pressed Send gets the prompt as a user message', async () => {
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', new Backend()]]))
    runtime.on('error', () => {})
    try {
      const sessionId = 'shared-session'
      const dir = mkdtempSync(join(tmpdir(), 'solus-suggestion-send-echo-files-'))
      const suggestions = new SessionSuggestions({ attachmentsDir: dir, onChanged: () => {}, now: () => 5 })
      const made = await suggestions.suggest(sessionId, { key: 'user:guest', name: 'Maya', isGuest: true }, { text: 'test' })

      const server = new SolusServer()
      // The real turn start names its caller's client as the turn's source.
      let started: Promise<unknown> | undefined
      registerSuggestionHandlers(server, {
        suggestions,
        startPromptTurn: async (_ctx, options, handlerCtx) => {
          const lifecycle = await runtime.runTurn({
            target: { kind: 'new-session' }, sessionId, input: input(), tools: [], sourceClientId: handlerCtx.clientId,
            actor: handlerCtx.actor, options: { ...options, promptSource: 'typed' },
          })
          started = lifecycle.agentSessionId
          return { disposition: lifecycle.disposition }
        },
      })
      const owner = receivedBy(runtime, 'owner-desk')
      const guest = receivedBy(runtime, 'guest-browser')

      const ctx = { session: { sessionId } } as IpcContext
      expect(await server.handle('sessionSuggestionDecide', [ctx, made.id, 'send'], localOwnerCtx('owner-desk'))).toBe(true)
      await started

      expect(guest).toHaveLength(1)
      expect(owner).toEqual(guest)
      expect(guest[0]).toMatchObject({ text: 'test', suggestedBy: { displayName: 'Maya' } })
      expect(guest[0]?.clientPromptId).toBeString()
      rmSync(dir, { recursive: true, force: true })
    } finally { runtime.shutdown() }
  })
})
