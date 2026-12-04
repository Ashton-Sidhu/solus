import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import { resetTestDatabase } from './helpers/test-db'
import { actorFor, ownerKeyOf } from '@solus/server/admission/actor'
import type { Principal } from '@solus/server/admission/principal'
import { ShareManager } from '@solus/server/sharing/share-manager'
import { attachedTask } from './helpers/task-handle'

/**
 * A session owns its pull request links, and a task reads the links of its
 * sessions (docs/plans/session-pull-requests.md).
 */

mock.module('node:sqlite', () => ({ DatabaseSync }))

const PERSON = { kind: 'user' as const, user: { id: { kind: 'account' as const, accountId: 'user-1' }, displayName: 'Test User' } }
const SYSTEM = { kind: 'system' as const }
const URL_7 = 'https://github.com/Acme/Solus/pull/7'
const REPOSITORY = 'github.com/acme/solus'

let dataDir: string
let db: typeof import('@solus/server/db')
let database: typeof import('@solus/server/db/database')
let sessionPrs: typeof import('@solus/server/data/sessions/session-pull-requests')
let taskLinks: typeof import('@solus/server/data/tasks/task-links')
const previousDataDir = process.env.SOLUS_DATA_DIR

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-session-prs-'))
  process.env.SOLUS_DATA_DIR = dataDir
  db = await import('@solus/server/db')
  database = await import('@solus/server/db/database')
  sessionPrs = await import('@solus/server/data/sessions/session-pull-requests')
  taskLinks = await import('@solus/server/data/tasks/task-links')
})

afterEach(async () => {
  await resetTestDatabase()
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dataDir, `solus.db${suffix}`), { force: true })
})

afterAll(() => {
  db.closeDb()
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

async function linksOf(sessionId: string) {
  return (await sessionPrs.readSessionPullRequests('local', [sessionId]))[sessionId] ?? []
}

async function taskPrNumbers(taskId: string) {
  return ((await taskLinks.readTaskPrLinks(database.getDatabase(), 'local', [taskId]))[taskId] ?? [])
    .map((link) => [link.number, link.ownerSessionId ?? null])
}

describe('which source a link keeps', () => {
  test('a branch discovery never writes over a link, and an explicit link claims a discovered one', () => {
    // WHY: PR sync finds the pull request of a session's branch again at every
    // tick. It must not rename who linked it, and it must not bring back a
    // link that a person removed.
    const next = sessionPrs.nextSessionPullRequestSource
    expect(next(null, 'branch')).toBe('branch')
    expect(next('manual', 'branch')).toBeNull()
    expect(next('dismissed', 'branch')).toBeNull()
    expect(next('branch', 'agent')).toBe('agent')
    expect(next('dismissed', 'manual')).toBe('manual')
    expect(next('created', 'manual')).toBeNull()
  })
})

describe('a session and its pull requests', () => {
  test('a link names the repository in lower case and is idempotent', async () => {
    expect(await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'manual', by: PERSON })).toBe(true)
    expect(await sessionPrs.linkSessionPullRequest('session-1', { url: `${URL_7}/`, source: 'manual', by: PERSON })).toBe(false)

    expect(await linksOf('session-1')).toEqual([
      expect.objectContaining({ sessionId: 'session-1', repository: REPOSITORY, number: 7, source: 'manual', createdBy: PERSON }),
    ])
  })

  test('refuses a URL that is not a pull request', async () => {
    await expect(sessionPrs.linkSessionPullRequest('session-1', { url: 'https://github.com/acme/solus/issues/7', source: 'manual', by: PERSON }))
      .rejects.toThrow('full URL of the pull request')
  })

  test('a link a person removed stays removed when PR sync finds the branch again', async () => {
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'branch', by: SYSTEM })
    expect(await sessionPrs.unlinkSessionPullRequest('session-1', REPOSITORY, 7)).toBe(true)
    expect(await linksOf('session-1')).toEqual([])
    expect(await sessionPrs.sessionKnowsPullRequest('session-1', REPOSITORY, 7)).toBe(true)

    expect(await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'branch', by: SYSTEM })).toBe(false)
    expect(await linksOf('session-1')).toEqual([])

    // A person can link it again.
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'manual', by: PERSON })
    expect((await linksOf('session-1')).map((link) => link.source)).toEqual(['manual'])
  })

  test('a branch discovery replaces the branch row of a pull request that ended, and keeps every other row', async () => {
    // WHY: a session holds one branch row that follows its branch, as T3
    // Code's detected pull request does. When the branch's pull request is
    // merged and the agent opens the next one, the session shows the new one,
    // not a growing list of found rows. A row a person made, a tombstone, and
    // a branch row still open are not the branch's history and stay.
    const URL_8 = 'https://github.com/Acme/Solus/pull/8'
    const URL_9 = 'https://github.com/Acme/Solus/pull/9'
    const URL_10 = 'https://github.com/Acme/Solus/pull/10'
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'branch', by: SYSTEM })
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_8, source: 'manual', by: PERSON })
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_9, source: 'branch', by: SYSTEM })
    // SAFETY: the store reads only these fields of a pull request.
    const observed = (state: 'merged' | 'open') => ({ title: 'PR', state, draft: false, updatedAt: '2026-09-30T10:00:00Z' }) as never
    await sessionPrs.recordSessionPullRequestObservation(REPOSITORY, 7, observed('merged'))
    await sessionPrs.recordSessionPullRequestObservation(REPOSITORY, 8, observed('merged'))
    await sessionPrs.recordSessionPullRequestObservation(REPOSITORY, 9, observed('open'))

    expect(await sessionPrs.linkSessionPullRequest('session-1', { url: URL_10, source: 'branch', by: SYSTEM })).toBe(true)
    expect((await linksOf('session-1')).map((link) => [link.number, link.source]).sort()).toEqual([[10, 'branch'], [8, 'manual'], [9, 'branch']])
    expect(await sessionPrs.sessionKnowsPullRequest('session-1', REPOSITORY, 7)).toBe(false)
  })

  test('a branch discovery in one repository keeps the ended branch row of a different repository', async () => {
    // WHY: a session with several repositories has a branch in each of them
    // (docs/plans/codebases.md §8). The merged pull request of one repository
    // is still that repository's result when the agent opens a pull request in
    // a different one: only a new pull request in the same repository replaces it.
    const OTHER_URL = 'https://github.com/Acme/Web/pull/3'
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'branch', by: SYSTEM })
    // SAFETY: the store reads only these fields of a pull request.
    await sessionPrs.recordSessionPullRequestObservation(REPOSITORY, 7, { title: 'PR', state: 'merged', draft: false, updatedAt: '2026-09-30T10:00:00Z' } as never)

    expect(await sessionPrs.linkSessionPullRequest('session-1', { url: OTHER_URL, source: 'branch', by: SYSTEM })).toBe(true)
    expect((await linksOf('session-1')).map((link) => [link.repository, link.number]).sort()).toEqual([['github.com/acme/solus', 7], ['github.com/acme/web', 3]])
  })

  test('one pull request can belong to two sessions, and an observation reaches both', async () => {
    await sessionPrs.linkSessionPullRequest('session-1', { url: URL_7, source: 'branch', by: SYSTEM })
    await sessionPrs.linkSessionPullRequest('session-2', { url: URL_7, source: 'manual', by: PERSON })
    const changed: string[] = []
    const stop = sessionPrs.onSessionPullRequestsChanged((sessionId) => changed.push(sessionId))
    try {
      // SAFETY: the store reads only these fields of a pull request.
      const merged = { title: 'Ship it', state: 'merged', draft: false, updatedAt: '2026-09-30T10:00:00Z' } as never
      expect((await sessionPrs.recordSessionPullRequestObservation(REPOSITORY, 7, merged)).sort())
        .toEqual(['session-1', 'session-2'])
    } finally {
      stop()
    }
    expect(changed.sort()).toEqual(['session-1', 'session-2'])
    expect((await linksOf('session-1'))[0]?.snapshot).toMatchObject({ state: 'merged', title: 'Ship it' })
    expect(await taskLinks.linkedPullRequestIsMerged({ projectScope: REPOSITORY, number: 7 })).toBe(true)
  })
})

