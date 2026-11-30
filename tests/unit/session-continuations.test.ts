import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { Readable } from 'node:stream'
import type { SessionContinuation } from '@solus/contracts/session-continuation'
import type { SessionPrepareRequest } from '@solus/contracts/rpc'
import type { IpcContext, PromptOptions, SessionRunInput, WireNormalizedEvent } from '@solus/contracts/types'
import type { Actor } from '@solus/server/admission/actor'
import type { RemoteHost } from '@solus/server/execution/orchestration/remote-hosts'
import type { SessionActivity, SessionContinuationDeps } from '@solus/server/execution/sessions/session-continuations'
import { DatabaseSync } from './helpers/bun-sqlite'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// WHY: docs/plans/continue-on-another-host.md decisions 4 to 9. The source host
// runs a continuation, so it must survive a restart in every state, start only
// when the session is idle (not mid-turn, not in background), give way to new
// instructions from the person, and leave the session here, unchanged, when it
// fails. A second request while one runs would push the session twice.

const { SessionContinuations, continuationActivity } = await import('@solus/server/execution/sessions/session-continuations')
const { SessionRequestQueue } = await import('@solus/server/execution/sessions/session-request-queue')
const { registerSessionContinuationHandlers } = await import('@solus/server/transport/handlers/session-continuation-handlers')
const { getDb, closeDb } = await import('@solus/server/db')
afterAll(() => closeDb())

const ACTOR: Actor = { principal: { kind: 'owner', via: 'local', deviceId: null, deviceLabel: 'Mac', expiresAt: null }, user: null }
const HEAD = 'a'.repeat(40)
const OLD_HEAD = 'b'.repeat(40)

type SyncEnd = 'card-done' | 'card-error' | 'step-done' | 'step-error' | 'running' | 'current' | 'none'

