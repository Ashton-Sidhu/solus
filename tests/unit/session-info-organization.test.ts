import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { SessionMeta } from '@solus/contracts/types'
import type { SessionRuntime } from '@solus/server/execution/session-runtime'
import type { HostEventPublisher } from '@solus/server/transport/events/host-event-publisher'
import { resetTestDatabase } from './helpers/test-db'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// docs/plans/workspace-and-machines.md §6: a host names the organization of a
// session's record when it describes the session, so a client can still find
// the record once this machine is removed.

type Principal = import('@solus/server/admission/principal').Principal

const previousDataDir = process.env.SOLUS_DATA_DIR
let dataDir: string
let records: typeof import('@solus/server/data/sessions/session-records')
let serverModule: typeof import('@solus/server/transport/server')
let historyHandlers: typeof import('@solus/server/transport/handlers/history-handlers')
let dbModule: typeof import('@solus/server/db')

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-session-info-organization-'))
  process.env.SOLUS_DATA_DIR = dataDir
  records = await import('@solus/server/data/sessions/session-records')
  serverModule = await import('@solus/server/transport/server')
  historyHandlers = await import('@solus/server/transport/handlers/history-handlers')
  dbModule = await import('@solus/server/db')
})

afterAll(async () => {
  await resetTestDatabase()
  dbModule.closeDb()
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

const LOCAL_OWNER: Principal = { kind: 'owner', via: 'local', expiresAt: null, deviceId: null, deviceLabel: 'Mac' }

function providerMeta(sessionId: string): SessionMeta {
  return { provider: 'claude-code', sessionId, slug: null, firstMessage: 'Hi', lastTimestamp: '', size: 1, cwd: '/repo', projectPath: '-repo' }
}

test('a host names the organization of a session\'s record beside its provider metadata', async () => {
  await records.upsertOwnSessionRecord({ sessionId: 'org-session', provider: 'claude-code', projectPath: '-repo', lastActivityAt: 1 })
  await records.assignSessionOrganization('org-session', 'org1')
  const server = new serverModule.SolusServer()
  historyHandlers.registerHistoryHandlers(server, {
    // SAFETY: the metadata reads under test touch only the provider history reader; the publisher is never called.
    sessionRuntime: { history: {
      getSessionInfo: async (sessionId: string) => providerMeta(sessionId),
      describeSession: async (sessionId: string) => ({ lineage: null, meta: providerMeta(sessionId) }),
    } } as never as SessionRuntime,
    events: {} as HostEventPublisher,
    agentIdFromContext: () => 'claude-code',
    exchangeProgress: () => undefined,
  })
  const ctx = { clientId: 'ipc:owner', principal: LOCAL_OWNER }

  const [recorded, unrecorded] = await server.handle('getSessionInfos', [['org-session', 'no-record']], ctx)
  const described = await server.handle('describeSession', ['org-session'], ctx)

  expect(recorded).toMatchObject({ firstMessage: 'Hi', organizationId: 'org1' })
  expect(described.meta?.organizationId).toBe('org1')
  // A session the host keeps no record of names no organization.
  expect(unrecorded?.organizationId).toBeUndefined()
})

test('a session that a session on another host started names that session as its starter, so its tab nests under it', async () => {
  // WHY: a client puts a session's tab under its parent from the session's
  // delegation, else from its starter. A session that another host started
  // has no delegation here. Its provider metadata does not carry the starter,
  // so the host adds it from the record, or the tab shows as a row of its own.
  await records.upsertOwnSessionRecord({
    sessionId: 'remote-started', provider: 'claude-code', projectPath: '-repo', lastActivityAt: 1,
    startedBy: { kind: 'session', hostLabel: 'Mac mini', sessionId: 'sender-on-mac' },
  })
  const server = new serverModule.SolusServer()
  historyHandlers.registerHistoryHandlers(server, {
    // SAFETY: the metadata reads under test touch only the provider history reader; the publisher is never called.
    sessionRuntime: { history: {
      getSessionInfo: async (sessionId: string) => providerMeta(sessionId),
      describeSession: async (sessionId: string) => ({ lineage: null, meta: providerMeta(sessionId) }),
    } } as never as SessionRuntime,
    events: {} as HostEventPublisher,
    agentIdFromContext: () => 'claude-code',
    exchangeProgress: () => undefined,
  })
  const ctx = { clientId: 'ipc:owner', principal: LOCAL_OWNER }
  const starter = { kind: 'session', hostLabel: 'Mac mini', sessionId: 'sender-on-mac' }

  expect((await server.handle('getSessionInfo', ['remote-started'], ctx))?.startedBy).toEqual(starter)
  expect((await server.handle('describeSession', ['remote-started'], ctx)).meta?.startedBy).toEqual(starter)
})

test('on a restarted host only an open joins the watch, for the requesting reader; a page read never does', async () => {
  const ctx = { clientId: 'phone-a', principal: LOCAL_OWNER }
  const request = { sessionId: 'saved', provider: 'codex' as const, turnLimit: 2, knownHistoryBlocks: [] }
  const source = { before: null, messages: [{ role: 'assistant', content: 'saved reply', timestamp: 1 }] }
  const watch = mock(() => ({ runtime: null }))
  const activeSessions = new Set<string>()
  const start = () => {
    const server = new serverModule.SolusServer()
    historyHandlers.registerHistoryHandlers(server, {
      // This fixture supplies the provider page and the host's active-session lookup.
      sessionRuntime: { hasRun: (sessionId: string) => activeSessions.has(sessionId), runningTurnStartedAt: () => undefined, history: { loadSessionPage: async () => source, describeSession: async () => ({ lineage: null, meta: null }) } } as never as SessionRuntime,
      events: {} as HostEventPublisher,
      agentIdFromContext: () => 'codex',
      exchangeProgress: () => undefined,
    })
    server.register('watchSession', ([input], caller) => {
      expect(caller.clientId).toBe(ctx.clientId)
      expect(input).toEqual({ sessionId: 'saved', attachRuntime: true })
      return watch()
    })
    return server
  }
  const saved = await start().handle('loadSessionPage', [request], ctx)
  const resume = { ...request, knownHistoryBlocks: saved.historyBlocks!.map(block => block.hash) }
  const restarted = start()
  const cold = { ...request, openSession: true }
  expect(await restarted.handle('loadSessionPage', [cold], ctx)).toMatchObject({
    openingDescription: { meta: null, lineage: null }, messages: source.messages, resumedWatch: { runtime: null },
  })
  // A page read of the same rows sends no rows again and joins no watch.
  const reread = await restarted.handle('loadSessionPage', [resume], ctx)
  expect(reread.messages).toEqual([])
  expect(reread.resumedWatch).toBeUndefined()
  activeSessions.add(request.sessionId)
  // An open joins a running session's watch too: the page leaves out the turn it replays.
  const running = await restarted.handle('loadSessionPage', [cold], ctx)
  expect(running.openingDescription).toEqual({ meta: null, lineage: null })
  expect(running.resumedWatch).toEqual({ runtime: null })
  activeSessions.clear()
  source.messages[0]!.content = 'edited reply'
  const changed = await restarted.handle('loadSessionPage', [resume], ctx)
  expect(changed.messages[0]?.content).toBe('edited reply')
  expect(changed.resumedWatch).toBeUndefined()
  expect(watch).toHaveBeenCalledTimes(2)
})
