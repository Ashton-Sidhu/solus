import { afterAll, afterEach, expect, mock, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WireNormalizedEvent } from '@solus/contracts/types'
import type { RemoteHost } from '@solus/server/execution/orchestration/remote-hosts'
import { DatabaseSync } from './helpers/bun-sqlite'

mock.module('node:sqlite', () => ({ DatabaseSync }))
mock.module('@solus/server/project-config/projects-manifest', () => ({ listProjects: async () => [] }))

// WHY: docs/plans/continue-on-another-host.md decision 5. The source host pushes a
// session to a target that may not reach it back. The pushed file holds full
// provider transcripts, so the target takes only one upload, only with the upload
// secret of its push, and only of the size that the push declared.

const root = mkdtempSync(join(tmpdir(), 'solus-bundle-receipts-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const { SessionBundleReceipts } = await import('@solus/server/sync/sessions/session-bundle-receipts')
const { SessionBundleTransfers } = await import('@solus/server/sync/sessions/session-bundle-transfers')
const { SessionRepositories, sessionRepositoryName } = await import('@solus/server/sync/sessions/session-repository')
const { SessionContinuations } = await import('@solus/server/execution/sessions/session-continuations')
const { buildHttpServer } = await import('@solus/server/transport/http')
const { closeDb } = await import('@solus/server/db')
afterAll(() => closeDb())

const HEAD = 'c'.repeat(40)
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

let sequence = 0
async function target() {
  const receipts = new SessionBundleReceipts(join(root, `received-${++sequence}`))
  const { server } = buildHttpServer({ host: '127.0.0.1', port: 0, sessionBundleReceipts: receipts })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('expected TCP address')
  return { receipts, base: `http://127.0.0.1:${address.port}` }
}

const put = (url: string, secret: string, body: Uint8Array) => fetch(url, { method: 'PUT', headers: { authorization: `Bearer ${secret}` }, body: new Blob([new Uint8Array(body)]) })

test('a push takes one upload of its size with its secret, and only its session reads the file', async () => {
  const { receipts, base } = await target()
  const bytes = randomBytes(64 * 1024)
  const { transferId, uploadSecret } = await receipts.open('session-1', bytes.byteLength, HEAD)
  const url = `${base}/session-bundles/${transferId}`

  expect((await put(url, 'wrong-secret', bytes)).status).toBe(401)
  expect(receipts.receivedBundlePath(transferId, 'session-1')).toBeNull()

  expect((await put(url, uploadSecret, bytes)).status).toBe(204)
  const path = receipts.receivedBundlePath(transferId, 'session-1')
  expect(path).not.toBeNull()
  expect(readFileSync(path!).equals(bytes)).toBe(true)
  expect(receipts.receivedBundlePath(transferId, 'session-2')).toBeNull()

  // One use: the same secret cannot replace the file.
  expect((await put(url, uploadSecret, randomBytes(bytes.byteLength))).status).toBe(401)
  expect(readFileSync(path!).equals(bytes)).toBe(true)
  await receipts.stop()
  expect(existsSync(path!)).toBe(false)
})

test('an upload of another size is refused and ends the push', async () => {
  const { receipts, base } = await target()
  const larger = await receipts.open('session-1', 10, HEAD)
  expect((await put(`${base}/session-bundles/${larger.transferId}`, larger.uploadSecret, randomBytes(11))).status).toBe(400)
  expect(receipts.receivedBundlePath(larger.transferId, 'session-1')).toBeNull()
  expect((await put(`${base}/session-bundles/${larger.transferId}`, larger.uploadSecret, randomBytes(10))).status).toBe(401)

  const smaller = await receipts.open('session-1', 10, HEAD)
  expect((await put(`${base}/session-bundles/${smaller.transferId}`, smaller.uploadSecret, randomBytes(9))).status).toBe(400)
  expect(receipts.receivedBundlePath(smaller.transferId, 'session-1')).toBeNull()
})

test('a push opens only with a size in the limit and a full head', async () => {
  const { receipts } = await target()
  await expect(receipts.open('session-1', 0, HEAD)).rejects.toThrow('size')
  await expect(receipts.open('session-1', 2 * 1024 * 1024 * 1024, HEAD)).rejects.toThrow('size')
  await expect(receipts.open('session-1', 10, 'main')).rejects.toThrow('head')
})

// WHY: decision 5. Only the source dials: the target never reaches back to it.
test('a continuation pushes the session repository to a target that cannot dial the source', async () => {
  const { receipts, base } = await target()
  const repositories = new SessionRepositories(join(root, 'source-repositories'))
  const repository = sessionRepositoryName('local', 'pushed')
  const payload = join(root, 'turn.bin')
  writeFileSync(payload, randomBytes(256 * 1024))
  const head = await repositories.named(repository).commit({ expectedHead: null, message: 'turn', entries: [{ path: 'threads/thread/main/0', file: payload }] })
  const listeners = new Set<(payload: { sessionId: string; event: WireNormalizedEvent }) => void>()
  let receivedTransferId: string | undefined
  const remote = {
    hostId: 'win', installationId: 'win', label: 'Windows',
    api: {
      getSessionInfos: async () => [null],
      sessionRepositoryReceive: (request: { sessionId: string; size: number; head: string }) => receipts.open(request.sessionId, request.size, request.head),
      watchSession: async () => ({}),
      unwatchSession: async () => {},
      sessionPrepare: async (request: { receivedTransferId?: string }) => { receivedTransferId = request.receivedTransferId; return { state: 'current', head } },
    },
    events: { subscribe: (_topic: string, listener: (payload: { sessionId: string; event: WireNormalizedEvent }) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
    onReconnected: () => () => {},
    call: <T,>(_what: string, request: () => Promise<T>) => request(),
    httpUrl: () => base,
  }
  const continuations = new SessionContinuations({
    activity: () => 'idle',
    checkpoint: async () => {},
    repository: () => ({ repository, head }),
    bundles: new SessionBundleTransfers(repositories),
    // SAFETY: the run reads only these members of a remote host.
    connect: async () => remote as unknown as RemoteHost,
    runInput: async () => { throw new Error('no next prompt') },
    markNewerCopy: () => {},
    publish: () => {},
    selfHostId: () => 'mac',
  })
  await continuations.continue({ sessionId: 'pushed', targetHostId: 'win' }, { principal: { kind: 'system' }, user: null } as never)
  await continuations.settled('pushed')
  expect(continuations.current('pushed')?.state).toBe('continued')
  const path = receipts.receivedBundlePath(receivedTransferId!, 'pushed')
  expect(path).not.toBeNull()
  // The target reads the pushed file as a repository bundle with the source's head.
  const copy = new SessionRepositories(join(root, 'target-repositories')).named(repository)
  expect(await copy.fetchBundle(path!, false)).toBe(head)
})
