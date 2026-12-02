import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import type { HostUpdateStatus } from '@solus/contracts/host-update-types'
import type { ServerConnections } from '@solus/client-core/server-connections'
import type { LinkReadiness } from '@solus/client-core/host-readiness'

declare global { var $state: <T>(value: T) => T }
const originalState = globalThis.$state
beforeEach(() => { globalThis.$state = <T>(value: T): T => value })
afterEach(() => { globalThis.$state = originalState })

function status(version: string | null): HostUpdateStatus {
  return { currentVersion: '1.0.0', install: 'managed', remediation: null, releaseUrl: null,
    check: version ? { kind: 'available', latestVersion: version, checkedAt: 0 } : { kind: 'up-to-date', checkedAt: 0 }, providers: [] }
}

async function fixture(uplink?: { kind: 'cloud'; hasManagedCompute?: boolean }) {
  const { HostUpdatesStore } = await import('@solus/workspace-ui/contexts/updates/host-updates.store.svelte')
  let current = status('2.0.0')
  let connected: LinkReadiness = 'ready'
  let supports = true
  let listener: Parameters<ServerConnections['onReadinessChange']>[0] = () => {}
  let read = async () => current
  const store = new HostUpdatesStore({
    resolveId: (id) => id, readinessFor: () => ({ readiness: connected, away: false, unreachableReason: null, refusedReason: null, lastSeenAt: null }), capabilitiesFor: async () => ({ hostUpdates: supports }),
    apiFor: () => ({ hostUpdateStatus: () => read(), hostCheckForUpdates: () => read(), hostInstallUpdate: () => read(), hostCancelUpdate: () => read() }),
    connectionFor: () => ({ target: { uplink } }),
    serverIds: () => ['host'], onConnectionCreated: () => () => {},
    onReadinessChange: (callback) => { listener = callback; return () => {} },
  })
  return { store, set: (next: HostUpdateStatus) => { current = next }, read: (next: typeof read) => { read = next },
    disconnect: () => { connected = 'reconnecting'; listener('host', connected, 1) },
    reconnect: () => { connected = 'ready'; listener('host', connected, 2) },
    unsupported: () => { supports = false },
  }
}

test('a cloud host on an older image never yields a notice, a count, or a provider update', async () => {
  // WHY: the control plane replaces a cloud host's image, so nothing on it is the
  // user's to update. An image built before `install: 'cloud'` still checks and
  // still reports a Codex release; the client must not turn that into a toast.
  const f = await fixture({ kind: 'cloud', hasManagedCompute: true })
  const reported = status('2.0.0')
  reported.providers = [{ agent: 'codex', installedVersion: '1.0.0', check: { kind: 'available', latestVersion: '1.1.0', checkedAt: 0 } }]
  f.set(reported)
  await f.store.load('host')
  f.store.applyStatus('host', reported)
  expect(f.store.installableUpdatesFor('host')).toEqual([])
  expect(f.store.pendingCountFor('host')).toBe(0)
  expect(f.store.hostUpdateFor('host')).toMatchObject({ install: 'cloud', check: { kind: 'idle', reason: 'Kept up to date by Solus cloud.' } })
  expect(f.store.providerUpdatesFor('host')).toEqual([{ agent: 'codex', installedVersion: '1.0.0', check: { kind: 'idle', reason: null } }])
})

test('a cloud host that its operator runs reports its own updates', async () => {
  // WHY: Solus cloud replaces only the image of compute it operates. An operator who
  // runs a cloud host in their own environment must see that a release waits there.
  const f = await fixture({ kind: 'cloud' })
  await f.store.load('host')
  expect(f.store.pendingCountFor('host')).toBe(1)
  expect(f.store.hostUpdateFor('host')).toMatchObject({ install: 'managed', check: { kind: 'available', latestVersion: '2.0.0' } })
})

function installable(version: string | null): HostUpdateStatus {
  return { ...status(version), serverUpdate: { supported: true, reason: null, operation: null } }
}

