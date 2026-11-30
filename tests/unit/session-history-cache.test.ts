import { expect, test } from 'bun:test'
import { OfflineCache, memoryOfflineCacheDatabase } from '@solus/client-core/offline-cache'
import { SessionHistoryCache, SESSION_HISTORY_CACHE_WAIT_MS } from '@solus/client-core/session-history-cache'
import { INITIAL_HISTORY_TURNS, loadSessionHistoryPage, SessionHistoryReader } from '@solus/client-core/session-history-page'
import { readSessionCloudPage } from '@solus/client-core/session-cloud-read'
import { HistoryPageManifests, invalidateCachedRowsDigest, resumeHistoryPage } from '@solus/server/data/sessions/history-blocks'
import { ProviderHistoryPages } from '@solus/server/execution/agents/history-page-cache'
import { refreshingSessionIndexOnList } from '@solus/server/transport/solus-api/session-index-refresh'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { SessionHistoryWarmer } from '@solus/client-core/session-history-warmer'

const requestOf = (sessionId: string): SessionHistoryPageRequest => ({
  sessionId,
  provider: 'claude-code',
  turnLimit: INITIAL_HISTORY_TURNS,
  deferArtifactHtml: true,
  replyLayout: true,
})

const samplePage = (text: string): SessionHistoryPage => resumeHistoryPage({
  before: 'older',
  messages: [
    { role: 'user', content: `ask ${text}`, timestamp: 1 },
    { role: 'assistant', content: `answer ${text}`, timestamp: 2 },
  ],
}, [])

test('L1 hit sends knownHistoryBlocks synchronously on the same tick and reuses unchanged blocks', async () => {
  const cache = new SessionHistoryCache(() => 1_000)
  const request = requestOf('session-1')
  const saved = samplePage('one')
  cache.write('remote-host', request, saved)

  const sent: SessionHistoryPageRequest[] = []
  let sentSynchronously = false
  const api = {
    loadSessionPage: async (input: SessionHistoryPageRequest) => {
      sent.push(input)
      sentSynchronously = true
      return resumeHistoryPage(saved, input.knownHistoryBlocks ?? [])
    },
  }

  const pending = loadSessionHistoryPage(api, request, cache.cacheSource('remote-host', request), SESSION_HISTORY_CACHE_WAIT_MS)
  // An L1 memory hit must never await a timer or microtask before dispatching the RPC.
  expect(sentSynchronously).toBe(true)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.knownHistoryBlocks).toEqual(saved.historyBlocks!.map((block) => block.hash))
  const resolved = await pending
  expect(resolved.messages).toEqual(saved.messages)
})

test('L2 persistent storage survives a memory clear, isolates scopes, and clears on forgetHost', async () => {
  const db = memoryOfflineCacheDatabase()
  const storage = new OfflineCache(db, () => 5_000)
  const cache = new SessionHistoryCache(() => 5_000)
  cache.attachStorage(storage)

  const request = requestOf('session-1')
  const page = samplePage('persisted')
  cache.write('remote-host', request, page)
  await new Promise((resolve) => setTimeout(resolve, 0))

  // Simulate app restart: empty L1, persistent L2 still has the page.
  cache.clearMemory()
  expect(cache.getSync('remote-host', request)).toBeNull()
  await cache.readKeys('remote-host')
  expect(cache.savedAt('remote-host', request)).toBe(5_000)
  const restored = await cache.read('remote-host', request)
  expect(restored?.messages).toEqual(page.messages)
  // Reading from L2 promotes into L1 for synchronous access.
  expect(cache.getSync('remote-host', request)?.messages).toEqual(page.messages)

  // Account scope change isolates cached pages.
  cache.setScope('account:other')
  expect(cache.getSync('remote-host', request)).toBeNull()
  expect(await cache.read('remote-host', request)).toBeNull()

  // Forgetting a host removes its L1 and L2 copies.
  cache.setScope('local')
  expect(await cache.read('remote-host', request)).not.toBeNull()
  cache.forgetHost('remote-host')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(cache.getSync('remote-host', request)).toBeNull()
  expect(await cache.read('remote-host', request)).toBeNull()
})

test('readSessionCloudPage negotiates knownHistoryBlocks through the reader, and keeps the answer', async () => {
  const cache = new SessionHistoryCache(() => 2_000)
  const base = { sessionId: 'cloud-1', provider: 'claude-code' as const }
  const cacheKey = { ...base, turnLimit: INITIAL_HISTORY_TURNS, deferArtifactHtml: true }
  const saved = samplePage('cloud')
  cache.write('solus-api:org-1', cacheKey, saved)

  const received: SessionHistoryPageRequest[] = []
  const api = {
    loadSessionPage: async (input: SessionHistoryPageRequest) => {
      received.push(input)
      return resumeHistoryPage(saved, input.knownHistoryBlocks ?? [])
    },
  }

  const page = await readSessionCloudPage(api, base, { reader: new SessionHistoryReader(cache), serverId: 'solus-api:org-1' })
  expect(received).toHaveLength(1)
  expect(received[0]!.knownHistoryBlocks).toEqual(saved.historyBlocks!.map((block) => block.hash))
  expect(page.messages).toEqual(saved.messages)
  expect(cache.getSync('solus-api:org-1', cacheKey)?.messages).toEqual(saved.messages)
})

