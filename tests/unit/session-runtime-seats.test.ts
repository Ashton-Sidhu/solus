import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { actorFor } from '@solus/server/admission/actor'
import { memberActor } from './helpers/actors'
import { installTestIdentities } from './helpers/acting-identities'
import { Database } from 'bun:sqlite'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentRunRequest } from '@solus/server/execution/agents/agent-runner'
import type { AgentBackend, RunHandle } from '@solus/server/execution/agents/agent-backend'
import type { IpcContext } from '@solus/contracts/types'

mock.module('node:sqlite', () => ({ DatabaseSync }))

let SessionRuntime: typeof import('@solus/server/execution/session-runtime')['SessionRuntime']
let SeatManager: typeof import('@solus/server/execution/seats/seat-manager')['SeatManager']

beforeAll(async () => {
  // A prompt reaches the host from a person's call, in that call's acting scope; here, the host's.
  ;(await import('@solus/server/execution/seats/acting-identity')).actAsHostForTests()
  ;({ SessionRuntime } = await import('@solus/server/execution/session-runtime'))
  ;({ SeatManager } = await import('@solus/server/execution/seats/seat-manager'))
  installTestIdentities()
})

// The launcher refuses a working directory that does not exist.
const projectDir = mkdtempSync(join(tmpdir(), 'plane-seats-project-'))
afterAll(() => rmSync(projectDir, { recursive: true, force: true }))

// Step 2 plan §3.3 and exit criterion 2: a member with no seat is refused with
// SEAT_REQUIRED and no process is spawned; with one, the run request carries it.

function backend(beforeExit?: (emit: (event: object) => void) => void) {
  const emitter = new EventEmitter() as EventEmitter & Pick<AgentBackend, 'id' | 'metadata' | 'permissions' | 'startRun' | 'getPendingHandles' | 'getSessionHandle' | 'shutdown' | 'getEnrichedError' | 'cancelSession'>
  const started: AgentRunRequest[] = []
  const handles = new Map<string, RunHandle>()
  emitter.id = 'claude-code'
  emitter.metadata = { id: 'claude-code', label: 'Claude', models: [], defaultModel: '' }
  emitter.permissions = { getPendingInfo: () => undefined, respondToPermission: () => false, respondToQuestion: () => false, clearPendingForSession: () => {}, setCurrentSessionId: () => {} }
  emitter.getEnrichedError = () => ({ message: '', stderrTail: [], exitCode: null, elapsedMs: 0, toolCallCount: 0 })
  emitter.startRun = (request: AgentRunRequest) => {
    started.push(request)
    let resolve!: () => void
    const runPromise = new Promise<void>((res) => { resolve = res })
    // The thread id is known at once, as on a resume, so the lifecycle needs no session_init.
    const threadId = `thread-${started.length}`
    const handle: RunHandle = {
      agentSessionId: threadId,
      persistence: request.persistence,
      startedAt: Date.now(),
      toolCallCount: 0,
      sawPermissionRequest: false,
      permissionDenials: [],
      abortController: new AbortController(),
      runPromise,
      _resolveRun: resolve,
      _rejectRun: () => {},
    }
    handles.set(threadId, handle)
    setImmediate(() => {
      beforeExit?.((event) => emitter.emit('normalized', threadId, event))
      resolve()
      emitter.emit('exit', threadId, 0, null)
    })
    return handle
  }
  emitter.getPendingHandles = () => []
  emitter.getSessionHandle = (threadId) => handles.get(threadId)
  emitter.shutdown = () => {}
  emitter.cancelSession = () => false
  return { value: emitter, started }
}

const cleanups: Array<() => void> = []
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup() })

function harness(beforeExit?: Parameters<typeof backend>[0]) {
  const fake = backend(beforeExit)
  const plane = new SessionRuntime(new Map([['claude-code', fake.value as never]]))
  const root = mkdtempSync(join(tmpdir(), 'plane-seats-'))
  const db = new Database(':memory:') as unknown as DatabaseSync
  const seats = new SeatManager({ db, seatsRoot: join(root, 'seats'), hostClaudeDir: join(root, '.claude'), hostCodexHome: join(root, '.codex') })
  plane.useSeats(seats)
  cleanups.push(() => { plane.shutdown(); rmSync(root, { recursive: true, force: true }) })
  return { plane, seats, started: fake.started }
}