test('repeated broadcasts never re-arm a notice, but a newer release does', async () => {
  const { store } = await fixture()
  store.applyStatus('host', installable('2.0.0'))
  const [update] = store.installableUpdatesFor('host')
  store.markNoticeShown(update)
  store.applyStatus('host', installable('2.0.0'))
  expect(store.isNoticeShown(store.installableUpdatesFor('host')[0])).toBe(true)
  store.applyStatus('host', installable('3.0.0'))
  expect(store.isNoticeShown(store.installableUpdatesFor('host')[0])).toBe(false)
  store.applyStatus('host', installable(null))
  expect(store.pendingCountFor('host')).toBe(0)
  expect(store.installableUpdatesFor('host')).toEqual([])
})

test('one host lists every release it can install, and leaves out the Solus release it cannot', async () => {
  // WHY: the single notice offers "Update all" over this list. A Solus release with
  // no installer here would be an item that fails on every press.
  const { store } = await fixture()
  const reported = installable('2.0.0')
  reported.providers = [
    { agent: 'claude', installedVersion: '1.0.0', check: { kind: 'available', latestVersion: '1.2.0', checkedAt: 0 } },
    { agent: 'codex', installedVersion: '1.0.0', check: { kind: 'up-to-date', checkedAt: 0 } },
  ]
  store.applyStatus('host', reported)
  store.applyStatus('other', status('3.0.0'))
  expect(store.installableUpdates).toEqual([
    { serverId: 'host', target: 'solus', version: '2.0.0' },
    { serverId: 'host', target: 'claude', version: '1.2.0' },
  ])
})

test('only a user check earns a result notice', async () => {
  const f = await fixture()
  f.set(status(null))
  await f.store.load('host')
  expect(f.store.manualCheckOutcomeFor('host')).toBeNull()
  await f.store.check('host')
  expect(f.store.manualCheckOutcomeFor('host')).toBe('up-to-date')
  f.store.markManualCheckReported('host')
  expect(f.store.manualCheckOutcomeFor('host')).toBeNull()
})

test('a late snapshot cannot overwrite a newer broadcast', async () => {
  const f = await fixture()
  let resolve!: (value: HostUpdateStatus) => void
  f.read(() => new Promise((done) => { resolve = done }))
  const loading = f.store.load('host')
  await Promise.resolve()
  f.store.applyStatus('host', status('3.0.0'))
  resolve(status('2.0.0'))
  await loading
  expect(f.store.hostUpdateFor('host')?.check).toMatchObject({ latestVersion: '3.0.0' })
})

test('reconnect clears status and rejects a reply from the prior connection', async () => {
  const f = await fixture()
  f.store.start()
  await f.store.load('host')
  expect(f.store.hostUpdateFor('host')).toBeDefined()
  let resolve!: (value: HostUpdateStatus) => void
  f.read(() => new Promise((done) => { resolve = done }))
  const check = f.store.check('host')
  await Promise.resolve()
  f.disconnect()
  expect(f.store.hostUpdateFor('host')).toBeUndefined()
  resolve(status('2.0.0'))
  await check
  expect(f.store.hostUpdateFor('host')).toBeUndefined()
  f.read(async () => status('3.0.0'))
  f.reconnect()
  await f.store.load('host')
  expect(f.store.hostUpdateFor('host')?.check).toMatchObject({ latestVersion: '3.0.0' })
})

test('an older host is not queried for a method it does not support', async () => {
  const f = await fixture()
  f.unsupported()
  f.read(async () => { throw new Error('must not call') })
  await f.store.load('host')
  await f.store.check('host')
  expect(f.store.hostUpdateFor('host')).toBeUndefined()
  expect(f.store.errors.size).toBe(0)
})

