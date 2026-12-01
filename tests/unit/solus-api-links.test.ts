import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { resetTestDatabase } from './helpers/test-db'
import { installTestIdentities } from './helpers/acting-identities'
import type { WorkspaceRequestContext } from '@solus/server/admission/workspace-credentials'
import type { WorkspaceOperations } from '@solus/server/data/workspace/operations'
import type { WorkspaceLink } from '@solus/contracts/solus-api'
mock.module('node:sqlite', () => ({ DatabaseSync }))

// One link route carries an agent's remaining organization writes to the Solus
// API (docs/plans/simplify-auth-and-sync.md §4.5). A link from a session needs
// editor on the session. A link from a task needs only the scope to write tasks:
// GitHub or Jira owns the task, and the API holds no copy of it
// (docs/plans/provider-owned-tasks.md). The link is made in the caller's
// organization, its target is in that organization, and each (from, to) pair
// writes the table it has always used.

const previous = process.env.SOLUS_DATA_DIR
let dataDir: string
let operations: WorkspaceOperations
let database: typeof import('@solus/server/db/database')
let app: { request(path: string, init?: RequestInit): Promise<Response> }

const member = (userId: string, organizationId: string): WorkspaceRequestContext => ({
  principal: { kind: 'org-member', userId, organizationId, organizationRole: 'member', teamIds: [], hostKind: 'personal', displayName: userId, deviceId: `${userId}-device`, deviceLabel: 'Browser', expiresAt: Date.now() + 300_000 },
  home: { kind: 'organization', organizationId, serviceId: 'api' },
  scopes: ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write'],
})
const alice = member('alice', 'A')
const bob = member('bob', 'A')
const carol = member('carol', 'B')
/** A host's agent acting for Alice: its credential names no session. */
const alicesAgent: WorkspaceRequestContext = { ...alice, actingAgent: { organizationId: 'A' } }

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-api-links-')); process.env.SOLUS_DATA_DIR = dataDir
  database = await import('@solus/server/db/database')
  const { ShareManager } = await import('@solus/server/sharing/share-manager')
  operations = (await import('@solus/server/data/workspace/service')).createWorkspaceOperations(new ShareManager({ db: database.getDatabase() }))
  const { Hono } = await import('hono')
  const { createSolusApiRouter } = await import('@solus/server/transport/solus-api/router')
  const admission = { socket: async () => null, bearer: async (bearer: string) => bearer === 'alice' ? alice : null }
  const router = createSolusApiRouter({ admission, operations, capabilities: { serviceId: 'api', mode: 'solus-api', apiVersion: '1', capabilities: [], events: { transport: 'websocket', relativePath: '/ws', protocolVersion: 1 } }, openApi: () => '{}' })
  app = new Hono().route('/v1', router)
  const { upsertSessionRecord } = await import('@solus/server/data/sessions/session-records')
  await upsertSessionRecord('A', { sessionId: 's1', provider: 'codex', projectPath: '-repo', runnerHostId: 'runner-A', lastActivityAt: Date.now() }, { organizationId: 'A', published: true, ownerKey: 'alice' })
})
afterAll(async () => { await resetTestDatabase(); rmSync(dataDir, { recursive: true, force: true }); if (previous === undefined) delete process.env.SOLUS_DATA_DIR; else process.env.SOLUS_DATA_DIR = previous })

installTestIdentities()

let keys = 0
const key = () => `solus-api-links-${String(++keys).padStart(4, '0')}`
const count = async (query: ReturnType<typeof sql>) => z.object({ n: z.number() }).parse(await database.getDatabase().get(query)).n
const call = (method: string, path: string, body: object, headers: Record<string, string> = {}) => app.request('/v1' + path, {
  method, headers: { Authorization: 'Bearer alice', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
})

test('a link put twice is one row, and the route answers 204', async () => {
  const task = { id: 'github:I_twice' }
  const work = await operations.createWork(alice, { title: 'Spec', type: 'doc', content: '# Spec' }, key())
  const link = { from: { kind: 'issue', id: task.id }, to: { kind: 'work', id: work.id } }
  expect((await call('PUT', '/links', link)).status).toBe(204)
  expect((await call('PUT', '/links', link)).status).toBe(204)
  expect(await count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'issue' AND source_id = ${task.id}`)).toBe(1)
  expect((await call('DELETE', '/links', link)).status).toBe(204)
  expect(await count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'issue' AND source_id = ${task.id}`)).toBe(0)
})

