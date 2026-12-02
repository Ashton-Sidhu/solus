import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import type { HostApi } from '@solus/client-core/host-api'
import type { ExchangeUpdate } from '@solus/contracts/session-exchange'
import type { AgentConversationUpdate, HeadlessPromptRequest, HeadlessSessionRequest, NormalizedEvent, SessionMeta } from '@solus/contracts/types'
import { HOST_ACTOR } from '@solus/server/admission/actor'
import type { RemoteHost } from '@solus/server/execution/orchestration/remote-hosts'
import type { CreateSessionOrder, OrchestratedRuntime, PromptOrder, RunExchanges } from '@solus/server/execution/orchestration/session-orchestrator'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// WHY: where a session runs is a fact about the session, not a second mode of
// the feature (docs/plans/session-exchanges-on-session-host.md §1). The host of
// the session writes where each exchange stands, and the host of the sender
// reacts to that state in one place. So the same facts about a run must give
// the sender the same card, the same notices, and the same report when the
// session runs on the sender's host and when it runs on another host. Each
// scenario below runs both ways. A step that one way has and the other has
// not fails here.

let SessionOrchestrator: typeof import('@solus/server/execution/orchestration/session-orchestrator')['SessionOrchestrator']
let CHILD_INTERRUPTED_BY_RESTART: string
let RunLedger: typeof import('@solus/server/data/sessions/run-ledger')['RunLedger']
let db: typeof import('@solus/server/db')
let root = ''
const previousDataDir = process.env.SOLUS_DATA_DIR

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'solus-exchange-parity-'))
  process.env.SOLUS_DATA_DIR = root
  ;({ SessionOrchestrator, CHILD_INTERRUPTED_BY_RESTART } = await import('@solus/server/execution/orchestration/session-orchestrator'))
  ;({ RunLedger } = await import('@solus/server/data/sessions/run-ledger'))
  db = await import('@solus/server/db')
})
afterEach(() => { db.getDb().exec('DELETE FROM run_exchanges; DELETE FROM run_queue') })
afterAll(() => {
  db.closeDb()
  rmSync(root, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

const ORDER = { prompt: 'Review the parser', provider: 'codex' as const, modelId: 'gpt-test', reasoningEffort: 'medium' as const, contextWindow: null, cwd: '/fixture', codebaseId: null }
const QUESTION: NormalizedEvent = {
  type: 'question_request', questionId: 'q-1',
  questions: [{ question: 'Which store?', options: [{ label: 'Host' }, { label: 'Account' }], multiSelect: false }],
}
const ENDED_PLAN: NormalizedEvent = { type: 'plan', planContent: '# Move the store\n\n1. Copy the rows.', planFilePath: '', questionId: 'plan-1', options: [] }

/** One host: its control plane, as far as the orchestration layer uses it, and what that layer asked of it. */
function host(store?: InstanceType<typeof RunLedger>) {
  const sessions = new Set<string>()
  const cards: Array<AgentConversationUpdate & { to: string }> = []
  const prompts: Array<{ sessionId: string; prompt: string; order: PromptOrder }> = []
  const created: CreateSessionOrder[] = []
  const stopped: string[] = []
  const released: string[] = []
  const active = new Map<string, string[]>()
  const pending = new Map<string, NormalizedEvent[]>()
  const work: Promise<unknown>[] = []
  const runtime: OrchestratedRuntime = {
    activeExchangeIdsFor: (sessionId) => active.get(sessionId) ?? [],
    queuedExchanges: () => [],
    sessionMeta: (sessionId) => sessions.has(sessionId) ? { sessionId, provider: 'codex', cwd: '/work/checkout' } as SessionMeta : null,
    createSession: async (order) => { sessions.add(order.sessionId!); created.push(order); return { sessionId: order.sessionId! } },
    promptSession: async (sessionId, prompt, _delivery, order) => { prompts.push({ sessionId, prompt, order }); return { disposition: 'started' } },
    releaseRateLimit: (sessionId) => { released.push(sessionId); return true },
    stopSession: (sessionId) => { stopped.push(sessionId); return true },
    respondToPermission: () => false,
    pendingInputEvents: (sessionId) => pending.get(sessionId) ?? [],
    replaceQueuedPrompt: () => false, hasQueuedPrompt: () => false, cancelQueuedPrompt: () => false,
    turnEnding: async () => ({}), taskIdFor: async () => undefined,
    turnOrganization: async () => undefined, codebase: async () => null,
    emit: (sessionId, event) => { if (event.type === 'agent_conversation_update') cards.push({ ...event.update, to: sessionId }) },
    invalidatePlanCaches: () => {},
    recordActivity: async () => { throw new Error('No plan with a tool-use id is decided in these tests') },
    trackWork: (promise) => { work.push(promise); return promise },
    repliesEnded: () => {}, delegatedRequestChanged: () => {},
  }
  const orchestrator = new SessionOrchestrator(runtime, { findPullRequest: async () => null }, store)
  /** Everything the host started in the background has ended. */
  const settle = async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.allSettled(work.splice(0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  return { orchestrator, runtime, sessions, cards, prompts, created, stopped, released, active, pending, settle }
}
type Host = ReturnType<typeof host>

/**
 * Host B as host A reaches it: B's API, answered as B's handlers answer it
 * (`createHeadlessSession`, `promptHeadlessSession` and the rest in
 * `session-handlers.ts`), and B's events. Each update goes over the wire as a
 * copy. `cut` drops the connection; `restore` brings it back as a new client.
 */
function link(to: () => Host) {
  const events = new HostEventSubscriber()
  const reconnected = new Set<() => void>()
  let connected = true
  const watcher = (update: ExchangeUpdate) => {
    if (connected) events.receive({ type: 'exchange.updated', payload: structuredClone(update), occurredAt: Date.now() })
  }
  const api = {
    createHeadlessSession: async (request: HeadlessSessionRequest) => {
      const b = to()
      const exchange = request.exchange
        ? b.orchestrator.received.accept({ ...request.exchange, kind: 'create', sessionId: request.sessionId!, provider: request.provider }, watcher)
        : null
      await b.orchestrator.received.launch(exchange, () => b.runtime.createSession({
        sessionId: request.sessionId, prompt: request.prompt, provider: request.provider, modelId: request.modelId ?? '', reasoningEffort: request.reasoningEffort,
        contextWindow: request.contextWindow, cwd: request.cwd, codebaseId: null, exchangeIds: exchange ? [exchange.exchangeId] : undefined,
        // As the handler places it: under the sender, at the root and depth that the sender's host gave.
        place: request.exchange?.place && { parentSessionId: request.exchange.sender, ...request.exchange.place },
      }))
      return { sessionId: request.sessionId!, agentSessionId: 'thread' }
    },
    promptHeadlessSession: async (request: HeadlessPromptRequest) => {
      const b = to()
      const exchange = b.orchestrator.received.accept({ exchangeId: request.promptId, kind: 'prompt', sender: request.sender!, sessionId: request.sessionId, provider: 'codex' }, watcher)
      const rateLimitReleased = request.releaseRateLimit ? b.runtime.releaseRateLimit(request.sessionId, undefined) : undefined
      const order: PromptOrder = { exchangeIds: [exchange.exchangeId] }
      if (request.permissionMode) order.permissionMode = request.permissionMode
      if (request.model) order.model = request.model
      const result = await b.runtime.promptSession(request.sessionId, request.prompt, request.delivery, order)
      return rateLimitReleased === undefined ? result : { ...result, rateLimitReleased }
    },
    readSessionExchanges: async (sessionId: string, exchangeIds: string[]) => structuredClone(to().orchestrator.received.watch(sessionId, exchangeIds, watcher)),
    stopSession: async (sessionId: string) => to().runtime.stopSession(sessionId),
    releaseSessionRateLimit: async (sessionId: string) => to().runtime.releaseRateLimit(sessionId, undefined),
    decidePendingPlan: async (sessionId: string, decision: 'approve' | 'request_changes', comment?: string) => to().orchestrator.received.decidePlan(sessionId, decision, HOST_ACTOR, comment),
    sessionTree: async () => ({ nodes: [] }),
  }
  const remote: RemoteHost = {
    hostId: 'host-b', installationId: 'install-b', label: 'Host B',
    // SAFETY: the sender role calls only the methods above on host B.
    api: api as unknown as HostApi,
    events,
    onReconnected: (listener) => { reconnected.add(listener); return () => reconnected.delete(listener) },
    call: (_what, request) => connected ? request() : Promise.reject(new Error('Host B does not answer.')),
    httpUrl: () => 'https://host-b.test',
  }
  return {
    remote,
    cut: () => { connected = false },
    restore: () => { connected = true; for (const listener of reconnected) listener() },
  }
}

/** What the sender's card was told, in order, in the fewest words that tell the states apart. */
function told(cards: Host['cards'], to = 'parent'): string[] {
  return cards.filter((card) => card.to === to).map((card) => {
    if (card.phase === 'accepted') return `accepted:${card.state}`
    if (card.phase === 'settled') return `settled:${card.status}`
    return card.phase
  })
}

for (const where of ['this host', 'another host'] as const) {
  /** The sender `parent` on host A, and the host that runs the sessions it starts. */
  const setup = () => {
    const a = host()
    const b = where === 'this host' ? a : host()
    const wire = where === 'this host' ? null : link(() => b)
    const sender = a.orchestrator
    /** `parent` starts a session; `run` is the first turn of that session. */
    const start = async (options: { independent?: boolean } = {}) => {
      const spawned = await sender.spawn('parent', { ...ORDER, ...options }, 0, undefined, wire?.remote)
      await a.settle()
      const run: RunExchanges = { sessionId: spawned.sessionId, runId: 'run-1', exchangeIds: [spawned.exchangeId] }
      return { ...spawned, run }
    }
    const settle = async () => { await b.settle(); await a.settle() }
    /** What reached the model of `parent`: notices and reports. */
    const heard = () => a.prompts.filter((prompt) => prompt.sessionId === 'parent').map((prompt) => prompt.prompt)
    return { a, b, wire, sender, session: b.orchestrator.received, start, settle, heard }
  }

  describe(`a session on ${where}`, () => {
    test('shows its start, its queue, its turn and its result, and reports to the sender', async () => {
      const { a, sender, session, start, settle, heard } = setup()
      const child = await start()
      expect(told(a.cards)).toEqual(['dispatched', 'attached'])
      expect(a.cards.find((card) => card.phase === 'attached')).toMatchObject({ sessionId: child.sessionId, cwd: '/work/checkout' })

      session.runQueued(child.run)
      session.runStarted(child.run)
      session.runSettled({ ...child.run, outcome: 'completed', resultText: 'Update: reviewed the parser.', provider: 'codex', durationMs: 1200, toolCallCount: 3 })
      await settle()

      expect(told(a.cards)).toEqual(['dispatched', 'attached', 'accepted:queued', 'accepted:running', 'settled:completed'])
      expect(a.cards.at(-1)).toMatchObject({ replyText: 'Update: reviewed the parser.', durationMs: 1200, toolCallCount: 3 })
      expect(heard()).toHaveLength(1)
      expect(heard()[0]).toContain('reviewed the parser')
      expect(sender.readExchange('parent', child.exchangeId)).toMatchObject({ state: 'settled', outcome: 'completed', disposition: 'started' })
      expect(sender.isWaitingForAgents('parent')).toBe(false)
    })

    test('sits under the session that started it, on the host that runs it', async () => {
      // WHY: a session that the host lists with no parent is a row of its own
      // in every client's list. A child that sits beside its parent hides who
      // started it, so where it sits must not depend on the host that runs it.
      const { b, start, settle } = setup()
      await start()
      await start({ independent: true })
      await settle()
      expect(b.created.map((order) => order.place)).toEqual([
        { parentSessionId: 'parent', rootSessionId: 'parent', depth: 1 },
        { parentSessionId: 'parent', rootSessionId: 'parent', depth: 1 },
      ])
    })

    test('shows a rate limit and when it ends, and the turn that resumes', async () => {
      const { a, sender, session, start } = setup()
      const child = await start()
      session.runStarted(child.run)
      session.runRateLimited(child.run, { resetsAt: 90_000, limitType: 'five_hour' })

      expect(a.cards.at(-1)).toMatchObject({ phase: 'rate_limited', resetsAt: 90_000, limitType: 'five_hour' })
      expect(sender.progressOf(child.exchangeId)).toMatchObject({ state: 'rate_limited', resetsAt: 90_000 })
      expect(sender.standingOf('parent')).toContain('paused by a rate limit')

      session.runStarted(child.run)
      expect(told(a.cards).at(-1)).toBe('accepted:running')
      expect(sender.progressOf(child.exchangeId)).toEqual({ state: 'running' })
    })

    test('shows what it asks a person, tells the sender once, and shows the answer', async () => {
      const { a, sender, session, start, settle, heard } = setup()
      const child = await start()
      session.runStarted(child.run)
      session.inputRequested(child.run, QUESTION)
      await settle()

      expect(a.cards.at(-1)).toMatchObject({ phase: 'awaiting_input', request: { kind: 'question' } })
      expect(sender.mayAnswer('parent', child.sessionId)).toBe(true)
      expect(sender.delegatedRequestOf('parent')).toBe('question')
      expect(heard()).toHaveLength(1)
      expect(heard()[0]).toContain('Which store?')

      session.inputResolved(child.run, { kind: 'question', questions: [{ question: 'Which store?' }], answers: { 'Which store?': 'Host' } })
      expect(told(a.cards).at(-1)).toBe('answered')
      expect(a.cards.at(-1)).toMatchObject({ answerText: expect.stringContaining('Host') })
      expect(sender.delegatedRequestOf('parent')).toBeUndefined()
      expect(sender.progressOf(child.exchangeId)).toEqual({ state: 'running' })
    })

    test('stays open while a session that it started still works, and reports the turn that answers', async () => {
      // WHY: an ended turn with open child work is not a result. Only the host
      // of the session knows its children, so only that host can hold the exchange.
      const { a, b, sender, session, start, settle, heard } = setup()
      const child = await start()
      session.runStarted(child.run)
      b.active.set(child.sessionId, [child.exchangeId])
      const helper = await b.orchestrator.spawn(child.sessionId, { ...ORDER, prompt: 'Write the tests' })
      await settle()
      session.runSettled({ ...child.run, outcome: 'completed', resultText: 'Started a helper.', provider: 'codex' })
      await settle()

      expect(told(a.cards).at(-1)).toBe('accepted:waiting_for_children')
      expect(heard()).toEqual([])

      const helperRun: RunExchanges = { sessionId: helper.sessionId, runId: 'run-helper', exchangeIds: [helper.exchangeId] }
      session.runStarted(helperRun)
      session.runSettled({ ...helperRun, outcome: 'completed', resultText: 'Update: wrote the tests.', provider: 'codex' })
      await settle()
      // The helper's report wakes the session, and that turn continues the exchange of `parent`.
      expect(b.prompts.find((prompt) => prompt.sessionId === child.sessionId)?.order.exchangeIds).toEqual([child.exchangeId])

      const wake: RunExchanges = { ...child.run, runId: 'run-2' }
      session.runStarted(wake)
      session.runSettled({ ...wake, outcome: 'completed', resultText: 'Update: the parser is reviewed and tested.', provider: 'codex' })
      await settle()

      expect(told(a.cards).slice(-2)).toEqual(['accepted:running', 'settled:completed'])
      expect(heard()).toHaveLength(1)
      expect(heard()[0]).toContain('reviewed and tested')
      expect(sender.readExchange('parent', child.exchangeId)?.report?.outputs).toContainEqual({ kind: 'session', sessionId: helper.sessionId, title: 'Write the tests' })
    })

    test('tells the sender\'s row when a session below it asks a person', async () => {
      // WHY: a session that an agent started has no row of its own. The row of
      // the session above it must say that a person must answer, at each level
      // and on each host, or the person never sees that the work waits.
      const { b, sender, session, start, settle } = setup()
      const child = await start()
      session.runStarted(child.run)
      b.active.set(child.sessionId, [child.exchangeId])
      const helper = await b.orchestrator.spawn(child.sessionId, { ...ORDER, prompt: 'Write the tests' })
      await settle()
      const helperRun: RunExchanges = { sessionId: helper.sessionId, runId: 'run-helper', exchangeIds: [helper.exchangeId] }
      session.runStarted(helperRun)
      expect(sender.delegatedRequestOf('parent')).toBeUndefined()

      session.inputRequested(helperRun, QUESTION)
      await settle()
      expect(sender.delegatedRequestOf('parent')).toBe('question')

      session.inputResolved(helperRun, { kind: 'question', questions: [{ question: 'Which store?' }], answers: { 'Which store?': 'Host' } })
      await settle()
      expect(sender.delegatedRequestOf('parent')).toBeUndefined()
    })

    test('stops for the sender, closes the card, and sends no report for the sender\'s own stop', async () => {
      const { a, b, sender, session, start, settle, heard } = setup()
      const child = await start()
      session.runStarted(child.run)

      expect(await sender.stop('parent', child.sessionId)).toBe(true)
      await settle()
      expect(b.stopped).toEqual([child.sessionId])
      session.targetStopped(child.sessionId)
      session.runSettled({ ...child.run, outcome: 'interrupted', provider: 'codex' })
      await settle()

      expect(told(a.cards).slice(-2)).toEqual(['stopped', 'settled:interrupted'])
      expect(heard()).toEqual([])
      expect(sender.readExchange('parent', child.exchangeId)).toMatchObject({ state: 'settled', deliveryState: 'disposed' })
    })

    test('takes a later message with its model and its rate-limit release', async () => {
      const { a, b, wire, sender, session, start, settle, heard } = setup()
      const child = await start()
      session.runStarted(child.run)
      session.runSettled({ ...child.run, outcome: 'completed', resultText: 'Update: reviewed.', provider: 'codex' })
      await settle()

      const model = { provider: 'codex' as const, modelId: 'gpt-large', reasoningEffort: 'high' as const }
      const sent = await sender.send('parent', child.sessionId, { prompt: 'Fix what you found.', delivery: 'queue', notify: true, releaseRateLimit: true, model, permissionMode: 'accept-edits' }, wire?.remote)
      expect(sent).toMatchObject({ disposition: 'started', rateLimitReleased: true })
      expect(b.released).toEqual([child.sessionId])
      expect(b.prompts.find((prompt) => prompt.prompt === 'Fix what you found.')?.order).toMatchObject({ exchangeIds: [sent.exchangeId], model, permissionMode: 'accept-edits' })

      const run: RunExchanges = { sessionId: child.sessionId, runId: 'run-2', exchangeIds: [sent.exchangeId] }
      session.runStarted(run)
      session.runSettled({ ...run, outcome: 'completed', resultText: 'Update: fixed it.', provider: 'codex' })
      await settle()
      expect(told(a.cards).slice(-3)).toEqual(['dispatched', 'accepted:running', 'settled:completed'])
      expect(heard().at(-1)).toContain('fixed it')
    })

    test('takes a decision on a plan whose turn ended as a new message from the sender', async () => {
      const { b, sender, session, start, settle } = setup()
      const child = await start()
      session.runStarted(child.run)
      session.runSettled({ ...child.run, outcome: 'completed', resultText: 'Update: wrote a plan.', provider: 'codex' })
      await settle()
      b.pending.set(child.sessionId, [ENDED_PLAN])

      expect(await sender.decidePlan('parent', child.sessionId, 'request_changes', HOST_ACTOR, 'Keep the old rows.')).toBe(true)
      const revision = b.prompts.find((prompt) => prompt.sessionId === child.sessionId && prompt.prompt.includes('Keep the old rows.'))
      expect(revision?.order.permissionMode).toBe('plan')
      // The decision is a message of the sender: its card and its report follow it as any other.
      expect(sender.readExchange('parent', revision!.order.exchangeIds![0]!)).toMatchObject({ kind: 'prompt', targetSessionId: child.sessionId, notify: true })
    })

    test('ends the exchange when the session never starts', async () => {
      const { a, b, wire, sender, heard } = setup()
      b.runtime.createSession = async () => { throw new Error('No seat for codex') }
      const spawned = await sender.spawn('parent', ORDER, 0, undefined, wire?.remote)
      await b.settle()
      await a.settle()

      expect(told(a.cards)).toEqual(['dispatched', 'settled:failed'])
      expect(sender.readExchange('parent', spawned.exchangeId)?.report?.reply).toContain('No seat for codex')
      expect(heard()).toHaveLength(1)
    })
  })
}

describe('a session on another host, when a host is not there', () => {
  test('a result that came while the connection was down reaches the sender when it is back', async () => {
    // WHY: an update is the full state, so a host that missed updates reads the
    // exchange again and is current. A lost update must not leave a card that works forever.
    const a = host()
    const b = host()
    const wire = link(() => b)
    const child = await a.orchestrator.spawn('parent', ORDER, 0, undefined, wire.remote)
    await a.settle()
    const run: RunExchanges = { sessionId: child.sessionId, runId: 'run-1', exchangeIds: [child.exchangeId] }

    wire.cut()
    b.orchestrator.received.runStarted(run)
    b.orchestrator.received.inputRequested(run, QUESTION)
    b.orchestrator.received.inputResolved(run, { kind: 'question', questions: [{ question: 'Which store?' }], answers: { 'Which store?': 'Host' } })
    b.orchestrator.received.runSettled({ ...run, outcome: 'completed', resultText: 'Update: done while you were away.', provider: 'codex' })
    await b.settle()
    expect(told(a.cards)).toEqual(['dispatched', 'attached'])

    wire.restore()
    await a.settle()
    expect(told(a.cards)).toEqual(['dispatched', 'attached', 'answered', 'settled:completed'])
    expect(a.prompts.filter((prompt) => prompt.sessionId === 'parent').map((prompt) => prompt.prompt).join('\n')).toContain('done while you were away')
  })

  test('an exchange that the other host does not hold ends, and the sender is told why', async () => {
    const a = host()
    let b = host()
    const wire = link(() => b)
    const child = await a.orchestrator.spawn('parent', ORDER, 0, undefined, wire.remote)
    await a.settle()

    // Host B lost its data: it answers, and holds nothing.
    wire.cut()
    b = host()
    wire.restore()
    await a.settle()

    expect(told(a.cards).at(-1)).toBe('settled:interrupted')
    expect(a.orchestrator.readExchange('parent', child.exchangeId)?.report?.reply).toContain('does not hold this message')
  })

  test('a restart of the sender\'s host does not end the exchange: its host reads it again', async () => {
    // WHY: the session did not stop with the sender's host. Before, the restart
    // marked the exchange interrupted and nothing followed the session again, so its result was lost.
    const b = host()
    const before = host(new RunLedger())
    const child = await before.orchestrator.spawn('parent', ORDER, 0, undefined, link(() => b).remote)
    await before.settle()
    const run: RunExchanges = { sessionId: child.sessionId, runId: 'run-1', exchangeIds: [child.exchangeId] }
    b.orchestrator.received.runStarted(run)

    const after = host(new RunLedger())
    after.orchestrator.recover()
    expect(after.orchestrator.readExchange('parent', child.exchangeId)?.state).not.toBe('settled')
    const wire = link(() => b)
    await after.orchestrator.resumeRemote(async (senderSessionId, hostId) => senderSessionId === 'parent' && hostId === 'host-b' ? wire.remote : null)
    await after.settle()

    b.orchestrator.received.runSettled({ ...run, outcome: 'completed', resultText: 'Update: finished after your restart.', provider: 'codex' })
    await b.settle()
    await after.settle()
    expect(told(after.cards).at(-1)).toBe('settled:completed')
    expect(after.prompts.filter((prompt) => prompt.sessionId === 'parent').map((prompt) => prompt.prompt).join('\n')).toContain('finished after your restart')
  })

  test('a restart of the session\'s host ends the turn, and the sender hears it', async () => {
    const a = host()
    let b = host(new RunLedger())
    const wire = link(() => b)
    const child = await a.orchestrator.spawn('parent', ORDER, 0, undefined, wire.remote)
    await a.settle()
    b.orchestrator.received.runStarted({ sessionId: child.sessionId, runId: 'run-1', exchangeIds: [child.exchangeId] })

    wire.cut()
    b = host(new RunLedger())
    b.orchestrator.recover()
    wire.restore()
    await a.settle()

    expect(told(a.cards).at(-1)).toBe('settled:interrupted')
    expect(a.orchestrator.readExchange('parent', child.exchangeId)?.report?.reply).toBe(CHILD_INTERRUPTED_BY_RESTART)
  })
})