test('a manual response cannot restore an update removed by a newer event', async () => {
  const f = await fixture()
  f.store.applyStatus('host', status('2.0.0'))
  let resolve!: (value: HostUpdateStatus) => void
  f.read(() => new Promise((done) => { resolve = done }))
  const checking = f.store.check('host')
  await Promise.resolve()
  f.store.applyStatus('host', status(null))
  resolve(status('2.0.0'))
  await checking
  expect(f.store.pendingCountFor('host')).toBe(0)
  expect(f.store.manualCheckOutcomeFor('host')).toBe('up-to-date')
})

test('restart progress survives disconnect and settles only from the new host snapshot', async () => {
  const f = await fixture()
  f.store.start()
  await f.store.load('host')
  const updating = status('2.0.0')
  updating.serverUpdate = { supported: true, reason: null, operation: { operationId: 'op', version: '2.0.0', phase: 'restarting' } }
  f.store.applyStatus('host', updating)
  f.disconnect()
  expect(f.store.hostUpdateFor('host')).toBeUndefined()
  expect(f.store.operations.get('host')?.phase).toBe('restarting')
  const updated = status(null)
  updated.currentVersion = '2.0.0'
  updated.serverUpdate = { ...updating.serverUpdate, operation: { ...updating.serverUpdate.operation!, phase: 'succeeded' } }
  f.set(updated)
  f.reconnect()
  await f.store.load('host')
  expect(f.store.operations.get('host')?.phase).toBe('succeeded')
  expect(f.store.hostUpdateFor('host')?.currentVersion).toBe('2.0.0')
})

test('the first matching version clears update progress without a completion event', async () => {
  jest.useFakeTimers()
  try {
    const f = await fixture()
    f.store.start()
    await f.store.load('host')
    const operation = { operationId: 'op', version: '2.0.0', phase: 'restarting' } as const
    f.store.applyStatus('host', { ...installable(null), serverUpdate: { supported: true, reason: null, operation } })
    f.disconnect()
    expect(f.store.progressFor('host')?.current).toBe('Reconnecting')
    let reads = 0
    f.read(async () => {
      reads += 1
      if (reads === 1) throw new Error('Status request timed out')
      return {
        ...installable(null),
        currentVersion: reads === 2 ? '1.0.0' : operation.version,
        serverUpdate: { supported: true, reason: null, operation },
      }
    })
    jest.advanceTimersByTime(10_000)
    expect(reads).toBe(0)

    f.reconnect()
    await f.store.load('host')
    expect(reads).toBe(1)
    expect(f.store.progressFor('host')?.current).toBe('Restarting')

    jest.advanceTimersByTime(5_000)
    expect(reads).toBe(2)
    await f.store.load('host')
    expect(f.store.progressFor('host')?.current).toBe('Restarting')

    jest.advanceTimersByTime(5_000)
    expect(reads).toBe(3)
    await f.store.load('host')
    expect(f.store.operations.get('host')?.phase).toBe('succeeded')
    expect(f.store.hostUpdateFor('host')?.serverUpdate?.operation?.phase).toBe('succeeded')
    expect(f.store.progressFor('host')).toBeNull()
    jest.advanceTimersByTime(10_000)
    expect(reads).toBe(3)
  } finally {
    jest.useRealTimers()
  }
})

test('a late install acknowledgement cannot overwrite restart progress', async () => {
  const f = await fixture()
  const available = status('2.0.0')
  available.serverUpdate = { supported: true, reason: null, operation: null }
  f.store.applyStatus('host', available)
  let resolve!: (value: HostUpdateStatus) => void
  f.read(() => new Promise((done) => { resolve = done }))
  const installing = f.store.install('host')
  const restarting = structuredClone(available)
  restarting.serverUpdate!.operation = { operationId: 'op', version: '2.0.0', phase: 'restarting' }
  f.store.applyStatus('host', restarting)
  resolve(available)
  await installing
  expect(f.store.operations.get('host')?.phase).toBe('restarting')
  expect(f.store.installableUpdatesFor('host')).toEqual([])
})