test('a link from a session needs an editor of the session; a link from a task needs the scope and a target the caller reads', async () => {
  const task = { id: 'github:I_refusals' }
  const taskRows = () => count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'issue' AND source_id = ${task.id}`)
  const alicesWork = await operations.createWork(alice, { title: "Alice's doc", type: 'doc', content: '# Doc' }, key())
  await expect(operations.putLink(bob, { from: { kind: 'session', id: 's1' }, to: { kind: 'pr', url: 'https://github.com/acme/app/pull/1' } })).rejects.toMatchObject({ status: 404 })
  // The task has no owner in Solus, but the link must not show Bob a work that he cannot open.
  await expect(operations.putLink(bob, { from: { kind: 'issue', id: task.id }, to: { kind: 'work', id: alicesWork.id } })).rejects.toMatchObject({ status: 404 })
  // A credential that may not write tasks makes no link.
  const readOnly: WorkspaceRequestContext = { ...alice, scopes: ['issues:read', 'works:read', 'works:write'] }
  await expect(operations.putLink(readOnly, { from: { kind: 'issue', id: task.id }, to: { kind: 'work', id: alicesWork.id } })).rejects.toMatchObject({ status: 403 })
  // An id from before tasks were provider-owned names no task.
  await expect(operations.putLink(alice, { from: { kind: 'issue', id: '01HZX3K5V0ULIDOFANOLDTASK00' }, to: { kind: 'work', id: alicesWork.id } })).rejects.toMatchObject({ status: 404 })
  expect(await taskRows()).toBe(0)
  // A pair that is not a link is refused before anything is read.
  await expect(operations.putLink(alice, { from: { kind: 'issue', id: task.id }, to: { kind: 'file', path: '/plan.md', hostId: 'runner-A' } })).rejects.toThrow('cannot link a file')
})

test('a link from a task key needs no copy of the task, and is the organization\'s of who made it', async () => {
  // WHY: a task key is the provider's, so two organizations can name one public
  // issue. Each reads its own links only, and neither removes the other's.
  const { taskAttachments } = await import('@solus/server/data/tasks/task-attachments')
  const { loadTask } = await import('@solus/server/data/tasks/task-store')
  const task = { kind: 'issue' as const, id: 'github:I_public' }
  const pr = { kind: 'pr' as const, url: 'https://github.com/acme/app/pull/21' }
  await operations.putLink(alice, { from: task, to: pr, title: 'From A' })
  expect(await loadTask(task.id)).toBeNull()
  expect((await taskAttachments('A', task.id)).links).toMatchObject([{ kind: 'pr', targetKey: '21', title: 'From A' }])
  expect(await taskAttachments('B', task.id)).toEqual({ links: [], activity: [] })
  await operations.putLink(carol, { from: task, to: pr, title: 'From B' })
  await operations.deleteLink(carol, { from: task, to: pr })
  expect((await taskAttachments('A', task.id)).links.map((link) => link.title)).toEqual(['From A'])
  // Bob, a member of the same organization, did not make the link and can remove it: the task has no owner.
  await operations.deleteLink(bob, { from: task, to: pr })
  expect((await taskAttachments('A', task.id)).links).toEqual([])
})

test('a link that crosses organizations is refused', async () => {
  const task = { id: 'github:I_crossing' }
  const elsewhere = await operations.createWork(carol, { title: 'In B', type: 'doc', content: '# B' }, key())
  const link: WorkspaceLink = { from: { kind: 'issue', id: task.id }, to: { kind: 'work', id: elsewhere.id } }
  // Alice cannot read B's work at all.
  await expect(operations.putLink(alice, link)).rejects.toMatchObject({ status: 404 })
  // Even a caller that may read both ends cannot join two organizations: the link is made in A, and the work is in B.
  const system: WorkspaceRequestContext = { ...alice, principal: { kind: 'system' } }
  await expect(operations.putLink(system, link)).rejects.toThrow('one organization')
  expect(await count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'issue' AND source_id = ${task.id}`)).toBe(0)
})

