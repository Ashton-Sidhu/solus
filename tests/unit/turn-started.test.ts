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

// docs/plans/turn-request.md decision 8: a client starts a turn at
// `turn_started`, not at a user message. The host sends it to every watcher
// when a turn begins, before that turn's user message, with the id its
// `turn_settled` will carry. A client that missed the user message then shows
// two replies, not one paragraph ("…help you with?Test message received.").

type SessionRuntimeModule = typeof import('@solus/server/execution/session-runtime')
type Runtime = InstanceType<SessionRuntimeModule['SessionRuntime']>

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let sessionRuntimeModule: SessionRuntimeModule
let db: typeof import('@solus/server/db')
let metricsDb: typeof import('@solus/server/data/insights/metrics-db')

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-turn-started-'))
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

/** A backend whose runs stay open until the test ends them. */
class Backend extends EventEmitter implements AgentBackend {
  readonly id = 'codex' as const
  readonly metadata: AgentMetadata = { id: 'codex', label: 'Codex', models: [], defaultModel: 'gpt-test' }
  readonly permissions = new Permissions()
  readonly handles = new Map<string, RunHandle>()
  private runs = 0

  startRun(request: AgentRunRequest, sessionState?: AgentRunSessionState): RunHandle {
    const threadId = `thread-${++this.runs}`
    let resolve!: () => void
    const handle: RunHandle = {
      agentSessionId: threadId, sessionId: sessionState?.sessionId, persistence: request.persistence,
      startedAt: Date.now(), toolCallCount: 0, sawPermissionRequest: false, permissionDenials: [],
      abortController: new AbortController(),
      runPromise: new Promise<void>((done) => { resolve = done }),
      _resolveRun: () => resolve(), _rejectRun: () => {},
    }
    this.handles.set(threadId, handle)
    queueMicrotask(() => this.emit('normalized', threadId, { type: 'session_init', sessionId: threadId, model: 'gpt-test', skills: [] } satisfies NormalizedEvent))
    return handle
  }

  /** The run answers and exits. */
  finish(threadId: string): void {
    const handle = this.handles.get(threadId)
    this.emit('normalized', threadId, { type: 'text_chunk', text: 'Done.' } satisfies NormalizedEvent)
    this.handles.delete(threadId)
    handle?._resolveRun()
    this.emit('exit', threadId, 0, null)
  }