test('the shared warmer reads the top rows in order, skips fresh and skipped rows, and runs one batch at a time', async () => {
  const cache = new SessionHistoryCache(() => 1_000)
  const reader = new SessionHistoryReader(cache)
  const warmed: string[] = []
  let reading = 0
  let mostAtOnce = 0
  cache.write('remote', requestOf('fresh'), samplePage('fresh'))
  const api = {
    loadSessionPage: async (input: SessionHistoryPageRequest) => {
      warmed.push(input.sessionId)
      mostAtOnce = Math.max(mostAtOnce, ++reading)
      await Promise.resolve()
      reading--
      return samplePage(input.sessionId)
    },
  }
  type Row = { sessionId: string; lastActivityAt: number; skipped?: boolean }
  const warmer = new SessionHistoryWarmer<Row>({
    begin: () => () => true,
    readKeys: () => cache.readKeys('remote'),
    savedAt: (serverId, row) => cache.savedAt(serverId, requestOf(row.sessionId)),
    skips: (_serverId, row) => !!row.skipped,
    read: (serverId, row) => reader.open(api, serverId, requestOf(row.sessionId)),
  }, { maxSessions: 3, concurrency: 2, maxCharacters: 1_000_000 })

  await warmer.warm('remote', [
    { sessionId: 'running', lastActivityAt: 950, skipped: true },
    { sessionId: 'newest', lastActivityAt: 900 },
    { sessionId: 'fresh', lastActivityAt: 800 },
    { sessionId: 'older', lastActivityAt: 200 },
    { sessionId: 'past-the-top', lastActivityAt: 100 },
  ])

  // A skipped row does not count against the top rows; a fresh one counts and is not read.
  expect(warmed).toEqual(['newest', 'older'])
  expect(mostAtOnce).toBe(2)
  expect(cache.getSync('remote', requestOf('newest'))?.messages.length).toBe(2)
})

test('a host that cannot warm reads nothing, and a later warm of the host stops the earlier one', async () => {
  const reads: string[] = []
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  type Row = { sessionId: string; lastActivityAt: number }
  const warmer = new SessionHistoryWarmer<Row>({
    begin: (serverId) => serverId === 'offline' ? null : () => true,
    readKeys: async () => {},
    savedAt: () => undefined,
    read: async (_serverId, row) => { reads.push(row.sessionId); await held; return null },
  }, { maxSessions: 10, concurrency: 1, maxCharacters: 1_000_000 })
  await warmer.warm('offline', [{ sessionId: 'a', lastActivityAt: 1 }])
  expect(reads).toEqual([])
  const first = warmer.warm('host', [{ sessionId: 'a', lastActivityAt: 1 }, { sessionId: 'b', lastActivityAt: 1 }])
  await Promise.resolve(); await Promise.resolve()
  const second = warmer.warm('host', [{ sessionId: 'c', lastActivityAt: 1 }])
  release()
  await Promise.all([first, second])
  // The first warm's second batch never starts once the later warm began.
  expect(reads).toEqual(['a', 'c'])
})

test('refreshingSessionIndexOnList triggers prewarm only on the first main list page', async () => {
  const refreshed: number[] = []
  const prewarmed: string[][] = []
  const ops = refreshingSessionIndexOnList(
    {
      listSessions: async () => ({ items: [{ id: 's-1' }, { id: 's-2' }], nextCursor: null, indexing: false }),
      searchSessions: async () => ({ items: [] }),
    } as never,
    () => { refreshed.push(1) },
    (ids) => { prewarmed.push([...ids]) },
  )

  await ops.listSessions({} as never, {})
  await ops.listSessions({} as never, { cursor: 'page-2' })
  await ops.listSessions({} as never, { scope: 'pinned' })
  await ops.listSessions({} as never, { sessionIds: 's-1' })

  expect(prewarmed).toEqual([['s-1', 's-2']])
  expect(refreshed).toHaveLength(3)
})

test('ProviderHistoryPages isolates row mutations and shares identical manifest sourceKeys with cold reads', () => {
  const pages = new ProviderHistoryPages()
  const manifests = new HistoryPageManifests()
  const source = { before: 'older', messages: [{ role: 'user', content: 'hello', timestamp: 1 }, { role: 'assistant', content: 'hi', timestamp: 2 }] }

  const coldKey = manifests.sourceKey('claude-code', 's-1', true, Infinity, source, [])!
  const full = resumeHistoryPage(source, [])
  manifests.remember(coldKey, full, source.messages)

  pages.save('k', 'rev-1', source)
  const firstRead = pages.read('k', 'rev-1')!
  const warmKey = manifests.sourceKey('claude-code', 's-1', true, Infinity, firstRead, [])!
  expect(warmKey).toBe(coldKey)
  expect(manifests.resume(warmKey, full.historyBlocks!.map((b) => b.hash))?.messages).toEqual([])

  // Mutating a returned row must not leak into the cache or stale the manifest key.
  firstRead.messages[0]!.content = 'mutated'
  invalidateCachedRowsDigest(firstRead.messages)
  const mutatedKey = manifests.sourceKey('claude-code', 's-1', true, Infinity, firstRead, [])!
  expect(mutatedKey).not.toBe(coldKey)

  const secondRead = pages.read('k', 'rev-1')!
  expect(secondRead.messages[0]!.content).toBe('hello')
})

test('the reader keeps multiple recent prefetched rows per host without clobbering earlier ones', async () => {
  const reader = new SessionHistoryReader(new SessionHistoryCache())
  let calls = 0
  const api = {
    loadSessionPage: async (input: SessionHistoryPageRequest) => {
      calls++
      return samplePage(input.sessionId)
    },
  }
  const reqA = requestOf('session-a')
  const reqB = requestOf('session-b')
  await reader.prefetch(api, undefined, reqA)
  await reader.prefetch(api, undefined, reqB)
  expect(calls).toBe(2)

  // Opening session A after hovering session B still consumes session A's prefetch.
  const pageA = await reader.consumeOrLoad(api, undefined, reqA)
  expect(pageA.messages[0]?.content).toBe('ask session-a')
  expect(calls).toBe(2)
})
