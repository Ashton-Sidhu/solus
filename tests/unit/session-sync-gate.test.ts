import { afterAll, expect, mock, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import type { SessionRuntime } from '@solus/server/execution/session-runtime'
import type { SessionManifest } from '@solus/server/sync/sessions/session-manifest'
import type { SessionSyncDeps, SessionSyncRequest, SyncProgress } from '@solus/server/execution/sessions/session-sync'
import { z } from 'zod'
import { DatabaseSync } from './helpers/bun-sqlite'

const root = mkdtempSync(join(tmpdir(), 'solus-session-sync-gate-'))
const previousDataDir = process.env.SOLUS_DATA_DIR
const previousProjectsRoot = process.env.SOLUS_PROJECTS_ROOT
process.env.SOLUS_DATA_DIR = root
process.env.SOLUS_PROJECTS_ROOT = join(root, 'projects')
afterAll(() => {
  closeDb()
  rmSync(root, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
  if (previousProjectsRoot === undefined) delete process.env.SOLUS_PROJECTS_ROOT
  else process.env.SOLUS_PROJECTS_ROOT = previousProjectsRoot
})

mock.module('node:sqlite', () => ({ DatabaseSync }))
const { SessionSync, SessionSyncError } = await import('@solus/server/execution/sessions/session-sync')
const { HOST_ACTOR } = await import('@solus/server/admission/actor')
const { getDb, closeDb } = await import('@solus/server/db')
const { SessionRepositories, sessionRepositoryName } = await import('@solus/server/sync/sessions/session-repository')
const { SessionArchiveWriter } = await import('@solus/server/sync/sessions/session-archive-writer')
const { emptySessionManifest } = await import('@solus/server/sync/sessions/session-manifest')
const { getSessionRecord } = await import('@solus/server/data/sessions/session-records')
const { beginTurnCheckpoint, endTurnCheckpoint } = await import('@solus/server/git/turn-checkpoints')
const { snapshotLiveTree } = await import('@solus/server/git/session-snapshots')
const { actAsHostForTests } = await import('@solus/server/execution/seats/acting-identity')
actAsHostForTests()
getDb().prepare('INSERT INTO session_storage (session_id, repository, head) VALUES (?, ?, ?)').run('one', 'session-test', 'a'.repeat(40))

const quiet: SyncProgress = () => {}

/** Run one sync to its end, as a turn's setup step does. */
function syncOnce(sync: InstanceType<typeof SessionSync>, request: SessionSyncRequest, progress: SyncProgress = quiet, signal = new AbortController().signal) {
  return sync.sync(request, HOST_ACTOR, undefined, signal, progress)
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')} failed`)
  return result.stdout.trim()
}

/** A repository with one commit, as a person's clone or a member with no remote. */
function repositoryAt(path: string, origin?: string): string {
  mkdirSync(path, { recursive: true })
  if (origin) git(path, ['clone', origin, '.'])
  else git(path, ['init', '--initial-branch=main'])
  git(path, ['config', 'user.name', 'Test'])
  git(path, ['config', 'user.email', 'test@example.com'])
  writeFileSync(join(path, 'base.txt'), 'base\n')
  git(path, ['add', '.'])
  git(path, ['commit', '-m', 'base'])
  if (origin) git(path, ['push', 'origin', 'HEAD:main'])
  return path
}

function bareAt(path: string): string {
  mkdirSync(path, { recursive: true })
  git(path, ['init', '--bare', '--initial-branch=main'])
  return path
}

/** A projectless session repository with one turn of one thread. */
async function chatRepository(sessionId: string, threadId: string, provider = 'claude-code') {
  const repository = sessionRepositoryName('local', sessionId)
  const source = new SessionRepositories(join(root, `source-${sessionId}`))
  const manifest: SessionManifest = emptySessionManifest(sessionId, 'local')
  manifest.session.title = 'Portable chat'
  manifest.session.model = 'test-model'
  manifest.session.reasoningEffort = 'low'
  manifest.lineage = [{ threadId, provider, startedAs: 'start' }]
  manifest.threads = [{ threadId, provider, startedAs: 'start', files: [{ key: 'main', relativePath: 'thread.jsonl', length: 6, parts: ['0.0'] }] }]
  manifest.turns = [{ operationId: 'turn-one', endedAt: Date.now(), provider, threadId, partial: false, code: [] }]
  const head = await source.named(repository).commit({ expectedHead: null, message: 'turn', entries: [
    { path: `threads/${threadId}/main/0.0`, content: 'hello\n' },
    { path: 'manifest.json', content: JSON.stringify(manifest) },
  ] })
  const fetchBundle: SessionSyncDeps['fetchBundle'] = async ({ outFile }) => {
    // WHY: the transfer writes only into the sync's disposable directory, never the process directory.
    expect(isAbsolute(outFile)).toBe(true)
    await source.named(repository).bundleSince(null, outFile)
    return { state: 'ready', repositoryPath: outFile, head, source: 'host' }
  }
  return { repository, source, manifest, head, fetchBundle }
}

/** A runtime with the methods a sync calls; `imported` gets each imported file's text. */
function syncRuntime(imported: string[] = [], importStatus: 'written' | 'conflict' = 'written', publish: SessionRuntime['publish'] = () => {}): SessionRuntime {
  // SAFETY: these are the runtime methods that a sync calls.
  return {
    publish, getMetadataFor: () => ({ available: true }), seatForTurn: async () => null,
    sessionPermissionModes: { set: () => {} },
    backendFor: () => ({ importThread: async (request: { files: Array<{ path: string; relativePath: string }> }) => {
      for (const file of request.files) imported.push(readFileSync(file.path, 'utf8'))
      return { files: request.files.map((file) => ({ relativePath: file.relativePath, status: importStatus, bytes: 0 })), bytesWritten: 0 }
    } }),
    sessionCheckouts: { getGitContext: () => undefined, setSessionGitEnvironment: () => {} },
  } as unknown as SessionRuntime
}

const noCheckout = async (): Promise<string> => { throw new Error('No checkout expected') }

// WHY: a current host starts a turn from one storage row. It must not dial
// another host or start Git work when the client names the same head.
test('equal or absent heads do not fetch', () => {
  let fetches = 0
  const sync = new SessionSync({} as SessionRuntime, {
    repositories: new SessionRepositories(root),
    providerInstalled: async () => true,
    fetchBundle: async () => { fetches++; return { state: 'no-repository' } },
    prepareCheckout: noCheckout,
  })
  expect(sync.isBehind('one', { knownHead: 'a'.repeat(40) })).toBe(false)
  expect(sync.isBehind('one', { knownHead: null })).toBe(false)
  expect(sync.prepare({ sessionId: 'one', knownHead: 'a'.repeat(40) }, HOST_ACTOR)).toEqual({ state: 'current', head: 'a'.repeat(40) })
  expect(fetches).toBe(0)
})

// WHY: a stale client head must not block a turn when the source confirms that
// this host already has the newest commit.
test('a stale client head can find this host current', async () => {
  const sync = new SessionSync(syncRuntime(), {
    repositories: new SessionRepositories(root), providerInstalled: async () => true,
    fetchBundle: async () => ({ state: 'current' }),
    prepareCheckout: noCheckout,
  })
  expect(sync.isBehind('one', { knownHead: 'b'.repeat(40) })).toBe(true)
  expect(await syncOnce(sync, { sessionId: 'one', knownHead: 'b'.repeat(40), sourceHostId: 'source' })).toEqual({ state: 'current', head: 'a'.repeat(40) })
})

// WHY: `sessionPrepare` only warms a host. A second call joins it, and Stop reaches
// the fetch before any local repository or checkout can change.
test('a warm-up sync is shared by a second prepare and Stop ends it', async () => {
  getDb().prepare('INSERT INTO session_storage (session_id, repository, head) VALUES (?, ?, ?)').run('two', 'session-test', 'a'.repeat(40))
  let fetches = 0
  let entered!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  let ended!: (reason: string) => void
  const failure = new Promise<string>((resolve) => { ended = resolve })
  const runtime = syncRuntime([], 'written', (_sessionId, event) => {
    if (event.type === 'status_card' && event.card.syncFailureReason) ended(event.card.syncFailureReason)
  })
  const sync = new SessionSync(runtime, {
    repositories: new SessionRepositories(root), providerInstalled: async () => true,
    fetchBundle: async ({ signal }) => {
      fetches++
      entered()
      await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      return { state: 'no-repository' }
    },
    prepareCheckout: noCheckout,
  })
  const request = { sessionId: 'two', knownHead: 'b'.repeat(40), sourceHostId: 'source' }
  expect(sync.prepare(request, HOST_ACTOR)).toEqual({ state: 'started' })
  const stopTarget = sync.stopTarget('two')
  expect(stopTarget).toBeString()
  expect(sync.prepare(request, HOST_ACTOR)).toEqual({ state: 'started' })
  expect(sync.stopTarget('two')).toBe(stopTarget)
  await started
  expect(fetches).toBe(1)
  expect(sync.stopWarmup('two')).toBe(true)
  expect(await failure).toBe('interrupted')
  expect(sync.localHead('two')).toBe('a'.repeat(40))
})

// WHY: a second host adopts the same session id and native provider bytes, for
// every provider that can import its thread (Antigravity included, decision 12).
// The repository head becomes current only after the import and record write.
for (const provider of ['claude-code', 'antigravity']) test(`a projectless ${provider} session sync imports its thread and record at the same id`, async () => {
  const sessionId = `portable-chat-${provider}`
  const { head, fetchBundle } = await chatRepository(sessionId, `thread-${sessionId}`, provider)
  const imported: string[] = []
  const events: string[] = []
  const sync = new SessionSync(syncRuntime(imported), {
    repositories: new SessionRepositories(join(root, `destination-${sessionId}`)), providerInstalled: async () => true,
    fetchBundle, prepareCheckout: noCheckout,
  })
  const result = await syncOnce(sync, { sessionId, knownHead: head, sourceHostId: 'source' }, (substeps) => events.push(substeps.map((step) => `${step.id}:${step.status}`).join(',')))
  expect(result).toMatchObject({ state: 'current', head, synced: { provider, threadId: `thread-${sessionId}`, projectRoot: null } })
  expect(imported).toEqual(['hello\n'])
  expect(getDb().prepare('SELECT head, turn_count FROM session_storage WHERE session_id = ?').get(sessionId)).toEqual({ head, turn_count: 1 })
  expect((await getSessionRecord('local', sessionId))?.sessionId).toBe(sessionId)
  expect(events.at(-1)).toBe('fetch:done,preflight:done,checkout:done,thread:done,records:done')
})

// WHY: a host that served or pushed the session holds a note (decision 14). A prompt
// with no `knownHead` must still pull from that host first, and the note must go once
// this host is current. The source hears that this host has the newer copy now.
test('the newer copy note makes a prompt with no known head pull from its host, and clears', async () => {
  const sessionId = 'portable-note'
  const { head, fetchBundle } = await chatRepository(sessionId, 'thread-portable-note')
  // This host served the session before: it has a copy, with no head yet.
  getDb().prepare('INSERT INTO session_storage (session_id, repository) VALUES (?, ?)').run(sessionId, sessionRepositoryName('local', sessionId))
  const asked: Array<string | undefined> = []
  const told: string[] = []
  const sync = new SessionSync(syncRuntime(), {
    repositories: new SessionRepositories(join(root, 'destination-note')), providerInstalled: async () => true,
    fetchBundle: async (request) => { asked.push(request.sourceHostId); return fetchBundle(request) },
    sessionNewerCopy: async (sourceHostId, id) => { told.push(`${sourceHostId}:${id}`) },
    prepareCheckout: noCheckout,
  })
  expect(sync.isBehind(sessionId, {})).toBe(false)
  sync.markNewerCopy(sessionId, 'host-with-newer-copy')
  expect(sync.newerCopyOf(sessionId)).toBe('host-with-newer-copy')
  expect(sync.isBehind(sessionId, {})).toBe(true)
  expect(await syncOnce(sync, { sessionId, knownHead: null })).toMatchObject({ state: 'current', head })
  expect(asked).toEqual(['host-with-newer-copy'])
  expect(sync.newerCopyOf(sessionId)).toBeNull()
  expect(sync.isBehind(sessionId, {})).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(told).toEqual([`host-with-newer-copy:${sessionId}`])
})

// WHY: a source host that pushed the session (decision 5) needs no connection back.
// The sync reads the pushed file and dials no host.
test('a pushed file is the source of a sync, with no host dialed', async () => {
  const sessionId = 'portable-pushed'
  const { head, fetchBundle } = await chatRepository(sessionId, 'thread-portable-pushed')
  const pushed = join(root, 'pushed.bundle')
  await fetchBundle({ sessionId, have: null, wantedHead: null, sourceHostId: undefined, outFile: pushed, signal: new AbortController().signal, actor: HOST_ACTOR })
  const told: string[] = []
  const sync = new SessionSync(syncRuntime(), {
    repositories: new SessionRepositories(join(root, 'destination-pushed')), providerInstalled: async () => true,
    fetchBundle: async () => { throw new Error('A pushed sync dials no host') },
    receivedBundle: (transferId, id) => transferId === 'transfer-1' && id === sessionId ? pushed : null,
    sessionNewerCopy: async (sourceHostId) => { told.push(sourceHostId) },
    prepareCheckout: noCheckout,
  })
  expect(sync.isBehind(sessionId, { receivedTransferId: 'transfer-1' })).toBe(true)
  expect(await syncOnce(sync, { sessionId, knownHead: null, receivedTransferId: 'transfer-2' })).toMatchObject({ state: 'failed', reason: 'no-repository' })
  expect(await syncOnce(sync, { sessionId, knownHead: null, receivedTransferId: 'transfer-1' })).toMatchObject({ state: 'current', head })
  expect(told).toEqual([])
  // The host log names the source, so a reader on another surface can tell a push from a dial.
  const fetchedEntries = () => readFileSync(process.env.SOLUS_DEV_LOG!, 'utf8').split('\n').filter(Boolean)
    .map((line) => z.object({ msg: z.string().optional(), sessionId: z.string().nullable().optional(), source: z.string().optional(), sourceHostId: z.string().nullable().optional() }).parse(JSON.parse(line)))
    .filter((entry) => entry.msg === 'session_sync_fetched' && entry.sessionId === sessionId)
  ;(await import('@solus/server/logger')).flushLogs()
  // An append handed to the filesystem before the flush lands a moment later.
  for (let tries = 0; tries < 40 && fetchedEntries().length === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 50))
  const fetched = fetchedEntries()
  expect(fetched).toEqual([{ msg: 'session_sync_fetched', sessionId, source: 'push', sourceHostId: null }])
})

// WHY: a codebase session works in several repositories (decision 11), and the work
// after its last turn travels too (decision 10). The second host must get each
// repository: the working one from its clone, a member with a remote cloned from
// it, and a member with no remote from its bundles alone, each with the tree the
// session left, and the working one with the checkpoint tree.
test('a codebase session restores each repository, a member with no remote, and the checkpoint tree', async () => {
  const sessionId = 'portable-codebase'
  const threadId = 'thread-portable-codebase'
  const base = join(root, 'codebase')
  const appOrigin = bareAt(join(base, 'app.git'))
  const libOrigin = bareAt(join(base, 'lib.git'))
  const app = repositoryAt(join(base, 'host-a', 'app'), appOrigin)
  const lib = repositoryAt(join(base, 'host-a', 'lib'), libOrigin)
  const notes = repositoryAt(join(base, 'host-a', 'notes'))
  const workA = join(base, 'host-a', 'app-work')
  git(app, ['worktree', 'add', '-b', 'session-branch', workA, 'HEAD'])
  const folders = [{ path: lib, repositoryPath: lib, name: 'lib' }, { path: notes, repositoryPath: notes, name: 'notes' }]
  const transcript = join(base, 'thread.jsonl')
  const hostA = new SessionRepositories(join(base, 'host-a-repositories'))
  const writer = new SessionArchiveWriter({
    repositories: hostA,
    threadFiles: async () => [{ key: 'main', relativePath: 'thread.jsonl', path: transcript }],
    sessionPlace: async () => ({ organizationId: 'local', workTree: workA, folders }),
  })
  const target = { sessionId, workTree: workA, folders: () => folders }
  await beginTurnCheckpoint(target)
  writeFileSync(join(workA, 'turn.txt'), 'written in the turn\n')
  writeFileSync(join(lib, 'lib.txt'), 'member with a remote\n')
  writeFileSync(join(notes, 'notes.txt'), 'member with no remote\n')
  appendFileSync(transcript, 'hello\n')
  await endTurnCheckpoint(target, { userMessagePreview: 'change' })
  await writer.turnEnded({ sessionId, organizationId: 'local', provider: 'claude-code', threadId, projectPath: workA, workTree: workA, folders, partial: false })
  writeFileSync(join(workA, 'turn.txt'), 'edited after the turn\n')
  writeFileSync(join(workA, 'after.txt'), 'made after the turn\n')
  await writer.checkpoint(sessionId)
  await writer.stop()
  const repository = sessionRepositoryName('local', sessionId)
  const head = (await hostA.named(repository).head())!
  const liveTree = await snapshotLiveTree(workA, app)
  // Host B is another machine: it has no row of this session.
  getDb().prepare('DELETE FROM session_storage WHERE session_id = ?').run(sessionId)

  const projects = join(root, 'projects')
  const cloned: string[] = []
  const adopted: string[] = []
  const sync = new SessionSync(syncRuntime(), {
    repositories: new SessionRepositories(join(base, 'host-b-repositories')), providerInstalled: async () => true,
    fetchBundle: async ({ outFile }) => {
      await hostA.named(repository).bundleSince(null, outFile)
      return { state: 'ready', repositoryPath: outFile, head }
    },
    prepareCheckout: async (dispatch) => {
      const path = join(projects, `${basename(dispatch.cloneUrl, '.git')}-b`)
      if (!existsSync(path)) { mkdirSync(path, { recursive: true }); git(path, ['clone', dispatch.cloneUrl, '.']) }
      cloned.push(dispatch.cloneUrl)
      return path
    },
    adoptFolder: async (_id, path) => { adopted.push(path) },
  })
  const result = await syncOnce(sync, { sessionId, knownHead: head, sourceHostId: 'host-a', repository: { cloneUrl: appOrigin } })
  if (result.state !== 'current' || !result.synced) throw new Error(`The sync failed: ${JSON.stringify(result)}`)
  expect(cloned.sort()).toEqual([appOrigin, libOrigin].sort())
  expect(await snapshotLiveTree(result.synced.cwd, result.synced.projectRoot!)).toBe(liveTree)
  expect(readFileSync(join(result.synced.cwd, 'turn.txt'), 'utf8')).toBe('edited after the turn\n')
  expect(readFileSync(join(result.synced.cwd, 'after.txt'), 'utf8')).toBe('made after the turn\n')
  expect(adopted).toHaveLength(2)
  const libCopy = adopted.find((path) => existsSync(join(path, 'lib.txt')))
  const notesCopy = adopted.find((path) => existsSync(join(path, 'notes.txt')))
  expect(libCopy && readFileSync(join(libCopy, 'lib.txt'), 'utf8')).toBe('member with a remote\n')
  expect(notesCopy && readFileSync(join(notesCopy, 'notes.txt'), 'utf8')).toBe('member with no remote\n')
  expect(sync.localHead(sessionId)).toBe(head)
  expect(result.synced.pathNote).toEqual({ from: workA, to: result.synced.projectRoot! })
}, 30_000)

// WHY: the codebase travels with the session (decision 11), and a repository that no turn
// changed stays free of refs and sidecars on its host (turn-checkpoints-repositories.test.ts).
// A member the session never changed is a light entry; the target copies it from its remote at
// the commit it had, or the branch tip with a warning when the remote lacks that commit. One with
// no remote stays on its host with a warning. Neither fails the sync.
test('the members a session never changed travel as light entries and are copied from their remotes', async () => {
  const sessionId = 'portable-unchanged-members'
  const threadId = 'thread-portable-unchanged-members'
  const base = join(root, 'unchanged')
  const appOrigin = bareAt(join(base, 'app.git'))
  const libOrigin = bareAt(join(base, 'lib.git'))
  const docsOrigin = bareAt(join(base, 'docs.git'))
  const vendorOrigin = bareAt(join(base, 'vendor.git'))
  const app = repositoryAt(join(base, 'host-a', 'app'), appOrigin)
  const lib = repositoryAt(join(base, 'host-a', 'lib'), libOrigin)
  const docs = repositoryAt(join(base, 'host-a', 'docs'), docsOrigin)
  const vendor = repositoryAt(join(base, 'host-a', 'vendor'), vendorOrigin)
  const scratch = repositoryAt(join(base, 'host-a', 'scratch'))
  // A commit that host A never pushed: the target takes the branch tip instead.
  writeFileSync(join(vendor, 'local.txt'), 'never pushed\n')
  git(vendor, ['add', '.'])
  git(vendor, ['commit', '-m', 'local only'])
  const vendorTip = git(vendor, ['rev-parse', 'HEAD~1'])
  const docsHead = git(docs, ['rev-parse', 'HEAD'])
  const folders = [lib, docs, vendor, scratch].map((path) => ({ path, repositoryPath: path, name: basename(path) }))
  const transcript = join(base, 'thread.jsonl')
  const hostA = new SessionRepositories(join(base, 'host-a-repositories'))
  const writer = new SessionArchiveWriter({ repositories: hostA, threadFiles: async () => [{ key: 'main', relativePath: 'thread.jsonl', path: transcript }] })
  const target = { sessionId, workTree: app, folders: () => folders }
  await beginTurnCheckpoint(target)
  writeFileSync(join(lib, 'lib.txt'), 'changed in the turn\n')
  appendFileSync(transcript, 'hello\n')
  await endTurnCheckpoint(target, { userMessagePreview: 'change' })
  await writer.turnEnded({ sessionId, organizationId: 'local', provider: 'claude-code', threadId, projectPath: app, workTree: app, folders, partial: false })
  await writer.stop()
  const repository = sessionRepositoryName('local', sessionId)
  const head = (await hostA.named(repository).head())!
  const manifest = await hostA.named(repository).readManifest(head)
  expect(manifest.repositories.map((entry) => entry.name)).toEqual(['app', 'lib'])
  expect(manifest.unchangedMembers).toEqual([
    { name: 'docs', repositoryKey: null, remoteUrl: docsOrigin, branch: 'main', headSha: docsHead },
    { name: 'vendor', repositoryKey: null, remoteUrl: vendorOrigin, branch: 'main', headSha: git(vendor, ['rev-parse', 'HEAD']) },
    { name: 'scratch', repositoryKey: null, remoteUrl: null, branch: 'main', headSha: git(scratch, ['rev-parse', 'HEAD']) },
  ])
  // The left-alone repositories got nothing written on host A.
  for (const path of [docs, vendor, scratch]) {
    expect(git(path, ['for-each-ref', 'refs/solus'])).toBe('')
    expect(existsSync(join(path, '.git', 'solus', 'sessions'))).toBe(false)
  }
  getDb().prepare('DELETE FROM session_storage WHERE session_id = ?').run(sessionId)

  const projects = join(root, 'projects')
  const adopted: string[] = []
  const rows: Array<{ id: string; status: string; detail?: string }> = []
  const sync = new SessionSync(syncRuntime(), {
    repositories: new SessionRepositories(join(base, 'host-b-repositories')), providerInstalled: async () => true,
    fetchBundle: async ({ outFile }) => {
      await hostA.named(repository).bundleSince(null, outFile)
      return { state: 'ready', repositoryPath: outFile, head }
    },
    prepareCheckout: async (dispatch) => {
      const path = join(projects, `unchanged-${basename(dispatch.cloneUrl, '.git')}`)
      if (!existsSync(path)) { mkdirSync(path, { recursive: true }); git(path, ['clone', dispatch.cloneUrl, '.']) }
      return path
    },
    adoptFolder: async (_id, path) => { adopted.push(path) },
  })
  const result = await syncOnce(sync, { sessionId, knownHead: head, sourceHostId: 'host-a', repository: { cloneUrl: appOrigin } },
    (substeps) => { rows.splice(0, rows.length, ...substeps) })
  expect(result).toMatchObject({ state: 'current', head })
  const copyOf = (file: string) => adopted.find((path) => existsSync(join(path, file)))
  expect(readFileSync(join(copyOf('lib.txt')!, 'lib.txt'), 'utf8')).toBe('changed in the turn\n')
  const docsCopy = adopted.find((path) => path.includes('unchanged-docs'))!
  expect(git(docsCopy, ['rev-parse', 'HEAD'])).toBe(docsHead)
  const vendorCopy = adopted.find((path) => path.includes('unchanged-vendor'))!
  expect(git(vendorCopy, ['rev-parse', 'HEAD'])).toBe(vendorTip)
  expect(adopted).toHaveLength(3)
  expect(rows.filter((row) => row.status === 'warning').map((row) => [row.id, row.detail])).toEqual([
    ['member:vendor', expect.stringContaining('It uses the tip of main.')],
    ['member:scratch', 'No remote to copy from. It stays on its host.'],
  ])
  expect(rows.find((row) => row.id === 'records')?.status).toBe('done')
}, 30_000)

// WHY: a failed preflight, source read, or provider import must never move the
// local head. Each failure has a stable reason for the client's setup card.
test('preflight, offline source, divergence, and thread conflict keep the repository unchanged', async () => {
  const sessionId = 'portable-failures'
  const { repository, fetchBundle, head } = await chatRepository(sessionId, 'thread-portable-failures')
  const destination = join(root, 'failure-destination')
  const cases = [
    { reason: 'provider-unavailable', installed: false, fetchBundle, importStatus: 'written' as const },
    { reason: 'source-offline', installed: true, fetchBundle: async () => { throw new SessionSyncError('source-offline', 'Host A is offline.') }, importStatus: 'written' as const },
    { reason: 'diverged', installed: true, fetchBundle: async () => ({ state: 'diverged' as const }), importStatus: 'written' as const },
    { reason: 'thread-conflict', installed: true, fetchBundle, importStatus: 'conflict' as const },
  ]
  for (const entry of cases) {
    const sync = new SessionSync(syncRuntime([], entry.importStatus), {
      repositories: new SessionRepositories(destination), providerInstalled: async () => entry.installed,
      fetchBundle: entry.fetchBundle, prepareCheckout: noCheckout,
    })
    expect(await syncOnce(sync, { sessionId, knownHead: head, sourceHostId: 'source' })).toMatchObject({ state: 'failed', reason: entry.reason })
    expect(sync.localHead(sessionId)).toBeNull()
    expect(existsSync(new SessionRepositories(destination).named(repository).path)).toBe(false)
  }
})

// WHY: missing code objects must stop before a new worktree is made, and the
// session repository must still have no local head.
test('code restore reports its typed failure without a worktree', async () => {
  const sessionId = 'portable-code-failure'
  const threadId = 'thread-code-failure'
  const repository = sessionRepositoryName('local', sessionId)
  const source = new SessionRepositories(join(root, 'code-failure-source'))
  const manifest = emptySessionManifest(sessionId, 'local')
  manifest.lineage = [{ threadId, provider: 'claude-code', startedAs: 'start' }]
  manifest.threads = [{ threadId, provider: 'claude-code', files: [] }]
  manifest.repositories = [{ name: 'missing-code', working: true, repositoryKey: 'github.com/acme/missing-code', remoteUrl: null,
    baseSha: 'a'.repeat(40), ownsWorktree: true, sessionPaths: { turnPaths: [], sessionChangedFiles: [] } }]
  manifest.turns = [{ operationId: 'one', endedAt: Date.now(), provider: 'claude-code', threadId, partial: false,
    code: [{ repository: 'missing-code', head: { sha: 'b'.repeat(40), branch: 'session' }, snapshots: [], bundle: { kind: 'empty' } }] }]
  const head = await source.named(repository).commit({ expectedHead: null, message: 'turn', entries: [{ path: 'manifest.json', content: JSON.stringify(manifest) }] })
  const checkout = join(root, 'missing-code-checkout')
  mkdirSync(checkout)
  git(checkout, ['init'])
  const sync = new SessionSync(syncRuntime(), {
    repositories: new SessionRepositories(join(root, 'code-failure-destination')), providerInstalled: async () => true,
    fetchBundle: async ({ outFile }) => { await source.named(repository).bundleSince(null, outFile); return { state: 'ready', repositoryPath: outFile, head } },
    prepareCheckout: async () => checkout,
  })
  expect(await syncOnce(sync, { sessionId, knownHead: head, sourceHostId: 'source', repository: { cloneUrl: 'https://github.com/acme/missing-code.git' } }))
    .toMatchObject({ state: 'failed', reason: 'code-restore' })
  expect(sync.localHead(sessionId)).toBeNull()
  expect(git(checkout, ['worktree', 'list', '--porcelain']).split('worktree ').length).toBe(2)
})

// WHY: Stop is available on every sync sub-step. It must leave the source
// repository untouched and never mark the destination current.
test('Stop interrupts every sync step before the local head advances', async () => {
  const sessionId = 'portable-stop-steps'
  const { fetchBundle, head } = await chatRepository(sessionId, 'thread-stop-steps')
  for (const stopAt of ['fetch', 'preflight', 'checkout', 'thread', 'records']) {
    const controller = new AbortController()
    const sync = new SessionSync(syncRuntime(), {
      repositories: new SessionRepositories(join(root, 'stop-destination')), providerInstalled: async () => true,
      fetchBundle, prepareCheckout: noCheckout,
    })
    const result = await syncOnce(sync, { sessionId, knownHead: head, sourceHostId: 'source' }, (substeps) => {
      if (substeps.some((step) => step.id === stopAt && step.status === 'active')) controller.abort(new Error('Interrupted'))
    }, controller.signal)
    expect(result).toMatchObject({ state: 'failed', reason: 'interrupted' })
    expect(sync.localHead(sessionId)).toBeNull()
  }
  expect((await getSessionRecord('local', sessionId))?.sessionId).toBeUndefined()
})

// WHY: a second host must adopt the same native thread and session head from a cloud Git remote.
test('a full projectless sync can fetch a file remote', async () => {
  const { fetchSessionArtifacts } = await import('@solus/server/execution/sessions/session-artifacts-source')
  const { pathToFileURL } = await import('node:url')
  const sessionId = 'portable-cloud-chat'
  const { repository, source, head } = await chatRepository(sessionId, 'thread-portable-cloud-chat')
  const imported: string[] = []
  const sync = new SessionSync(syncRuntime(imported), {
    repositories: new SessionRepositories(join(root, 'destination-cloud-chat')), providerInstalled: async () => true,
    fetchBundle: request => fetchSessionArtifacts(async () => ({
      repository, remote: pathToFileURL(source.named(repository).path).href, token: '',
      expiresAt: new Date(Date.now() + 60_000).toISOString(), storageScope: 'test',
      head, syncedTurn: 1, lastRunHostId: 'host-a', runningHostId: null,
    }), async () => null, null, request),
    prepareCheckout: noCheckout,
  })
  expect(await syncOnce(sync, { sessionId, knownHead: head })).toMatchObject({ state: 'current', head })
  expect(imported).toEqual(['hello\n'])
  expect(sync.localHead(sessionId)).toBe(head)
})

// WHY: after a refused push, choosing the cloud copy must clear the refusal and keep the local turns reachable.
// A prompt that syncs first is not refused: it takes the newer copy.
test('syncing the newer cloud copy retains refused turns and admits another prompt', async () => {
  const { fetchSessionArtifacts } = await import('@solus/server/execution/sessions/session-artifacts-source')
  const { pathToFileURL } = await import('node:url')
  const { PromptDispatch } = await import('@solus/server/execution/sessions/prompt-dispatch')
  const sessionId = 'portable-refused-cloud'
  const threadId = 'thread-portable-refused-cloud'
  const repository = sessionRepositoryName('local', sessionId)
  const localRoot = join(root, 'refused-cloud-local')
  const remote = new SessionRepositories(join(root, 'refused-cloud-source'))
  const local = new SessionRepositories(localRoot)
  const manifest = emptySessionManifest(sessionId, 'local')
  manifest.lineage = [{ threadId, provider: 'claude-code', startedAs: 'start' }]
  manifest.threads = [{ threadId, provider: 'claude-code', files: [{ key: 'main', relativePath: 'thread.jsonl', length: 5, parts: ['0.0'] }] }]
  manifest.turns = [{ operationId: 'base', endedAt: 1, provider: 'claude-code', threadId, partial: false, code: [] }]
  const base = await remote.named(repository).commit({ expectedHead: null, message: 'base', entries: [
    { path: `threads/${threadId}/main/0.0`, content: 'base\n' }, { path: 'manifest.json', content: JSON.stringify(manifest) },
  ] })
  const firstBundle = join(root, 'refused-base.bundle')
  await remote.named(repository).bundleSince(null, firstBundle)
  await local.named(repository).fetchBundle(firstBundle)
  const localHead = await local.named(repository).commit({ expectedHead: base, message: 'local turn', entries: [{ path: 'local-turn', content: 'ours' }] })
  manifest.turns.push({ operationId: 'remote', endedAt: 2, provider: 'claude-code', threadId, partial: false, code: [] })
  const cloudHead = await remote.named(repository).commit({ expectedHead: base, message: 'cloud turn', entries: [{ path: 'manifest.json', content: JSON.stringify(manifest) }] })
  getDb().prepare('INSERT INTO session_storage (session_id, repository, head, turn_count, push_refused_head) VALUES (?, ?, ?, 2, ?)')
    .run(sessionId, repository, localHead, cloudHead)
  const sync = new SessionSync(syncRuntime(), {
    repositories: local, providerInstalled: async () => true,
    fetchBundle: request => fetchSessionArtifacts(async () => ({
      repository, remote: pathToFileURL(remote.named(repository).path).href, token: '',
      expiresAt: new Date(Date.now() + 60_000).toISOString(), storageScope: 'test',
      head: cloudHead, syncedTurn: 2, lastRunHostId: 'host-a', runningHostId: null,
    }), async () => null, local.named(repository).path, { ...request, have: null }),
    prepareCheckout: noCheckout,
  })
  // SAFETY: the dispatch reads only `sessionSync` of the runtime here.
  const dispatch = new PromptDispatch({ sessionSync: sync } as unknown as SessionRuntime)
  dispatch.refusedHead = id => id === sessionId && (getDb().prepare('SELECT push_refused_head FROM session_storage WHERE session_id = ?').get(id) as { push_refused_head: string | null })?.push_refused_head || null
  expect(() => dispatch.assertSessionCurrent(sessionId)).toThrow()
  expect(() => dispatch.assertSessionCurrent(sessionId, { knownHead: cloudHead })).not.toThrow()
  expect(await syncOnce(sync, { sessionId, knownHead: cloudHead })).toMatchObject({ state: 'current', head: cloudHead })
  expect(sync.localHead(sessionId)).toBe(cloudHead)
  expect((getDb().prepare('SELECT push_refused_head FROM session_storage WHERE session_id = ?').get(sessionId) as { push_refused_head: string | null }).push_refused_head).toBeNull()
  await expect(dispatch.admitTurn({ session: { sessionId } }, HOST_ACTOR)).resolves.toBeUndefined()
  const { registerHistoryHandlers } = await import('@solus/server/transport/handlers/history-handlers')
  type SessionMeta = import('@solus/contracts/types').SessionMeta
  type HandlerCtx = import('@solus/server/transport/server').HandlerCtx
  let sessionInfo: ((args: [string], context: HandlerCtx) => Promise<SessionMeta | null>) | undefined
  // SAFETY: registration only stores the requested handler; the test calls it with the host actor.
  registerHistoryHandlers({ register: (name: string, handler: typeof sessionInfo) => {
    if (name === 'getSessionInfo') sessionInfo = handler
  } } as import('@solus/server/transport/server').SolusServer, {
    sessionRuntime: { history: { getSessionInfo: async () => null } } as SessionRuntime,
    events: {} as import('@solus/server/transport/events/host-event-publisher').HostEventPublisher,
    agentIdFromContext: () => 'claude-code', exchangeProgress: () => undefined,
  })
  expect((await sessionInfo!([sessionId], { principal: HOST_ACTOR.principal } as HandlerCtx))?.pushRefused).toBe(false)
  expect(await local.named(repository).readText(localHead, 'local-turn')).toBe('ours')
  expect(git(localRoot, ['--git-dir', local.named(repository).path, 'rev-parse', `refs/solus/refused/${localHead}`])).toBe(localHead)
})