test('each (from, to) pair writes its own edge, and a delete by the same key removes it', async () => {
  const task = { id: 'github:I_every_pair' }
  const work = await operations.createWork(alice, { title: 'Doc', type: 'doc', content: '# Doc' }, key())
  const fromTask = { kind: 'issue' as const, id: task.id }
  const fromSession = { kind: 'session' as const, id: 's1' }
  const taskLinks = (kind: string) => count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'issue' AND source_id = ${task.id} AND target_kind = ${kind}`)
  const sessionLinks = (kind: string) => count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'session' AND source_id = 's1' AND target_kind = ${kind}`)
  const workSessions = async () => z.object({ source_id: z.string() }).array().parse(await database.getDatabase().all(sql`
    SELECT source_id FROM resource_links WHERE source_kind = 'session' AND target_kind = 'work' AND target_key = ${work.id} AND relation = 'member'`)).map((row) => row.source_id)
  const sessionPrs = () => count(sql`SELECT COUNT(*) AS n FROM resource_links WHERE source_kind = 'session' AND source_id = 's1' AND target_kind = 'pr' AND status <> 'dismissed'`)
  const pairs: Array<[WorkspaceLink, () => Promise<unknown>]> = [
    [{ from: fromTask, to: { kind: 'work', id: work.id } }, () => taskLinks('work')],
    [{ from: fromTask, to: { kind: 'plan', sessionId: 's1', planId: 'toolu_plan' } }, () => taskLinks('plan')],
    [{ from: fromTask, to: { kind: 'pr', url: 'https://github.com/acme/app/pull/3' } }, () => taskLinks('pr')],
    [{ from: fromTask, to: { kind: 'automation', id: 'auto-1', hostId: 'runner-A' } }, () => taskLinks('automation')],
    [{ from: fromTask, to: { kind: 'session', id: 's1' }, role: 'referenced' }, () => taskLinks('session')],
    [{ from: fromSession, to: { kind: 'file', path: '/repo/plan.md', hostId: 'runner-A' } }, () => sessionLinks('file')],
    [{ from: fromSession, to: { kind: 'automation', id: 'auto-1', hostId: 'runner-A' } }, () => sessionLinks('automation')],
    [{ from: fromSession, to: { kind: 'pr', url: 'https://github.com/acme/app/pull/4' } }, sessionPrs],
  ]
  for (const [link, rows] of pairs) {
    await operations.putLink(alice, link)
    expect([link.to.kind, await rows()]).toEqual([link.to.kind, 1])
    await operations.deleteLink(alice, { from: link.from, to: link.to })
    expect([link.to.kind, await rows()]).toEqual([link.to.kind, 0])
  }
  // A session's work is the session's membership of the work.
  await operations.putLink(alice, { from: fromSession, to: { kind: 'work', id: work.id } })
  expect(await workSessions()).toEqual(['s1'])
  await operations.deleteLink(alice, { from: fromSession, to: { kind: 'work', id: work.id } })
  expect(await workSessions()).toEqual([])
  // A session's file is its execution host's.
  await expect(operations.putLink(alice, { from: fromSession, to: { kind: 'file', path: '/repo/plan.md', hostId: 'runner-B' } })).rejects.toThrow('execution host')
})

test("a session's pull request link keeps its title, its source, and the agent that made it; a removed one stays removed", async () => {
  const url = 'https://github.com/acme/app/pull/9'
  await operations.putLink(alicesAgent, { from: { kind: 'session', id: 's1' }, to: { kind: 'pr', url }, title: 'Fix the login' })
  const { readSessionPullRequests, linkSessionPullRequest } = await import('@solus/server/data/sessions/session-pull-requests')
  const [link] = ((await readSessionPullRequests('A', ['s1']))['s1'] ?? []).filter((candidate) => candidate.number === 9)
  expect(link).toMatchObject({ title: 'Fix the login', source: 'agent', createdBy: { kind: 'agent', sessionId: 's1', for: { id: { kind: 'account', accountId: 'alice' } } } })
  await operations.deleteLink(alice, { from: { kind: 'session', id: 's1' }, to: { kind: 'pr', url } })
  // PR sync finding it on the branch again does not bring it back.
  await linkSessionPullRequest('s1', { url, source: 'branch', by: { kind: 'system' } })
  expect(((await readSessionPullRequests('A', ['s1']))['s1'] ?? []).some((candidate) => candidate.number === 9)).toBe(false)
})

