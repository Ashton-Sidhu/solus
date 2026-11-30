import { expect, test } from 'bun:test'
import { flushRpcContinuations, sessionOpenRpcFixture } from '../../scripts/lib/session-open-rpc-fixture'

test('restored status reads batch per host without mixing session ids', async () => {
  const fixture = sessionOpenRpcFixture(20)
  fixture.startMetadata()
  await flushRpcContinuations()
  expect(fixture.reads.map((read) => read.method)).toEqual(['getSessionInfos', 'getSessionInfos'])
  expect(fixture.reads[0].keys).toEqual(Array.from({ length: 10 }, (_, index) => `provider-${index * 2}`))
  expect(fixture.reads[1].keys).toEqual(Array.from({ length: 10 }, (_, index) => `provider-${index * 2 + 1}`))
  for (const read of fixture.reads) read.resolve()
  await flushRpcContinuations()
})

// docs/plans/running-turn-open.md: a non-prefetched restored tab opens in one
// combined `openSession: true` RPC (page + description + watch), holding live
// events until the page is applied.
test('restoring a cold tab uses one combined openSession RPC and holds events until history applies', async () => {
  const fixture = sessionOpenRpcFixture(1)
  const opening = fixture.open()
  expect(fixture.reads.map((read) => read.method)).toEqual(['loadSessionPage'])
  expect(fixture.historyRequests).toEqual([{ sessionId: 'session-0', projectPath: '/fixture', provider: 'codex', turnLimit: 10, deferArtifactHtml: true, replyLayout: true, knownHistoryBlocks: [], openSession: true }])
  expect(fixture.eventHolds).toEqual(['hold with 0 rows'])
  expect(fixture.session.messages).toHaveLength(0)
  fixture.reads[0].resolve()
  expect(await opening).toBe(true)
  expect(fixture.session.messages[0]?.content).toBe('Ready')
  expect(fixture.session.loadingHistory).toBe(false)
  expect(fixture.eventHolds).toEqual(['hold with 0 rows', 'release with 1 rows'])
})

test('early history and conversion use the stable session identity', async () => {
  const member = { position: 0, provider: 'codex' as const, providerSessionId: 'provider-0', cwd: '/fixture', startedAt: 1, endedAt: null }
  const fixture = sessionOpenRpcFixture(1, { lineage: { sessionId: 'stable-session', active: member, members: [member], lineageToken: '1' } })
  const opening = fixture.open()
  expect(fixture.reads.map((read) => read.method)).toEqual(['loadSessionPage'])
  fixture.reads[0].resolve()
  await opening
  expect(fixture.transcriptIdentities).toEqual(['stable-session'])
  expect(fixture.historyRequests).toHaveLength(1)
})

test('an early history failure is observed and still rejects hydration for retry', async () => {
  const fixture = sessionOpenRpcFixture()
  const opening = fixture.open()
  fixture.reads[0].reject(new Error('offline'))
  const outcome = opening.catch((error: Error) => error)
  expect(await outcome).toMatchObject({ message: 'offline' })
  expect(fixture.session.loadingHistory).toBe(false)
  expect(fixture.reads.map((read) => read.method)).toEqual(['loadSessionPage'])
  expect(fixture.eventHolds.at(-1)).toBe('release with 0 rows')
})

test('closing a tab while openSession is pending does not apply history and releases events', async () => {
  const fixture = sessionOpenRpcFixture()
  const opening = fixture.open()
  fixture.close()
  for (const read of fixture.reads) read.resolve()
  expect(await opening).toBe(false)
  expect(fixture.reads).toHaveLength(1)
  expect(fixture.eventHolds.at(-1)).toBe('release with 0 rows')
})

test('restoration consumes prefetched history and starts describe and watch in parallel', async () => {
  const fixture = sessionOpenRpcFixture()
  const prefetched = fixture.prefetch()
  const opening = fixture.open()
  // Prefetch already sent loadSessionPage; hydrateTab sends watchSession and describeSession together in 1 RTT.
  expect(fixture.reads.map((read) => read.method)).toEqual(['loadSessionPage', 'watchSession', 'describeSession'])
  expect(fixture.historyRequests).toHaveLength(1)
  fixture.reads[0].resolve()
  fixture.reads[1].resolve()
  fixture.reads[2].resolve()
  await prefetched
  expect(await opening).toBe(true)
  expect(fixture.historyRequests).toHaveLength(1)
  expect(fixture.session.messages[0]?.content).toBe('Ready')
})


test('restored environment asks for summary and file details in its first read', async () => {
  const fixture = sessionOpenRpcFixture()
  const opening = fixture.open()
  fixture.reads[0].resolve()
  await opening
  expect(fixture.environmentReads).toEqual([{ sourceId: 'tab-0', level: 'details', force: false }])
})