  getSessionHandle(threadId: string): RunHandle | undefined { return this.handles.get(threadId) }
  getPendingHandles(): RunHandle[] { return [] }
  cancelSession(): boolean { return false }
  isSessionRunning(threadId: string): boolean { return this.handles.has(threadId) }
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

/** Every event one client receives: a broadcast, or an event for it only. */
function receivedBy(runtime: Runtime, clientId: string): NormalizedEvent[] {
  const events: NormalizedEvent[] = []
  runtime.on('event', (_id: string, event: NormalizedEvent, to?: { only?: string }) => {
    if (to?.only && to.only !== clientId) return
    events.push(event)
  })
  return events
}

/** The turn boundaries and user messages one client received, in order. */
function turnsOf(events: NormalizedEvent[]): string[] {
  return events.flatMap((event) => {
    if (event.type === 'turn_started') return [`started ${event.turnId}`]
    if (event.type === 'user_message') return [`message ${event.clientPromptId}`]
    if (event.type === 'turn_settled') return [`settled ${event.turnId}`]
    return []
  })
}

function until(runtime: Runtime, matches: (event: NormalizedEvent) => boolean): Promise<void> {
  return new Promise((resolve) => {
    runtime.on('event', (_id: string, event: NormalizedEvent, to?: { only?: string }) => { if (!to?.only && matches(event)) resolve() })
  })
}

describe.serial('turn_started', () => {
  test('every watcher gets it before the turn\'s user message, under the turn\'s id', async () => {
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', new Backend()]]))
    runtime.on('error', () => {})
    try {
      const sender = receivedBy(runtime, 'sender')
      const other = receivedBy(runtime, 'other')
      const lifecycle = await runtime.runTurn({
        target: { kind: 'new-session' }, sessionId: 'typed-session', input: input(), tools: [], sourceClientId: 'sender',
        options: { prompt: 'hello', promptSource: 'typed', clientPromptId: 'turn-a' },
      })
      await lifecycle.agentSessionId
      expect(turnsOf(sender)).toEqual(['started turn-a', 'message turn-a'])
      expect(turnsOf(other)).toEqual(turnsOf(sender))
      // It is the turn's first event: the setup card and the startup come after it.
      expect(sender[0]?.type).toBe('turn_started')
    } finally { runtime.shutdown() }
  })

  test('a queued turn starts with its own turn_started, after the turn before it', async () => {
    const backend = new Backend()
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    runtime.on('error', () => {})
    try {
      const watcher = receivedBy(runtime, 'watcher')
      const first = await runtime.runTurn({
        target: { kind: 'new-session' }, sessionId: 'queued-session', input: input(), tools: [],
        options: { prompt: 'first', promptSource: 'typed', clientPromptId: 'turn-1' },
      })
      await first.agentSessionId
      const second = await runtime.runTurn({
        target: { kind: 'session', sessionId: 'queued-session' }, sessionId: 'queued-session', input: { ...input(), agentSessionId: 'thread-1' }, tools: [],
        options: { prompt: 'second', delivery: 'queue', promptSource: 'typed', clientPromptId: 'turn-2' },
      })
      expect(second.disposition).toBe('queued')
      const secondMessage = until(runtime, (event) => event.type === 'user_message' && event.clientPromptId === 'turn-2')
      backend.finish('thread-1')
      await secondMessage
      const turns = turnsOf(watcher)
      expect(turns.slice(0, 2)).toEqual(['started turn-1', 'message turn-1'])
      expect(turns.indexOf('started turn-2')).toBeGreaterThan(1)
      expect(turns.indexOf('started turn-2')).toBeLessThan(turns.indexOf('message turn-2'))
      // The first turn's end, whenever it goes out, carries the id it started with.
      for (const event of watcher) if (event.type === 'turn_settled') expect(event.turnId).toBe('turn-1')
    } finally { runtime.shutdown() }
  })

  test('a client that joins mid-turn gets it at the head of the replay', async () => {
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', new Backend()]]))
    runtime.on('error', () => {})
    try {
      const lifecycle = await runtime.runTurn({
        target: { kind: 'new-session' }, sessionId: 'join-session', input: input(), tools: [],
        options: { prompt: 'hello', promptSource: 'typed', clientPromptId: 'turn-j' },
      })
      await lifecycle.agentSessionId
      const joiner: NormalizedEvent[] = []
      runtime.on('event', (_id: string, event: NormalizedEvent, to?: { only?: string }) => { if (to?.only === 'joiner') joiner.push(event) })
      runtime.watchers.watchSession({ sessionId: 'join-session', attachRuntime: true }, 'joiner')
      expect(turnsOf(joiner)).toEqual(['started turn-j', 'message turn-j'])
    } finally { runtime.shutdown() }
  })

  test('a sent suggestion starts with turn_started for the sender and the guest', async () => {
    const runtime = new sessionRuntimeModule.SessionRuntime(new Map([['codex', new Backend()]]))
    runtime.on('error', () => {})
    try {
      const sessionId = 'shared-session'
      const dir = mkdtempSync(join(tmpdir(), 'solus-turn-started-files-'))
      const suggestions = new SessionSuggestions({ attachmentsDir: dir, onChanged: () => {}, now: () => 5 })
      const made = await suggestions.suggest(sessionId, { key: 'user:guest', name: 'Maya', isGuest: true }, { text: 'test' })
      const server = new SolusServer()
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

      const message = guest.find((event) => event.type === 'user_message')
      const turnId = message?.type === 'user_message' ? message.clientPromptId : undefined
      expect(turnId).toBeString()
      expect(turnsOf(guest)).toEqual([`started ${turnId}`, `message ${turnId}`])
      expect(turnsOf(owner)).toEqual(turnsOf(guest))
      rmSync(dir, { recursive: true, force: true })
    } finally { runtime.shutdown() }
  })
})
