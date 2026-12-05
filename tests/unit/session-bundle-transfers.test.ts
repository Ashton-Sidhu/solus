import { afterAll, expect, mock, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createWriteStream, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { SessionRepositories, sessionRepositoryName } from '@solus/server/sync/sessions/session-repository'
import { SessionBundleTransfers } from '@solus/server/sync/sessions/session-bundle-transfers'

mock.module('@solus/server/cli-env', () => ({ hostCliEnv: (extra: NodeJS.ProcessEnv) => ({ ...process.env, ...extra }) }))
mock.module('@solus/server/connection-credentials/acting-scope', () => ({ withUserScope: (_key: null, run: () => Promise<string>) => run() }))

const root = mkdtempSync(join(tmpdir(), 'solus-bundle-transfer-test-'))
const previousDataDir = process.env.SOLUS_DATA_DIR
process.env.SOLUS_DATA_DIR = root
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

// WHY: the full provider transcript can make a bundle large. Only the holder of the
// download secret reads it, and a second host must get the exact bytes from one stream.
test('a session bundle goes to the holder of its secret in one stream and advances another repository', async () => {
  const source = new SessionRepositories(join(root, 'source'))
  const target = new SessionRepositories(join(root, 'target'))
  const repository = sessionRepositoryName('local', 'bundle-session')
  const payload = join(root, 'payload.bin')
  writeFileSync(payload, randomBytes(2 * 1024 * 1024))
  const head = await source.named(repository).commit({ expectedHead: null, message: 'turn', entries: [{ path: 'threads/thread/main/0.0', file: payload }] })
  const transfers = new SessionBundleTransfers(source)
  try {
    const started = await transfers.start('bundle-session', repository, null)
    expect(started.state).toBe('ready')
    if (started.state !== 'ready') return
    expect(transfers.download(started.transferId, 'another secret', 0)).toEqual({ kind: 'refused' })
    const download = transfers.download(started.transferId, started.downloadSecret, 0)
    if (download.kind !== 'stream') throw new Error('The transfer refused its own secret.')
    const bundle = join(root, 'received.bundle')
    await pipeline(download.stream, createWriteStream(bundle))
    expect(await target.named(repository).fetchBundle(bundle)).toBe(head)
  } finally {
    await transfers.stop()
  }
})
