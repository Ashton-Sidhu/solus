import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { AgentBackend, PermissionResponder, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunRequest } from '@solus/server/execution/agents/agent-runner'
import type { AgentMetadata, NormalizedEvent, SessionRunInput } from '@solus/contracts/types'
import type { BackgroundSessionTitleRequest } from '@solus/server/execution/sessions/background-session-title'
import { HOST_ACTOR } from '@solus/server/admission/actor'
import { LOCAL_ORGANIZATION_ID } from '@solus/server/admission/principal'

mock.module('node:sqlite', () => ({ DatabaseSync }))

type SessionRuntimeModule = typeof import('@solus/server/execution/session-runtime')
type DbModule = typeof import('@solus/server/db')

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let sessionRuntimeModule: SessionRuntimeModule
let db: DbModule

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-session-started-naming-'))
  process.env.SOLUS_DATA_DIR = dataDir
  sessionRuntimeModule = await import('@solus/server/execution/session-runtime')
  db = await import('@solus/server/db')
})

afterEach(() => {
  db.closeDb()
  for (const file of ['solus.db', 'solus.db-wal', 'solus.db-shm']) rmSync(join(dataDir, file), { force: true })
})

afterAll(() => {
  db.closeDb()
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
  readonly requests: AgentRunRequest[] = []
  private startWaiters: Array<{ count: number; resolve: () => void }> = []
  starts = 0

  /** Resolves once the backend has been asked for `count` runs and the last one has a thread. */
  started(count: number): Promise<void> {
    if (this.requests.length >= count && this.pending.size === 0) return Promise.resolve()
    return new Promise((resolve) => this.startWaiters.push({ count, resolve }))
  }

  startRun(request: AgentRunRequest, state?: { sessionId: string }): RunHandle {
    this.requests.push(request)
    const resumedThreadId = request.conversation?.kind === 'resume' ? request.conversation.threadId : null
    const threadId = resumedThreadId ?? `thread-${this.starts + 1}`
    let resolve!: () => void
    let reject!: (error: Error) => void
    const handle: RunHandle = {
      agentSessionId: resumedThreadId ?? null,
      sessionId: state?.sessionId,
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
    // A real provider answers after the launch has registered its pending start.
    setTimeout(() => {
      handle.agentSessionId = threadId
      this.pending.delete(handle)
      this.handles.set(threadId, handle)
      this.emit('normalized', threadId, {
        type: 'session_init', sessionId: threadId, model: 'gpt-executed', skills: [],
      } satisfies NormalizedEvent)
      for (const waiter of this.startWaiters.filter((candidate) => this.requests.length >= candidate.count)) waiter.resolve()
    }, 0)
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

  send(threadId: string, event: NormalizedEvent): void { this.emit('normalized', threadId, event) }
  getSessionHandle(sessionId: string): RunHandle | undefined { return this.handles.get(sessionId) }
  getPendingHandles(): RunHandle[] { return [...this.pending] }
  cancelSession(): boolean { return false }
  isSessionRunning(sessionId: string): boolean { return this.handles.has(sessionId) }
  async steerSession(): Promise<null> { return null }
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
    provider: 'codex', agentSessionId: null, forked: false, workingDirectory: process.cwd(), projectPath: process.cwd(),
    gitContext: null, worktreeBaseBranch: null, contextWindow: null,
    model: 'gpt-requested', preferredModel: 'gpt-requested', reasoningEffort: 'medium', fastMode: false,
    permissionMode: 'full-access', rateLimitBehavior: 'queue', extraInstructions: '',
  }
}

function namingRequests(plane: InstanceType<SessionRuntimeModule['SessionRuntime']>): BackgroundSessionTitleRequest[] {
  const requests: BackgroundSessionTitleRequest[] = []
  plane.on('session-started', (request: BackgroundSessionTitleRequest) => requests.push(request))
  return requests
}

// WHY: a client named a new session only when it saw the session's first init.
// A person who left the tab before the provider answered (Gemini takes 2-3s to
// start) never got a name. The host now asks for the name itself, with no
// client watching, once per new session.
describe.serial('naming a new session on its host', () => {
  test('asks for a name at the first init, with no client watching', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const requests = namingRequests(plane)
    try {
      const created = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: 'solus-new', input: input(), tools: [], title: 'Starter name',
        options: { prompt: 'Fix the login bug\n<context/>', displayPrompt: 'Fix the login bug', promptSource: 'agent' },
      })
      await created.agentSessionId
      expect(plane.watchers.clientsWatching('solus-new')).toEqual([])
      expect(requests).toEqual([expect.objectContaining({
        sessionId: 'solus-new', isNewSession: true, title: 'Starter name', prompt: 'Fix the login bug', cwd: process.cwd(),
      })])

      // A later turn resumes the thread: the session is not new, so no second name.
      backend.complete('thread-1')
      await created.done
      await plane.dispatch.promptSession('solus-new', 'and the logout bug')
      expect(backend.requests).toHaveLength(2)
      expect(requests).toHaveLength(1)
    } finally {
      plane.shutdown()
    }
  })

  // An automation runs many times from one prompt; its name is what the person
  // looks for, so it names the session even when generated names are off.
  test.each([true, false])('an automation session takes the automation name when naming is %p', async (autoRenameSessions) => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const requests = namingRequests(plane)
    try {
      await plane.dispatch.startUnattendedSession({
        prompt: 'Triage the new issues', organizationId: LOCAL_ORGANIZATION_ID,
        startedBy: { kind: 'automation', automationId: 'automation-1', runId: 'run-1' }, automationName: 'Nightly triage',
        provider: 'codex', modelId: null, reasoningEffort: 'low', cwd: process.cwd(),
        executionPreferences: { autoRenameSessions }, actor: HOST_ACTOR,
      })
      expect(requests).toHaveLength(1)
      expect(requests[0].title).toBe('Nightly triage')
      expect(requests[0].preferences?.autoRenameSessions).toBe(autoRenameSessions)
    } finally {
      plane.shutdown()
    }
  })

  test('a fork keeps the name it has', async () => {
    const backend = new Backend()
    const plane = new sessionRuntimeModule.SessionRuntime(new Map([['codex', backend]]))
    plane.on('error', () => {})
    const requests = namingRequests(plane)
    try {
      const forked = await plane.runTurn({
        target: { kind: 'new-session' }, sessionId: 'solus-fork', tools: [],
        input: { ...input(), agentSessionId: 'source-thread', forked: true },
        options: { prompt: 'try another way', promptSource: 'agent' },
      })
      await forked.agentSessionId
      expect(requests).toEqual([])
    } finally {
      plane.shutdown()
    }
  })
})
