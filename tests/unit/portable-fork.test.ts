import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderHistoryPage, SessionLoadMessage } from '@solus/contracts/session-history'
import type { AgentId, SessionRunInput } from '@solus/contracts/types'
import { SessionRuntime } from '@solus/server/execution/session-runtime'
import type { AgentBackend, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { AgentRunRequest } from '@solus/server/execution/agents/agent-runner'
import { closeDb } from '@solus/server/db'

interface FakeForkBackendOptions {
  id: AgentId
  supportsNativeFork?: boolean
  messages?: SessionLoadMessage[]
}

function makeFakeBackend(options: FakeForkBackendOptions) {
  const requests: AgentRunRequest[] = []
  let seq = 0
  const emitter = new EventEmitter()
  const backend = Object.assign(emitter, {
    id: options.id,
    metadata: {
      id: options.id,
      displayName: options.id,
      models: [],
      defaultModel: 'test-model',
      capabilities: {
        streaming: true,
        toolUse: true,
        thinking: false,
        permissionModes: ['supervised'],
        sessionResume: true,
        subagents: false,
        reasoningEffort: false,
        imageAttachments: false,
      },
    },
    supportsNativeFork: options.supportsNativeFork,
    permissions: {
      setCurrentSessionId: () => {},
      hasPending: () => false,
      getPending: () => [],
      respond: () => false,
      clearPendingForSession: () => {},
    },
    startRun(request: AgentRunRequest): RunHandle {
      requests.push(request)
      const threadId = `${options.id}-fork-${++seq}`
      let resolveRun!: () => void
      const runPromise = new Promise<void>((resolve) => { resolveRun = resolve })
      const handle: RunHandle = {
        agentSessionId: threadId,
        persistence: request.persistence,
        startedAt: Date.now(),
        toolCallCount: 0,
        sawPermissionRequest: false,
        permissionDenials: [],
        abortController: new AbortController(),
        runPromise,
        _resolveRun: resolveRun,
        _rejectRun: () => {},
      }
      setImmediate(() => {
        emitter.emit('normalized', threadId, { type: 'session_init', sessionId: threadId, model: request.model || 'test-model', skills: [] })
        emitter.emit('normalized', threadId, { type: 'task_complete', result: 'ok', costUsd: 0, durationMs: 1, numTurns: 1, sessionId: threadId, permissionDenials: [] })
        resolveRun()
        emitter.emit('exit', threadId, 0, null, handle)
      })
      return handle
    },
    getSessionHandle: () => undefined,
    isSessionRunning: () => false,
    getPendingHandles: () => [],
    getEnrichedError: () => ({ message: 'failed', isError: true, stderrTail: [] }),
    cancelSession: () => false,
    steerSession: async () => null,
    listPlans: async () => [],
    loadSessionPage: async (_sessionId: string, _projectPath: string | undefined, _turnLimit: number, _before?: string): Promise<ProviderHistoryPage> => ({
      messages: options.messages ?? [],
      before: null,
    }),
    loadSessionFirstTurn: async (): Promise<SessionLoadMessage[]> => (options.messages ?? []).slice(0, 2),
  })
  return { backend: backend as unknown as AgentBackend, requests }
}

function forkInput(cwd: string, provider: AgentId, overrides: Partial<SessionRunInput> = {}): SessionRunInput {
  return {
    provider,
    agentSessionId: 'source-thread-1',
    forked: true,
    forkExcludeLatestTurn: false,
    workingDirectory: cwd,
    projectPath: cwd,
    gitContext: null,
    worktreeBaseBranch: null,
    contextWindow: 128_000,
    model: 'test-model',
    preferredModel: 'test-model',
    reasoningEffort: 'medium',
    fastMode: false,
    permissionMode: 'supervised',
    rateLimitBehavior: 'queue',
    extraInstructions: '',
    ...overrides,
  }
}

describe('portable fork for providers without native fork', () => {
  let root: string
  let previousDataDir: string | undefined

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'solus-portable-fork-'))
    previousDataDir = process.env.SOLUS_DATA_DIR
    process.env.SOLUS_DATA_DIR = root
    closeDb()
  })

  afterEach(() => {
    closeDb()
    if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
    else process.env.SOLUS_DATA_DIR = previousDataDir
    rmSync(root, { recursive: true, force: true })
  })

  test('starts a fresh thread seeded with source history when supportsNativeFork is false', async () => {
    const messages: SessionLoadMessage[] = [
      { role: 'user', content: 'Explain the cache invalidation bug', timestamp: 1000, messageId: 'm1' },
      { role: 'assistant', content: 'The stale guard was skipped on reconnect.', timestamp: 2000, messageId: 'm2', forkPointId: 'pt-1' },
      { role: 'user', content: 'Now write the regression test', timestamp: 3000, messageId: 'm3' },
      { role: 'assistant', content: 'Added reconnect.test.ts.', timestamp: 4000, messageId: 'm4', forkPointId: 'pt-2' },
    ]
    const fake = makeFakeBackend({ id: 'antigravity', supportsNativeFork: false, messages })
    const runtime = new SessionRuntime(new Map([['antigravity', fake.backend]]))
    try {
      await runtime.runTurn({
        target: { kind: 'new-session' },
        sessionId: 'fork-session-1',
        tools: [],
        input: forkInput(root, 'antigravity'),
        options: { prompt: 'Summarize what we found' },
      })
      expect(fake.requests).toHaveLength(1)
      const req = fake.requests[0]!
      // Provider receives a fresh start, not a native fork request.
      expect(req.conversation).toEqual({ kind: 'start' })
      expect(req.systemPrompt).toContain('You are taking over an ongoing Solus conversation previously run by antigravity.')
      const transcriptPath = /read the prior conversation transcript at: (\S+)/.exec(req.systemPrompt!)?.[1]
      expect(transcriptPath).toBeTruthy()
      const transcript = readFileSync(transcriptPath!, 'utf8')
      expect(transcript).toContain('Explain the cache invalidation bug')
      expect(transcript).toContain('Added reconnect.test.ts.')
    } finally {
      runtime.shutdown()
    }
  })

  test('omits the trailing in-flight turn when forkExcludeLatestTurn is true', async () => {
    const messages: SessionLoadMessage[] = [
      { role: 'user', content: 'First settled request', timestamp: 1000, messageId: 'm1' },
      { role: 'assistant', content: 'First settled answer', timestamp: 2000, messageId: 'm2' },
      { role: 'user', content: 'In-flight request still running', timestamp: 3000, messageId: 'm3' },
    ]
    const fake = makeFakeBackend({ id: 'antigravity', supportsNativeFork: false, messages })
    const runtime = new SessionRuntime(new Map([['antigravity', fake.backend]]))
    try {
      await runtime.runTurn({
        target: { kind: 'new-session' },
        sessionId: 'fork-session-midturn',
        tools: [],
        input: forkInput(root, 'antigravity', { forkExcludeLatestTurn: true }),
        options: { prompt: 'Try a different approach' },
      })
      const req = fake.requests[0]!
      expect(req.conversation).toEqual({ kind: 'start' })
      const transcriptPath = /read the prior conversation transcript at: (\S+)/.exec(req.systemPrompt!)?.[1]
      const transcript = readFileSync(transcriptPath!, 'utf8')
      expect(transcript).toContain('First settled answer')
      expect(transcript).not.toContain('In-flight request still running')
    } finally {
      runtime.shutdown()
    }
  })

  test('stops handoff history at forkPointId when forking from an earlier response', async () => {
    const messages: SessionLoadMessage[] = [
      { role: 'user', content: 'Step one', timestamp: 1000, messageId: 'm1' },
      { role: 'assistant', content: 'Answer one', timestamp: 2000, messageId: 'm2', forkPointId: 'pt-1' },
      { role: 'user', content: 'Step two', timestamp: 3000, messageId: 'm3' },
      { role: 'assistant', content: 'Answer two should not appear', timestamp: 4000, messageId: 'm4', forkPointId: 'pt-2' },
    ]
    const fake = makeFakeBackend({ id: 'antigravity', supportsNativeFork: false, messages })
    const runtime = new SessionRuntime(new Map([['antigravity', fake.backend]]))
    try {
      await runtime.runTurn({
        target: { kind: 'new-session' },
        sessionId: 'fork-session-point',
        tools: [],
        input: forkInput(root, 'antigravity', { forkPointId: 'pt-1' }),
        options: { prompt: 'Branch from answer one' },
      })
      const req = fake.requests[0]!
      expect(req.conversation).toEqual({ kind: 'start' })
      const transcriptPath = /read the prior conversation transcript at: (\S+)/.exec(req.systemPrompt!)?.[1]
      const transcript = readFileSync(transcriptPath!, 'utf8')
      expect(transcript).toContain('Answer one')
      expect(transcript).not.toContain('Answer two should not appear')
    } finally {
      runtime.shutdown()
    }
  })

  test('keeps native fork for providers that support it', async () => {
    const fake = makeFakeBackend({ id: 'claude-code' })
    const runtime = new SessionRuntime(new Map([['claude-code', fake.backend]]))
    try {
      await runtime.runTurn({
        target: { kind: 'new-session' },
        sessionId: 'native-fork-session',
        tools: [],
        input: forkInput(root, 'claude-code'),
        options: { prompt: 'Continue natively' },
      })
      expect(fake.requests).toHaveLength(1)
      expect(fake.requests[0]!.conversation).toEqual({
        kind: 'fork',
        sourceThreadId: 'source-thread-1',
        excludeLatestTurn: false,
      })
    } finally {
      runtime.shutdown()
    }
  })
})
