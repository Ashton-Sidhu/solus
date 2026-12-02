import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isChat } from '@solus/contracts/chat'
import { encodePathAsFolder, type AgentId } from '@solus/contracts/types'
import { HOST_ACTOR } from '@solus/server/admission/actor'
import { ANY_ORGANIZATION } from '@solus/server/admission/principal'
import { getSessionRecord, upsertOwnSessionRecord } from '@solus/server/data/sessions/session-records'
import { completeSessionHandoff, registerSessionLineage, resolveSessionLineageById } from '@solus/server/data/sessions/session-lineage'
import { SessionRuntime } from '@solus/server/execution/session-runtime'
import { actAsHostForTests } from '@solus/server/execution/seats/acting-identity'
import { sessionWorkspace } from '@solus/server/execution/sessions/session-workspace'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'solus-session-move-test-')))
const runtime = new SessionRuntime(new Map())
const source = join(root, 'source')
const replacement = join(root, 'replacement')

beforeAll(() => {
  actAsHostForTests()
  mkdirSync(source)
  mkdirSync(replacement)
  writeFileSync(join(source, 'notes.txt'), 'Keep this file here.')
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

async function session(provider: AgentId, cwd = source) {
  const sessionId = randomUUID()
  const threadId = randomUUID()
  registerSessionLineage({ sessionId, provider, cwd, providerSessionId: threadId })
  await upsertOwnSessionRecord({
    sessionId, provider, cwd, projectRoot: cwd, projectPath: encodePathAsFolder(cwd),
    lastActivityAt: Date.now(), customTitle: 'Project notes', branch: 'main', place: 'project',
  })
  return { sessionId, threadId }
}

test.each(['claude-code', 'codex', 'antigravity'] as const)('%s keeps its old thread and creates a fresh continuation in the new folder', async (provider) => {
  const { sessionId, threadId } = await session(provider)
  const other = await session(provider)
  expect(await sessionWorkspace(runtime, { sessionId }, HOST_ACTOR)).toMatchObject({ cwd: source, busy: false, missing: false })

  await expect(sessionWorkspace(runtime, { sessionId, move: { from: source, folder: replacement } }, HOST_ACTOR))
    .resolves.toMatchObject({ cwd: replacement, projectRoot: replacement, moved: true })
  const lineage = resolveSessionLineageById(sessionId)!
  expect(lineage.members.map((member) => [member.cwd, member.providerSessionId])).toEqual([[source, threadId], [replacement, null]])
  expect(runtime.handoffs.pendingHandoffFor(sessionId)).toEqual({ fromProvider: provider, fromSessionId: threadId, workspaceMove: true })
  expect(readFileSync(join(source, 'notes.txt'), 'utf8')).toBe('Keep this file here.')
  expect((await getSessionRecord(ANY_ORGANIZATION, other.sessionId))?.cwd).toBe(source)

  // A transcript scan can finish after the move. Its old checkout must not win.
  await upsertOwnSessionRecord({
    sessionId, provider, cwd: source, projectRoot: source, projectPath: encodePathAsFolder(source),
    lastActivityAt: Date.now(),
  }, { indexedThreadId: threadId })
  expect(await getSessionRecord(ANY_ORGANIZATION, sessionId)).toMatchObject({
    sessionId, customTitle: 'Project notes', cwd: replacement, branch: null,
  })

  const freshThreadId = randomUUID()
  completeSessionHandoff(sessionId, provider, freshThreadId, replacement)
  expect(resolveSessionLineageById(sessionId)?.members.map((member) => member.providerSessionId)).toEqual([threadId, freshThreadId])
})

test('recovers a missing folder into an empty chat and rejects stale recovery requests', async () => {
  const missing = join(root, 'removed')
  const { sessionId } = await session('codex', missing)
  expect(await sessionWorkspace(runtime, { sessionId }, HOST_ACTOR)).toMatchObject({ missing: true })
  const moved = await sessionWorkspace(runtime, { sessionId, move: { from: missing, folder: null, onlyIfMissing: true } }, HOST_ACTOR)
  expect(moved.projectRoot).toBeNull()
  expect(isChat(moved.cwd)).toBe(true)
  expect(readdirSync(moved.cwd)).toEqual([])
  expect(existsSync(missing)).toBe(false)
  await expect(sessionWorkspace(runtime, { sessionId, move: { from: missing, folder: replacement, onlyIfMissing: true } }, HOST_ACTOR))
    .rejects.toThrow('session changed')
  expect(await getSessionRecord(ANY_ORGANIZATION, sessionId)).toMatchObject({ cwd: moved.cwd, place: 'chat' })
})

test('leaves the source alone when a turn is being admitted or the folder was restored', async () => {
  const { sessionId } = await session('codex')
  runtime.admittingTurns.set(sessionId, 1)
  const move = { from: source, folder: replacement }
  try {
    await expect(sessionWorkspace(runtime, { sessionId, move }, HOST_ACTOR)).rejects.toThrow('running and queued')
  } finally {
    runtime.admittingTurns.delete(sessionId)
  }
  await expect(sessionWorkspace(runtime, { sessionId, move: { ...move, onlyIfMissing: true } }, HOST_ACTOR))
    .rejects.toThrow('available again')
  await expect(sessionWorkspace(runtime, { sessionId, move: { ...move, folder: process.env.SOLUS_DATA_DIR! } }, HOST_ACTOR))
    .rejects.toThrow('data folder')
  expect(resolveSessionLineageById(sessionId)?.active.cwd).toBe(source)
})

test('the next turn starts in the new folder and reads both parts of the same conversation', async () => {
  const { ReplayBackend } = await import('@solus/server/execution/agents/replay/replay-backend')
  const { defaultContextWindowFor } = await import('@solus/contracts/types')
  const backend = new ReplayBackend({
    historyDirectory: join(root, 'replay'),
    scenarios: [{ id: 'fixture', label: 'Fixture', turns: [[{ event: { type: 'text_chunk', text: 'Done.' } }]] }],
  })
  const replay = new SessionRuntime(new Map([['replay', backend]]))
  const sessionId = randomUUID()
  const run = (prompt: string, agentSessionId: string | null) => replay.runTurn({
    sessionId,
    target: agentSessionId ? { kind: 'session', sessionId } : { kind: 'new-session' },
    options: { prompt },
    tools: [],
    actor: HOST_ACTOR,
    input: {
      provider: 'replay', agentSessionId, forked: false,
      workingDirectory: source, projectPath: source, gitContext: null,
      worktreeBaseBranch: null, contextWindow: defaultContextWindowFor('replay', 'fixture'),
      model: 'fixture', preferredModel: 'fixture', reasoningEffort: 'medium',
      fastMode: false, permissionMode: 'supervised', rateLimitBehavior: 'queue', extraInstructions: '',
    },
  })
  try {
    const first = await run('Review the old project.', null)
    const original = (await first.agentSessionId).agentSessionId
    await first.done
    // The lifecycle can settle before the final record write and backend exit.
    for (let attempt = 0; attempt < 50; attempt++) {
      const workspace = await sessionWorkspace(replay, { sessionId }, HOST_ACTOR)
      if (!workspace.busy) break
      await Bun.sleep(5)
    }
    await sessionWorkspace(replay, { sessionId, move: { from: source, folder: replacement } }, HOST_ACTOR)
    // The caller kept its old folder and provider thread. The host decides both.
    const next = await run('Check the new project.', original)
    const fresh = (await next.agentSessionId).agentSessionId
    await next.done
    expect(fresh).not.toBe(original)
    expect(resolveSessionLineageById(sessionId)?.active).toMatchObject({ cwd: replacement, providerSessionId: fresh })
    const page = await replay.history.loadHandoffPage('replay', sessionId, replacement, 10)
    expect(page.messages.filter((message) => message.role === 'user').map((message) => message.content))
      .toEqual(['Review the old project.', 'Check the new project.'])
  } finally {
    replay.shutdown()
  }
})

test('only one concurrent move can use the same source folder', async () => {
  const { sessionId } = await session('codex')
  const alternative = join(root, 'alternative')
  mkdirSync(alternative)
  const results = await Promise.allSettled([replacement, alternative].map((folder) =>
    sessionWorkspace(runtime, { sessionId, move: { from: source, folder } }, HOST_ACTOR),
  ))
  const moves = results.filter((result) => result.status === 'fulfilled')
  expect(moves).toHaveLength(1)
  expect(resolveSessionLineageById(sessionId)?.active.cwd).toBe(moves[0]?.value.cwd)
})

test('preserves a transcript guest link but refuses to grant workspace access by moving', async () => {
  const { getDb } = await import('@solus/server/db')
  const { sessionId } = await session('codex')
  const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
  const linkId = randomUUID()
  getDb().prepare(`
    INSERT INTO acl_entry (id, resource_kind, resource_id, subject_kind, role, created_by, created_at, organization_id)
    VALUES (?, 'session', ?, 'everyone', 'viewer', 'host', ?, ?)
  `).run(linkId, sessionId, Date.now(), record!.organizationId)
  const move = { from: source, folder: replacement }
  await expect(sessionWorkspace(runtime, { sessionId, move }, HOST_ACTOR)).rejects.toThrow('guest link gives access')
  expect(resolveSessionLineageById(sessionId)?.active.cwd).toBe(source)

  const actions = JSON.stringify(['read.transcript'])
  getDb().prepare("UPDATE acl_entry SET role = 'custom', actions = ? WHERE id = ?").run(actions, linkId)
  await sessionWorkspace(runtime, { sessionId, move }, HOST_ACTOR)
  expect(getDb().prepare('SELECT resource_id, actions FROM acl_entry WHERE id = ?').get(linkId))
    .toMatchObject({ resource_id: sessionId, actions })
})