/** A target host as the source reaches it: it records each call and ends its sync as the test says. */
function targetHost(options: { have?: string | null; syncEnd?: SyncEnd } = {}) {
  const listeners = new Set<(payload: { sessionId: string; event: WireNormalizedEvent }) => void>()
  const calls: string[] = []
  const prepared: SessionPrepareRequest[] = []
  const prompted: { ctx: IpcContext; options: PromptOptions }[] = []
  const emit = (sessionId: string, event: WireNormalizedEvent) => { for (const listener of [...listeners]) listener({ sessionId, event }) }
  const endSync = (sessionId: string) => {
    const end = options.syncEnd ?? 'card-done'
    queueMicrotask(() => {
      if (end === 'card-done') emit(sessionId, { type: 'status_card', card: { id: `session-sync-${sessionId}`, title: 'Session ready', icon: 'server', status: 'done', steps: [] } })
      if (end === 'card-error') emit(sessionId, { type: 'status_card', card: { id: `session-sync-${sessionId}`, title: 'Session sync failed', icon: 'server', status: 'error', syncFailureReason: 'provider-unavailable', steps: [{ id: 'preflight', label: 'Checking provider', status: 'error', detail: 'Codex is not installed.' }] } })
      // A prompt's sync is the `sync` step of the turn's setup card (decision 13).
      if (end === 'step-done') emit(sessionId, { type: 'status_card', card: { id: `remote-dispatch-${sessionId}`, title: 'Setting up', icon: 'server', status: 'active', steps: [{ id: 'sync', label: 'Syncing session', status: 'done' }, { id: 'agent', label: 'Start agent', status: 'active' }] } })
      if (end === 'step-error') emit(sessionId, { type: 'status_card', card: { id: `remote-dispatch-${sessionId}`, title: 'Session sync failed', icon: 'server', status: 'error', syncFailureReason: 'seat-required', steps: [{ id: 'sync', label: 'Syncing session', status: 'error', detail: 'Connect Codex.' }, { id: 'agent', label: 'Start agent', status: 'pending' }] } })
      if (end === 'running') emit(sessionId, { type: 'status_change', status: 'running', oldStatus: 'connecting' })
    })
  }
  const remote = {
    hostId: 'win', installationId: 'win', label: 'Windows',
    api: {
      getSessionInfos: async () => { calls.push('info'); return [{ head: options.have ?? null }] },
      sessionRepositoryReceive: async () => { calls.push('receive'); return { transferId: 'received-1', uploadSecret: 'upload-secret' } },
      watchSession: async () => { calls.push('watch'); return {} },
      unwatchSession: async () => { calls.push('unwatch') },
      sessionPrepare: async (request: SessionPrepareRequest) => {
        calls.push('prepare')
        prepared.push(request)
        if (options.syncEnd === 'current') return { state: 'current', head: HEAD }
        endSync(request.sessionId)
        return { state: 'started' }
      },
      prompt: async (ctx: IpcContext, promptOptions: PromptOptions) => {
        calls.push('prompt')
        prompted.push({ ctx, options: promptOptions })
        endSync(ctx.session.sessionId)
        return { disposition: 'started' }
      },
    },
    events: { subscribe: (_topic: string, listener: (payload: { sessionId: string; event: WireNormalizedEvent }) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
    onReconnected: () => () => {},
    call: <T,>(_what: string, request: () => Promise<T>) => request(),
    httpUrl: () => 'http://target.test',
  }
  // SAFETY: the run reads only these members of a remote host.
  return { remote: remote as unknown as RemoteHost, calls, prepared, prompted }
}

interface Harness {
  continuations: InstanceType<typeof SessionContinuations>
  published: (SessionContinuation | null)[]
  checkpoints: string[]
  uploads: { url: string; secret: string | null; bytes: number }[]
  newerCopies: string[]
  setActivity(activity: SessionActivity): void
}

function harness(target: ReturnType<typeof targetHost>, overrides: Partial<SessionContinuationDeps> = {}): Harness {
  let activity: SessionActivity = 'idle'
  const published: (SessionContinuation | null)[] = []
  const checkpoints: string[] = []
  const uploads: Harness['uploads'] = []
  const newerCopies: string[] = []
  const deps: SessionContinuationDeps = {
    activity: () => activity,
    checkpoint: async (sessionId) => { checkpoints.push(sessionId) },
    repository: () => ({ repository: 'local/repo', head: HEAD }),
    bundles: {
      start: async () => ({ state: 'ready', transferId: 'source-1', size: 4, head: HEAD, downloadSecret: 'download-secret' }),
      // SAFETY: the run reads the stream as bytes, as a file stream gives them.
      download: () => ({ kind: 'stream', size: 4, start: 0, stream: Readable.from([Buffer.from('git!')]) as never }),
    },
    connect: async () => target.remote,
    runInput: async () => ({ provider: 'codex', agentSessionId: 'thread', workingDirectory: '/src', projectPath: '/src', model: 'gpt', preferredModel: null, reasoningEffort: 'medium', fastMode: false, permissionMode: 'supervised', contextWindow: null, gitContext: null, worktreeBaseBranch: null } as unknown as SessionRunInput),
    markNewerCopy: (_sessionId, hostId) => { newerCopies.push(hostId) },
    publish: (_sessionId, continuation) => { published.push(continuation) },
    selfHostId: () => 'mac',
    fetchImpl: (async (url: string, init: RequestInit) => {
      const bytes = (await new Response(init.body).arrayBuffer()).byteLength
      uploads.push({ url, secret: new Headers(init.headers).get('authorization'), bytes })
      return new Response(null, { status: 204 })
    }) as typeof fetch,
    ...overrides,
  }
  return { continuations: new SessionContinuations(deps), published, checkpoints, uploads, newerCopies, setActivity: (next) => { activity = next } }
}

/** Lets the deferred idle check run. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 5))

let sequence = 0
let sessionId = ''
beforeEach(() => {
  sessionId = `session-${++sequence}`
  // A restart reads every row: each test starts with none.
  getDb().prepare('DELETE FROM session_continuations').run()
})

describe('a continuation', () => {
  test('starts at once on an idle session: checkpoint, push, sync, continued, and the newer copy note', async () => {
    const target = targetHost({ have: OLD_HEAD })
    const { continuations, published, checkpoints, uploads, newerCopies } = harness(target)
    const accepted = await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    expect(accepted.state).toBe('continuing')
    await continuations.settled(sessionId)
    expect(continuations.current(sessionId)).toMatchObject({ state: 'continued', targetHostId: 'win', targetLabel: 'Windows' })
    expect(published.map((entry) => entry?.state === 'continuing' ? entry.step : entry?.state)).toEqual(['pending', 'checkpoint', 'transfer', 'sync', 'continued'])
    expect(checkpoints).toEqual([sessionId])
    expect(uploads).toEqual([{ url: 'http://target.test/session-bundles/received-1', secret: 'Bearer upload-secret', bytes: 4 }])
    expect(target.prepared).toEqual([{ sessionId, knownHead: HEAD, sourceHostId: 'mac', receivedTransferId: 'received-1' }])
    expect(newerCopies).toEqual(['win'])
  })

  test('pushes nothing to a target that is current', async () => {
    const target = targetHost({ have: HEAD, syncEnd: 'current' })
    const { continuations, uploads } = harness(target)
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    await continuations.settled(sessionId)
    expect(uploads).toEqual([])
    expect(target.calls).not.toContain('receive')
    expect(continuations.current(sessionId)?.state).toBe('continued')
  })

  test('accepted mid-turn, it waits as pending and starts when the session is idle', async () => {
    const target = targetHost()
    const { continuations, checkpoints, setActivity } = harness(target)
    setActivity('turn')
    const accepted = await continuations.continue({ sessionId, targetHostId: 'win', questionId: 'q1', nextPrompt: 'Run the tests.' }, ACTOR)
    expect(accepted).toMatchObject({ state: 'pending', questionId: 'q1', nextPrompt: 'Run the tests.' })
    continuations.sessionStatusChanged(sessionId)
    await pause()
    expect(checkpoints).toEqual([])
    setActivity('idle')
    continuations.sessionStatusChanged(sessionId)
    await pause()
    await continuations.settled(sessionId)
    expect(continuations.current(sessionId)?.state).toBe('continued')
  })

  test('background work holds a pending continuation', async () => {
    const { continuations, checkpoints, setActivity } = harness(targetHost())
    setActivity('background')
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    continuations.sessionStatusChanged(sessionId)
    await pause()
    expect(checkpoints).toEqual([])
    expect(continuations.current(sessionId)?.state).toBe('pending')
  })

  test('with nextPrompt, the target runs it as a prompt that reads the push; a provider that starts ends the sync', async () => {
    const target = targetHost({ syncEnd: 'running' })
    const { continuations } = harness(target)
    await continuations.continue({ sessionId, targetHostId: 'win', nextPrompt: 'Run the tests.' }, ACTOR)
    await continuations.settled(sessionId)
    expect(target.calls).not.toContain('prepare')
    expect(target.prompted).toHaveLength(1)
    expect(target.prompted[0]!.options).toMatchObject({ prompt: 'Run the tests.', knownHead: HEAD, sourceHostId: 'mac', receivedTransferId: 'received-1' })
    expect(target.prompted[0]!.ctx.session).toMatchObject({ sessionId, provider: 'codex', agentSessionId: 'thread' })
    expect(continuations.current(sessionId)?.state).toBe('continued')
  })

  test('with nextPrompt, the sync step of the turn setup card ends the follow, done or failed', async () => {
    // WHY: decision 13. The target syncs a prompt as its turn's setup step, not
    // on the prepare card; the follow must read that step or wait 30 minutes.
    const done = targetHost({ syncEnd: 'step-done' })
    const first = harness(done)
    await first.continuations.continue({ sessionId, targetHostId: 'win', nextPrompt: 'Run the tests.' }, ACTOR)
    await first.continuations.settled(sessionId)
    expect(first.continuations.current(sessionId)?.state).toBe('continued')
    first.continuations.dismiss(sessionId)

    const failed = harness(targetHost({ syncEnd: 'step-error' }))
    await failed.continuations.continue({ sessionId, targetHostId: 'win', nextPrompt: 'Run the tests.' }, ACTOR)
    await failed.continuations.settled(sessionId)
    expect(failed.continuations.current(sessionId)).toEqual({ state: 'failed', targetHostId: 'win', targetLabel: 'Windows', reason: 'seat-required', message: 'Connect Codex.' })
  })

  test('a prompt after acceptance cancels a pending continuation: new instructions win', async () => {
    const { continuations, published, setActivity } = harness(targetHost())
    setActivity('turn')
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    continuations.admitPrompt(sessionId)
    expect(continuations.current(sessionId)).toBeNull()
    expect(published.at(-1)).toBeNull()
  })

  test('a prompt while the session is continuing is refused', async () => {
    let release = () => {}
    const { continuations } = harness(targetHost(), { checkpoint: () => new Promise<void>((resolve) => { release = resolve }) })
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    expect(() => continuations.admitPrompt(sessionId)).toThrow('continuing on Windows')
    release()
    await continuations.settled(sessionId)
  })

  test('Keep it here cancels a pending continuation', async () => {
    const { continuations, setActivity } = harness(targetHost())
    setActivity('turn')
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    continuations.cancel(sessionId)
    expect(continuations.current(sessionId)).toBeNull()
  })

  test('a second request while one is pending is refused', async () => {
    const { continuations, setActivity } = harness(targetHost())
    setActivity('turn')
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    await expect(continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)).rejects.toThrow('already continues')
  })

  test('a failed sync releases the session with the reason; Dismiss clears it and a new request is taken', async () => {
    const { continuations, newerCopies } = harness(targetHost({ syncEnd: 'card-error' }))
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    await continuations.settled(sessionId)
    expect(continuations.current(sessionId)).toEqual({ state: 'failed', targetHostId: 'win', targetLabel: 'Windows', reason: 'provider-unavailable', message: 'Codex is not installed.' })
    expect(newerCopies).toEqual([])
    // A failed row does not hold the session: a prompt runs here.
    expect(() => continuations.admitPrompt(sessionId)).not.toThrow()
    continuations.dismiss(sessionId)
    expect(continuations.current(sessionId)).toBeNull()
  })

  test('a target that the run cannot dial fails as target-unreachable', async () => {
    const target = targetHost()
    let dials = 0
    const { continuations } = harness(target, { connect: async () => (++dials === 1 ? target.remote : { error: 'Windows is offline.' }) })
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    await continuations.settled(sessionId)
    expect(continuations.current(sessionId)).toMatchObject({ state: 'failed', reason: 'target-unreachable', message: 'Windows is offline.' })
  })

  test('a failed checkpoint fails before anything goes to the target', async () => {
    const target = targetHost()
    const { continuations } = harness(target, { checkpoint: async () => { throw new Error('disk full') } })
    await continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    await continuations.settled(sessionId)
    expect(continuations.current(sessionId)).toMatchObject({ state: 'failed', reason: 'commit-failed' })
    expect(target.calls).toEqual([])
  })
})

describe('after a restart', () => {
  test('a pending row of an idle session starts', async () => {
    const before = harness(targetHost())
    before.setActivity('turn')
    await before.continuations.continue({ sessionId, targetHostId: 'win', nextPrompt: 'Go on.' }, ACTOR)
    const target = targetHost({ syncEnd: 'running' })
    const after = harness(target)
    after.continuations.recover()
    await after.continuations.settled(sessionId)
    expect(after.continuations.current(sessionId)?.state).toBe('continued')
    // The prompt and the person who accepted survive the restart.
    expect(target.prompted[0]!.options.prompt).toBe('Go on.')
  })

  test('a pending row of a busy session waits', async () => {
    const before = harness(targetHost())
    before.setActivity('turn')
    await before.continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    const after = harness(targetHost())
    after.setActivity('turn')
    after.continuations.recover()
    await after.continuations.settled(sessionId)
    expect(after.continuations.current(sessionId)?.state).toBe('pending')
    expect(after.checkpoints).toEqual([])
  })

  test('a continuing row starts again from its checkpoint', async () => {
    const before = harness(targetHost(), { checkpoint: () => new Promise<void>(() => {}) })
    await before.continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    expect(before.continuations.current(sessionId)).toMatchObject({ state: 'continuing', step: 'checkpoint' })
    // The process stopped here. A new one reads the same row.
    const after = harness(targetHost())
    after.continuations.recover()
    await after.continuations.settled(sessionId)
    expect(after.checkpoints).toEqual([sessionId])
    expect(after.continuations.current(sessionId)?.state).toBe('continued')
  })

  test('a continued or failed row stays as it is', async () => {
    const done = harness(targetHost())
    await done.continuations.continue({ sessionId, targetHostId: 'win' }, ACTOR)
    await done.continuations.settled(sessionId)
    const after = harness(targetHost())
    after.continuations.recover()
    await after.continuations.settled(sessionId)
    expect(after.checkpoints).toEqual([])
    expect(after.continuations.current(sessionId)?.state).toBe('continued')
    expect(getDb().prepare('SELECT COUNT(*) AS count FROM session_continuations WHERE session_id = ?').get(sessionId)).toEqual({ count: 1 })
  })
})

describe('what holds a session', () => {
  // WHY: decision 6. A turn that the scheduler took from the queue (a turn a restart
  // continues, a queue drain) runs before its run request is registered. A
  // continuation that started in that gap pushed the session without that turn,
  // and the turn then ran here: the two hosts had different histories.
  test('a queued prompt that the scheduler took is a turn until it settles', () => {
    const queue = new SessionRequestQueue()
    const entry = { queueId: 'q-1', sessionId: 'held', prompt: 'Continue where you left off', enqueuedAt: 1, reason: 'busy' as const,
      run: { input: {} as SessionRunInput, options: { prompt: 'Continue where you left off' }, tools: [], sessionId: 'held', target: { kind: 'session' as const, sessionId: 'held' } },
      resolve: () => {}, reject: () => {} }
    // SAFETY: continuationActivity reads only these members of the runtime.
    const rt = {
      activeRunRequests: new Map(), activeSessions: new Map(), launcher: { pendingSetupControllers: new Map() },
      scheduler: { requestQueue: queue, queuedPromptsForSession: (id: string) => queue.get(id) ?? [] },
    } as unknown as Parameters<typeof continuationActivity>[0]
    queue.enqueue(entry)
    expect(continuationActivity(rt, 'held')).toBe('turn')
    queue.claim('held')
    expect(continuationActivity(rt, 'held')).toBe('turn')
    queue.settle(entry)
    expect(continuationActivity(rt, 'held')).toBe('idle')
  })
})

describe('the target list a client asks for', () => {
  // WHY: decision 10. The picker shows a note only when the session's shared
  // checkouts hold other changed files; absent means none stay.
  test('names the changed files that stay, and leaves the field out when none do', async () => {
    const answer = async (staying: number) => {
      const handlers = new Map<string, (args: unknown[], ctx: { actor: Actor }) => unknown>()
      // SAFETY: the handlers read only `register` of the server.
      const server = { register: (name: string, handler: (args: unknown[], ctx: { actor: Actor }) => unknown) => { handlers.set(name, handler) } } as unknown as Parameters<typeof registerSessionContinuationHandlers>[0]
      registerSessionContinuationHandlers(server, { continue: async () => { throw new Error('unused') }, cancel: () => {}, dismiss: () => {} },
        async () => [{ hostId: 'win', label: 'Windows', os: 'windows', reason: null }], async () => staying)
      return handlers.get('sessionContinuationTargets')!([{ sessionId: 's1' }], { actor: ACTOR })
    }
    expect(await answer(2)).toEqual({ targets: [{ hostId: 'win', label: 'Windows', os: 'windows', reason: null }], stayingChangedFiles: 2 })
    expect(await answer(0)).toEqual({ targets: [{ hostId: 'win', label: 'Windows', os: 'windows', reason: null }] })
  })
})