test('the session links route lists all kinds from the remote home and checks read access', async () => {
  const { workspaceSessionLinkListSchema } = await import('@solus/contracts/solus-api')
  const work = await operations.createWork(alice, { title: 'Remote document', type: 'doc', content: 'Remote content' }, key())
  const targets = [
    { kind: 'work' as const, id: work.id },
    { kind: 'pr' as const, url: 'https://github.com/acme/app/pull/75' },
    { kind: 'file' as const, path: '/runner/remote-plan.md', hostId: 'runner-A' },
    { kind: 'automation' as const, id: 'remote-automation', hostId: 'runner-A' },
  ]
  for (const to of targets) await operations.putLink(alice, { from: { kind: 'session', id: 's1' }, to })
  const taskLinks: WorkspaceLink[] = [
    { from: { kind: 'issue', id: 'github:I_working' }, to: { kind: 'session', id: 's1' } },
    { from: { kind: 'issue', id: 'linear:workspace:issue' }, to: { kind: 'session', id: 's1' }, role: 'referenced' },
  ]
  for (const link of taskLinks) await operations.putLink(alice, link)
  const response = await app.request('/v1/sessions/s1/links', { headers: { Authorization: 'Bearer alice' } })
  expect(response.status).toBe(200)
  const listed = workspaceSessionLinkListSchema.parse(await response.json())
  const { SolusApiClient, SolusApiHttp } = await import('@solus/contracts/solus-api/client')
  const { remoteWorkspaceOperations } = await import('@solus/server/sync/remote-operations')
  const remote = remoteWorkspaceOperations(new SolusApiClient(new SolusApiHttp({
    baseUrl: () => 'https://api.example/v1', contextKey: () => 'A', acquireSource: async () => 'alice',
    fetchImpl: (url, init) => app.request(new URL(url).pathname, init),
  })))
  expect(await remote.listSessionLinks(alice, 's1')).toEqual(listed)
  for (const target of targets) expect(listed.items).toContainEqual(expect.objectContaining({ target }))
  for (const { from: target } of taskLinks) expect(listed.items).toContainEqual(expect.objectContaining({ target }))
  expect(listed.items.find(item => item.target.kind === 'pr' && item.target.url.endsWith('/75'))?.state).toBe('not yet synced')
  await expect(operations.listSessionLinks(bob, 's1')).rejects.toMatchObject({ status: 404 })
  await expect(operations.listSessionLinks(carol, 's1')).rejects.toMatchObject({ status: 404 })
  for (const to of targets) await operations.deleteLink(alice, { from: { kind: 'session', id: 's1' }, to })
  for (const link of taskLinks) await operations.deleteLink(alice, { from: link.from, to: link.to })
  const after = await operations.listSessionLinks(alice, 's1')
  for (const target of targets) expect(after.items).not.toContainEqual(expect.objectContaining({ target }))
  for (const { from: target } of taskLinks) expect(after.items).not.toContainEqual(expect.objectContaining({ target }))
})

test('a checkout-only pull request stays dismissed for one session until explicit relink', async () => {
  const url = 'https://github.com/Acme/app/pull/96'
  const from = { kind: 'session' as const, id: 's1' }
  const to = { kind: 'pr' as const, url }
  const identity = { repository: 'github.com/acme/app', number: 96 }
  const { linkSessionPullRequest } = await import('@solus/server/data/sessions/session-pull-requests')
  const { upsertSessionRecord } = await import('@solus/server/data/sessions/session-records')
  await upsertSessionRecord('A', { sessionId: 'same-checkout', provider: 'codex', projectPath: '-repo', runnerHostId: 'runner-A', lastActivityAt: Date.now() }, { organizationId: 'A', published: true, ownerKey: 'alice' })

  await expect(operations.deleteLink(bob, { from, to })).rejects.toMatchObject({ status: 404 })
  expect((await operations.listSessionPullRequests(alice, 's1', true)).dismissed ?? []).not.toContainEqual(identity)
  await operations.deleteLink(alice, { from, to })
  await operations.deleteLink(alice, { from, to })
  expect(await operations.listSessionPullRequests(alice, 's1', true)).toMatchObject({ dismissed: expect.arrayContaining([identity]) })
  expect((await operations.getSession(alice, 's1', false, true)).dismissedPullRequests).toContainEqual(identity)
  const read = (path: string) => app.request('/v1' + path, { headers: { Authorization: 'Bearer alice' } }).then(response => response.json())
  expect(await read('/sessions/s1')).not.toHaveProperty('dismissedPullRequests')
  expect(await read('/sessions/s1?includePullRequestDismissals=true')).toMatchObject({ dismissedPullRequests: expect.arrayContaining([identity]) })
  expect(await read('/sessions/s1/pull-requests')).not.toHaveProperty('dismissed')
  expect(await read('/sessions/s1/pull-requests?includePullRequestDismissals=true')).toMatchObject({ dismissed: expect.arrayContaining([identity]) })
  expect(await linkSessionPullRequest('s1', { url, source: 'branch', by: { kind: 'system' } })).toBe(false)
  expect(await linkSessionPullRequest('s1', { url, source: 'manual', preserveDismissal: true, by: { kind: 'system' } })).toBe(false)
  expect(await linkSessionPullRequest('same-checkout', { url, source: 'branch', by: { kind: 'system' } })).toBe(true)
  expect(await operations.listSessionPullRequests(alice, 'same-checkout', true)).not.toHaveProperty('dismissed')

  await operations.putLink(alice, { from, to })
  const restored = await operations.listSessionPullRequests(alice, 's1', true)
  expect(restored.dismissed ?? []).not.toContainEqual(identity)
  expect(restored.items).toContainEqual(expect.objectContaining({ ...identity, source: 'manual' }))
})