describe('a task and the pull requests of its sessions', () => {
  test('a task reads the links of its sessions and has no copy of them', async () => {
    // WHY: a session that joins a task brings its pull requests, and a session
    // that leaves takes them with it. A copy on the task would stay behind.
    const model = await attachedTask()
    const task = model
    await sessionPrs.linkSessionPullRequest('worker', { url: URL_7, source: 'branch', by: SYSTEM })
    expect(await taskPrNumbers(task.id)).toEqual([])

    await model.linkSession('worker', 'working')
    expect(await taskPrNumbers(task.id)).toEqual([[7, 'worker']])
    expect((await model.details()).links).toEqual([
      expect.objectContaining({ kind: 'pr', targetScope: REPOSITORY, targetKey: '7', ownerSessionId: 'worker' }),
    ])

    await model.unlinkSession('worker', PERSON)
    expect(await taskPrNumbers(task.id)).toEqual([])
    expect(await linksOf('worker')).toHaveLength(1)
  })

  test('a referenced session brings no pull request', async () => {
    const task = await attachedTask()
    await sessionPrs.linkSessionPullRequest('mentioned', { url: URL_7, source: 'manual', by: PERSON })
    await task.linkSession('mentioned', 'referenced')
    expect(await taskPrNumbers(task.id)).toEqual([])
  })

  test("a pull request linked on the task and owned by its session is the task's own link", async () => {
    const model = await attachedTask()
    const task = model
    await model.linkSession('worker', 'working')
    await sessionPrs.linkSessionPullRequest('worker', { url: URL_7, source: 'branch', by: SYSTEM })
    await model.linkPullRequest({ number: 7, targetScope: REPOSITORY, url: URL_7.toLowerCase() }, PERSON)
    expect(await taskPrNumbers(task.id)).toEqual([[7, null]])
  })

  test('unlinking from the task removes the link from the session that owns it', async () => {
    // WHY: the task page offers Unlink on every pull request it lists. For a
    // link the task only reads, the session's link is the one to remove, and
    // PR sync must not put it back.
    const model = await attachedTask()
    const task = model
    await model.linkSession('worker', 'working')
    await sessionPrs.linkSessionPullRequest('worker', { url: URL_7, source: 'branch', by: SYSTEM })

    await model.unlink('pr', '7', REPOSITORY, PERSON)

    expect(await taskPrNumbers(task.id)).toEqual([])
    expect(await linksOf('worker')).toEqual([])
    expect(await sessionPrs.sessionKnowsPullRequest('worker', REPOSITORY, 7)).toBe(true)
  })
})