function ctx(sessionId: string): IpcContext {
  return {
    session: { sessionId, provider: 'claude-code', agentSessionId: null, workingDirectory: projectDir, origin: 'user' },
    window: {},
    statusBar: { activeAgent: 'claude-code', model: null, reasoningEffort: 'medium', permissionMode: 'full-access' },
  } as unknown as IpcContext
}

describe('seats at dispatch', () => {
  test('a member with no seat is refused with SEAT_REQUIRED and nothing is spawned', async () => {
    const { plane, started } = harness()
    let refusal: unknown
    try {
      await plane.dispatch.submitPrompt(ctx('s1'), { prompt: 'hello' }, { clientId: 'c1', actor: memberActor('bob', 'Bob') })
    } catch (error) { refusal = error }
    expect((refusal as { code?: string }).code).toBe('SEAT_REQUIRED')
    expect(started).toHaveLength(0)
  })

  test('the host owner runs on the host login; a connected member\'s seat rides the run request', async () => {
    const { plane, seats, started } = harness()
    await plane.dispatch.submitPrompt(ctx('s-owner'), { prompt: 'hello' }, { clientId: 'c1', actor: actorFor({ kind: 'owner', via: 'local', expiresAt: null, deviceId: null, deviceLabel: 'Mac' }) })
    expect(started[0]?.seat).toMatchObject({ seat: { kind: 'host-login' } })
    expect(started[0]?.seat?.envToken).toBeUndefined()

    seats.storeToken({ kind: 'user', userId: { kind: 'account', accountId: 'bob' } }, 'claude-code', 'bob-token')
    await plane.dispatch.submitPrompt(ctx('s-bob'), { prompt: 'hi from Bob', clientPromptId: 'p-bob' }, { clientId: 'c2', actor: memberActor('bob', 'Bob') })
    expect(started[1]?.seat).toMatchObject({ seat: { kind: 'user', userId: { kind: 'account', accountId: 'bob' } }, provider: 'claude-code', envToken: 'bob-token' })
  })

  test('a guest\'s prompt never runs on the login of the person who shared the link', async () => {
    // WHY (provider-terms-compliance.md decision 2): a guest has no provider login,
    // and a turn on Bob's would make his account available to another person.
    const { plane, seats, started } = harness()
    seats.storeToken({ kind: 'user', userId: { kind: 'account', accountId: 'bob' } }, 'claude-code', 'bob-token')
    const guest = actorFor({ kind: 'guest', guestId: 'g1', displayName: 'Maya', deviceId: 'g1', share: { resource: { kind: 'session', id: 's-guest' }, role: 'custom', sharedByUserId: 'bob', linkSecretHash: 'h' }, expiresAt: 0, deviceLabel: 'Guest link' })
    await expect(plane.dispatch.submitPrompt(ctx('s-guest'), { prompt: 'hi from a guest', clientPromptId: 'p-guest' }, { clientId: 'c2', actor: guest })).rejects.toThrow()
    expect(started).toHaveLength(0)
  })

  test('a provider that refuses the member\'s login expires their seat, so the next prompt asks them to reconnect', async () => {
    // Seat plan §3.7: a refused credential stops reading as connected. The
    // clients show the sign-in card from the same error event.
    const { plane, seats, started } = harness((emit) => {
      emit({ type: 'session_init', sessionId: 'thread-1', model: '', tools: [], mcpServers: [], skills: [], agents: [], slashCommands: [] })
      emit({ type: 'error', message: 'Invalid API key · Please run /login', isError: true, kind: 'auth' })
    })
    const bob = { kind: 'user', userId: { kind: 'account', accountId: 'bob' } } as const
    await seats.storeToken(bob, 'claude-code', 'bob-token')
    const actor = memberActor('bob', 'Bob')
    await plane.dispatch.submitPrompt(ctx('s-refused'), { prompt: 'hello' }, { clientId: 'c1', actor })
    expect(started).toHaveLength(1)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))

    expect(await seats.status(bob, 'claude-code')).toMatchObject({ state: 'expired', error: 'Invalid API key · Please run /login' })
    let refusal: unknown
    try {
      await plane.dispatch.submitPrompt(ctx('s-refused-2'), { prompt: 'again' }, { clientId: 'c1', actor })
    } catch (error) { refusal = error }
    expect((refusal as { code?: string }).code).toBe('SEAT_REQUIRED')
    expect(started).toHaveLength(1)
  })

  test('a prompt id seen in another session is not a duplicate', async () => {
    // WHY: a client prompt id is unique only to the client that made it; older
    // clients counted `msg-1`, `msg-2`… from zero on each reload. Matching the id
    // alone against past turns dropped a new session's first prompt as a replay.
    const { plane, started } = harness()
    const owner = { clientId: 'c1', actor: actorFor({ kind: 'owner', via: 'local', expiresAt: null, deviceId: null, deviceLabel: 'Mac' }) }
    expect(await plane.dispatch.submitPrompt(ctx('s-first'), { prompt: 'first', clientPromptId: 'msg-1' }, owner)).toMatchObject({ disposition: 'started' })

    expect(await plane.dispatch.submitPrompt(ctx('s-second'), { prompt: 'second', clientPromptId: 'msg-1' }, owner)).toMatchObject({ disposition: 'started' })
    expect(await plane.dispatch.submitPrompt(ctx('s-first'), { prompt: 'first', clientPromptId: 'msg-1' }, owner)).toEqual({ disposition: 'duplicate' })
    expect(started).toHaveLength(2)
  })
})