describe("an agent's link from an attached machine", () => {
  test('through a task, reaches the session that works on it', async () => {
    // WHY: the organization's Solus API holds the session a person opens. A
    // link that landed on the task would show no pull request on that session.
    const { ShareManager } = await import('@solus/server/sharing/share-manager')
    const operations = (await import('@solus/server/data/workspace/service')).createWorkspaceOperations(new ShareManager({ db: database.getDatabase() }))
    const context = { principal: SYSTEM, home: { kind: 'local' as const, hostId: 'host-1' }, scopes: ['issues:write' as const], actingAgent: { organizationId: 'local' } }

    const task = await attachedTask()
    await task.linkSession('worker', 'working', {})
    await operations.putLink(context, { from: { kind: 'issue', id: task.id }, to: { kind: 'pr', url: URL_7 }, originSessionId: 'worker' })
    expect(await taskPrNumbers(task.id)).toEqual([[7, 'worker']])

    // A session that does not work on the task links the task itself.
    await operations.putLink(context, { from: { kind: 'issue', id: task.id }, to: { kind: 'pr', url: 'https://github.com/acme/solus/pull/8' }, originSessionId: 'visitor' })
    expect((await taskPrNumbers(task.id)).sort()).toEqual([[7, 'worker'], [8, null]])
  })
})

test('related issue and PR rows follow the caller, organization and local runner', async () => {
  const { upsertSessionRecord } = await import('@solus/server/data/sessions/session-records')
  const { writeSessionLink } = await import('@solus/server/data/tasks/task-sessions')
  const { readLinkedSessions } = await import('@solus/server/data/sessions/linked-sessions')
  const member = (userId: string, organizationId = 'related-org'): Principal => ({
    kind: 'org-member', userId, organizationId, organizationRole: 'member', teamIds: [],
    hostKind: 'personal', displayName: userId, deviceId: userId, expiresAt: Date.now() + 60_000, deviceLabel: 'Phone',
  })
  const alice = member('alice')
  const bob = member('bob')
  const otherOrg = member('alice', 'other-org')
  const taskId = 'github:github.com/acme/solus#7'
  for (const [id, owner, runnerHostId] of [
    ['mine', alice, null], ['private', bob, null], ['other-host', alice, 'remote'], ['other-org', otherOrg, null],
  ] as const) {
    if (owner.kind !== 'org-member') throw new Error('Expected an organization member')
    const personKey = ownerKeyOf(actorFor(owner))!
    await upsertSessionRecord(owner.organizationId, {
      sessionId: id, provider: 'codex', projectPath: '/app', lastActivityAt: Date.now(),
      customTitle: id, runnerHostId, startedBy: { kind: 'person', personKey },
    }, { organizationId: owner.organizationId, ownerKey: personKey })
    await writeSessionLink(database.getDatabase(), owner.organizationId, taskId, id, 'working', {}, 1)
    await sessionPrs.linkSessionPullRequest(id, { url: URL_7, source: 'manual', by: PERSON })
  }
  const shares = new ShareManager({ db: database.getDatabase() })
  for (const target of [{ kind: 'issue', taskId }, { kind: 'pull-request', url: URL_7 }] as const) {
    expect((await readLinkedSessions(actorFor(alice), target)).map(row => row.sessionId)).toEqual(['mine'])
    expect((await readLinkedSessions(actorFor(bob), target)).map(row => row.sessionId)).toEqual(['private'])
    expect((await readLinkedSessions(actorFor(otherOrg), target)).map(row => row.sessionId)).toEqual(['other-org'])
    await shares.setEntries({ resource: { kind: 'session', id: 'private' }, entries: [{ subject: { kind: 'user', id: 'alice' }, role: 'viewer' }] }, bob)
    expect((await readLinkedSessions(actorFor(alice), target)).map(row => row.sessionId).sort()).toEqual(['mine', 'private'])
    await shares.setEntries({ resource: { kind: 'session', id: 'private' }, entries: [] }, bob)
    expect((await readLinkedSessions(actorFor(alice), target)).map(row => row.sessionId)).toEqual(['mine'])
  }
})