describe('a running turn keeps one login (provider-terms-compliance.md decision 3)', () => {
  const owner = actorFor({ kind: 'owner', via: 'local', expiresAt: null, deviceId: null, deviceLabel: 'Mac' })

  test('only a prompt on the same login goes into the running provider process', () => {
    // WHY: a steer joins the provider process of the running turn, so Bob's words
    // in Alice's turn would use Alice's subscription. Bob's prompt waits and
    // starts a turn on his own seat instead.
    const { plane } = harness()
    plane.rememberSessionActor('s1', owner)
    expect(plane.sharesRunSeat('s1', owner)).toBe(true)
    // The host's own work runs on the host login too.
    expect(plane.sharesRunSeat('s1', undefined)).toBe(true)
    expect(plane.sharesRunSeat('s1', memberActor('bob', 'Bob'))).toBe(false)

    plane.rememberSessionActor('s1', memberActor('bob', 'Bob'))
    expect(plane.sharesRunSeat('s1', memberActor('bob', 'Bob'))).toBe(true)
    expect(plane.sharesRunSeat('s1', memberActor('cara', 'Cara'))).toBe(false)
    expect(plane.sharesRunSeat('s1', owner)).toBe(false)

    // A turn for no person runs on the host login, whoever ran the turn before it.
    plane.rememberSessionActor('s1', undefined)
    expect(plane.sharesRunSeat('s1', owner)).toBe(true)
    expect(plane.sharesRunSeat('s1', memberActor('bob', 'Bob'))).toBe(false)
  })

  test('a steer from another login is not sent: the caller queues it', async () => {
    const { plane } = harness()
    plane.rememberSessionActor('s1', owner)
    const session = { sessionId: 's1', agentSessionId: 'thread-1', backendId: 'claude-code', status: 'running', pendingInputEvents: [], lastActivityAt: 0, promptCount: 1 }
    const request = { sessionId: 's1', actor: memberActor('bob', 'Bob'), options: { prompt: 'and also this' }, input: { provider: 'claude-code' } }
    expect(await plane.launcher.steerActiveTurn(request as never, 'thread-1', session as never)).toBeNull()
  })
})
