import { describe, expect, test } from 'bun:test'
import type { DirectoryHost } from '@solus/contracts/uplink'
import { dialableRoutes, type HostRoute } from '@solus/contracts/host-routes'
import type { HostListing } from '@solus/contracts/host-list'
import { deviceHostListSource, type HostListSource } from '@solus/client-core/host-list-source'
import { listingOf } from '@solus/client-core/host-join'
import { HostRegistry } from '../../apps/mobile/solus-core/features/hosts/host-registry'
import { decodePairInput, decodeScannedCode, pairFailureMessage, previewHost } from '../../apps/mobile/solus-core/features/hosts/lib/pair-input'
import type { KeyValueStore, SecretStore } from '../../apps/mobile/solus-core/platform/ports'
import { createHostWorld, FakeApi, flushPromises, healthFetch } from './helpers/native-mobile-fakes'
import { identityKeyFor } from './helpers/signing-host'

const directoryHost = (overrides: Partial<DirectoryHost> = {}): DirectoryHost => ({
  hostId: 'cloud-host-1',
  installationId: 'inst-cloud',
  label: 'Build box',
  routes: [{ kind: 'tunnel', url: 'https://build.tunnel.solus.sh' }],
  kind: 'personal',
  organizationIds: [],
  ...overrides,
})

/** The same phone started again: a new registry on the same storage and keychain, signed out. */
async function restartedRegistry(storage: KeyValueStore, secrets: SecretStore): Promise<HostRegistry> {
  const restarted = new HostRegistry(storage, secrets, () => null)
  await restarted.load()
  await restarted.useListSource(deviceHostListSource(storage))
  return restarted
}

/** The account's host list as another device left it, recording each write from this phone. */
function accountList(listings: HostListing[] = []) {
  const held = new Map(listings.map((listing) => [listing.id, listing]))
  const writes: string[] = []
  const source: HostListSource = {
    key: 'account',
    read: async () => [...held.values()],
    put: async (listing) => {
      writes.push(`put ${listing.id} ${JSON.stringify(listing)}`)
      held.set(listing.id, listing)
    },
    rename: async (id, label) => {
      const before = held.get(id)
      if (!before) throw new Error('missing host')
      const renamed = { ...before, label, hasUserLabel: true }
      held.set(id, renamed)
      return renamed
    },
    remove: async (id) => {
      writes.push(`remove ${id}`)
      held.delete(id)
    },
  }
  return { source, held, writes }
}

const theirs: HostListing = { id: 'theirs', label: 'Theirs', installationId: 'theirs', lastConnected: 1, routes: [{ url: 'http://theirs:1', kind: 'lan', source: 'pairing', seenAt: 1 }] }

describe('native host registry', () => {
  test('renaming a saved environment keeps its existing native connection and survives restart', async () => {
    const { registry, storage, secrets, connections, transports } = createHostWorld()
    await registry.load()
    await registry.useListSource(deviceHostListSource(storage))
    await registry.savePaired({ id: 'mine', label: 'Mine', url: 'https://mine.test' }, 'tm')
    const connection = connections.connection('mine')
    expect(connection).toBeDefined()

    await registry.rename('mine', '  Build host  ')
    expect(connections.connection('mine')).toBe(connection)
    expect(transports).toHaveLength(1)
    const restarted = await restartedRegistry(storage, secrets)
    expect(restarted.host('mine')).toMatchObject({
      id: 'mine', label: 'Build host', sessionToken: 'tm', routes: registry.host('mine')!.routes,
    })
    connections.dispose('mine')
  })

  test('a refused host listed before client pairing dials with the paired token on its live connection, without a restart', async () => {
    const { registry, connections, transports, secrets } = createHostWorld()
    await registry.load()
    const live = { ...theirs, routes: [{ kind: 'lan' as const, url: 'https://theirs.test' }] }
    const list = accountList([live])
    await registry.useListSource(list.source)
    const connection = connections.connection(theirs.id)!
    const api = connection.api
    expect(transports[0]!.sessionToken).toBe('')
    // The host refused this phone before it paired: no token to present yet.
    transports[0]!.fail('auth-blocked')
    expect(transports[0]!.hasUntriedSessionToken()).toBe(false)
    try {
      await registry.savePaired({ id: theirs.id, label: theirs.label, url: live.routes[0]!.url }, 'paired-live-token')
      expect(connections.connection(theirs.id)).toBe(connection)
      expect(connection.api).toBe(api)
      expect(transports).toHaveLength(1)
      expect(transports[0]!.sessionToken).toBe('paired-live-token')
      expect(transports[0]!.dials).toBe(2)
      expect(secrets.values.get(`solus.mobile.hostToken.${theirs.id}`)).toBe('paired-live-token')
      expect(list.held.get(theirs.id)?.installationId).toBe(theirs.id)
    } finally { connections.dispose(theirs.id) }
  })

  test('a paired host and its credential survive an app restart, kept apart', async () => {
    const { storage, secrets, registry } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'Studio Mac', url: 'http://10.0.0.8:51234' }, 'token-a')

    // The token is in the keychain only; plain storage holds how this phone dials the host, never the token.
    expect(storage.getItem('solus.mobile.hostCredentials')).toContain('http://10.0.0.8:51234')
    expect(storage.getItem('solus.mobile.hostCredentials')).not.toContain('token-a')
    expect(secrets.values.get('solus.mobile.hostToken.inst-a')).toBe('token-a')

    const restarted = await restartedRegistry(storage, secrets)
    expect(restarted.hosts().map((host) => host.id)).toEqual(['inst-a'])
    expect(restarted.credential('inst-a')).toBe('token-a')
  })

  test('the hosts this phone kept before plan 033 are deleted, not read', async () => {
    // WHY: plans/033 §2 rule 5. There are no users to migrate; every old pairing ends once.
    const { storage, secrets } = createHostWorld()
    storage.setItem('solus.mobile.hosts.v1', JSON.stringify([{ id: 'old', label: 'Old', routes: [], lastConnected: 1, paired: true }]))
    await secrets.set('solus.mobile.host.old.token', 'old-token')
    const restarted = await restartedRegistry(storage, secrets)
    expect(restarted.hosts()).toEqual([])
    expect(storage.getItem('solus.mobile.hosts.v1')).toBeNull()
  })

  test('pairing a second host keeps the first', async () => {
    const { registry } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    await registry.savePaired({ id: 'inst-b', label: 'B', url: 'http://b:1' }, 'tb')
    expect(registry.hosts().map((host) => host.id)).toEqual(['inst-a', 'inst-b'])
  })

  test('a paired host whose keychain entry is gone is not restored as paired', async () => {
    const { storage, secrets, registry } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    secrets.values.clear()
    const restarted = await restartedRegistry(storage, secrets)
    // The person's list still names it, so it shows, dialed with a grant and not with a token.
    expect(restarted.hosts().map((host) => host.id)).toEqual(['inst-a'])
    expect(restarted.credential('inst-a')).toBe('')
  })

  test('forgetting a host removes its credential and tells every owner of its state', async () => {
    const { storage, secrets, registry } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    const removed: string[] = []
    registry.onHostRemoved((hostId) => removed.push(hostId))
    await registry.forget('inst-a')
    expect(registry.hosts()).toEqual([])
    expect(secrets.values.size).toBe(0)
    expect(storage.getItem('solus.mobile.hostCredentials')).toBeNull()
    expect(removed).toEqual(['inst-a'])
  })

  test('a credential that no list names is forgotten here too (plans/033 §3 Q1)', async () => {
    // WHY: a host forgotten on another device, or a wiped list, leaves this phone as well.
    const { secrets, registry, answerDirectory } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    await answerDirectory([])
    const list = accountList()
    const removed: string[] = []
    registry.onHostRemoved((hostId) => removed.push(hostId))
    // Signing in moves the phone's own hosts to the account's list: nothing is forgotten.
    await registry.useListSource(list.source)
    await registry.refreshList()
    expect(registry.hosts().map((host) => host.id)).toEqual(['inst-a'])
    // Another device forgets it after it saw this phone's listing.
    await registry.refreshList()
    list.held.clear()
    await registry.refreshList()
    expect(registry.hosts()).toEqual([])
    expect(secrets.values.size).toBe(0)
    expect(removed).toEqual(['inst-a'])
  })

  test('cloud sign-out drops directory hosts but keeps a host paired directly', async () => {
    const { registry, answerDirectory } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-cloud', label: 'Mine', hasUserLabel: true, url: 'http://10.0.0.9:51234' }, 'tc')
    await answerDirectory([directoryHost(), directoryHost({ hostId: 'h2', installationId: 'inst-only-cloud', label: 'Only cloud' })])

    const merged = registry.host('inst-cloud')
    expect(merged?.sessionToken).toBe('tc')
    expect(merged?.label).toBe('Mine')
    // The paired address is kept beside the directory's tunnel, and is dialed first.
    expect(merged?.routes.map(sourceAndUrl).sort()).toEqual(['directory https://build.tunnel.solus.sh', 'pairing http://10.0.0.9:51234'])
    expect(dialableRoutes(merged?.routes ?? [], '').map((route) => route.kind)).toEqual(['lan', 'tunnel'])
    expect(registry.host('inst-only-cloud')?.sessionToken).toBe('')

    const removed: string[] = []
    registry.onHostRemoved((hostId) => removed.push(hostId))
    await answerDirectory(null)
    expect(registry.hosts().map((host) => host.id)).toEqual(['inst-cloud'])
    expect(registry.host('inst-cloud')?.uplink).toBeUndefined()
    // Only the directory's routes leave with the account.
    expect(registry.host('inst-cloud')?.routes.map(sourceAndUrl)).toEqual(['pairing http://10.0.0.9:51234'])
    expect(removed).toEqual(['inst-only-cloud'])
  })

  test('every known host a scan finds is dialed on the local network, and keeps that address through directory reads', async () => {
    // WHY: docs/adr/0001-standard-authentication.md §2.2 rule 9 — a registered host
    // that is not linked has no route in the directory. docs/plans/host-routes.md D1:
    // a scan gives every known host it finds a discovery route, paired hosts too,
    // and a directory read replaces only the directory's own routes.
    const { registry, answerDirectory } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-paired', label: 'Paired', url: 'http://10.0.0.9:51234' }, 'tp')
    await answerDirectory([directoryHost({ routes: [] })])
    expect(registry.host('inst-cloud')?.routes).toEqual([])
    const lan = (installationId: string, host: string) => ({ host, port: 7777, name: installationId, installationId, source: 'lan' as const })
    registry.applyNearby([lan('inst-cloud', '192.168.1.20'), lan('inst-paired', '192.168.1.21')])
    expect(registry.host('inst-cloud')?.routes.map(sourceAndUrl)).toEqual(['discovery http://192.168.1.20:7777'])
    // A paired host keeps the address it paired at, beside the one the scan found.
    expect(registry.host('inst-paired')?.routes.map(sourceAndUrl).sort()).toEqual(['discovery http://192.168.1.21:7777', 'pairing http://10.0.0.9:51234'])
    await answerDirectory([directoryHost({ routes: [] })])
    expect(registry.host('inst-cloud')?.routes.map(sourceAndUrl)).toEqual(['discovery http://192.168.1.20:7777'])
  })
})

describe('the person\'s host list on the phone (plans/031 D7, plans/033)', () => {
  test('a pair and a forget here reach the list, and a token never does', async () => {
    const { registry } = createHostWorld()
    await registry.load()
    const list = accountList()
    await registry.useListSource(list.source)
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'secret-token')
    await registry.forget('inst-a')
    expect(list.writes.map((write) => write.split(' ').slice(0, 2).join(' '))).toEqual(['put inst-a', 'remove inst-a'])
    expect(list.writes.join('\n')).not.toContain('secret-token')
  })

  test('signed out, the list is on the phone: a host paired here is listed in device storage', async () => {
    // WHY: plans/033 §2 — a phone has no host of its own, so signed out its list is the `device` source.
    const { storage, registry } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    await flushPromises()
    expect(JSON.parse(storage.getItem('solus.hostList') ?? '[]').map((listing: HostListing) => listing.id)).toEqual(['inst-a'])
    expect(storage.getItem('solus.hostList')).not.toContain('ta"')
  })

  test('a host another device paired shows without a token, beside the phone\'s own, and leaves at sign-out', async () => {
    const { storage, registry } = createHostWorld()
    await registry.load()
    await registry.useListSource(accountList([theirs]).source)
    await registry.savePaired({ id: 'mine', label: 'Mine', url: 'http://mine:1' }, 'tm')
    expect(registry.hosts().map((host) => [host.id, host.sessionToken]).sort()).toEqual([['mine', 'tm'], ['theirs', '']])
    expect(registry.credential('theirs')).toBe('')
    // The list's hosts are held in memory: the phone's own record keeps only its credentials.
    expect(storage.getItem('solus.mobile.hostCredentials')).not.toContain('theirs')
    // Sign-out: the list is read from the phone again, and the phone's own host goes with it.
    await registry.useListSource(deviceHostListSource(storage))
    expect(registry.hosts().map((host) => host.id)).toEqual(['mine'])
  })

  test('the host list shows loading before its first read, and failed while no read succeeds', async () => {
    // WHY: plans/033 §3 Q2 — there is no cached copy, so a screen must tell "not read yet" and "could not read" from "no hosts".
    const { registry } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'mine', label: 'Mine', url: 'http://mine:1' }, 'tm')
    let answer: HostListing[] | null = null
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const reading = registry.useListSource({ ...accountList().source, read: async () => { await gate; return answer } })
    expect(registry.listState()).toBe('loading')
    release()
    await reading
    expect(registry.listState()).toBe('failed')
    // A failed read keeps the hosts this phone can dial with its own credential.
    expect(registry.hosts().map((host) => host.id)).toEqual(['mine'])
    answer = [theirs]
    await registry.refreshList()
    expect(registry.listState()).toBe('ready')
    expect(registry.hosts().map((host) => host.id).sort()).toEqual(['mine', 'theirs'])
  })

  test('a listed host stays through a directory refresh, and forgetting it takes it off the list', async () => {
    // WHY: the directory and the list are separate reads; one never removes the other's hosts.
    const { registry, answerDirectory } = createHostWorld()
    await registry.load()
    const list = accountList([theirs])
    await registry.useListSource(list.source)
    const removed: string[] = []
    registry.onHostRemoved((hostId) => removed.push(hostId))
    await answerDirectory([])
    expect(registry.hosts().map((host) => host.id)).toEqual(['theirs'])
    expect(removed).toEqual([])
    await registry.forget('theirs')
    expect(list.writes).toEqual(['remove theirs'])
    expect(registry.hosts()).toEqual([])
  })

  test('a forget the list does not answer forgets nothing', async () => {
    // WHY: plans/033 §4.1 — the listing leaves first; the credential goes only after it did.
    const { secrets, registry } = createHostWorld()
    await registry.load()
    const list = accountList()
    await registry.useListSource(list.source)
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    list.source.remove = async () => { throw new Error('offline') }
    await expect(registry.forget('inst-a')).rejects.toThrow('offline')
    expect(registry.credential('inst-a')).toBe('ta')
    expect(secrets.values.get('solus.mobile.hostToken.inst-a')).toBe('ta')
  })
})

describe('route control on this device', () => {
  const pairedAt = { id: 'inst-a', label: 'A', url: 'http://10.0.0.8:3000', identityKey: identityKeyFor('inst-a') }
  const NEW_URL = 'https://solus.example.com'

  test('an address that proves the host is saved, stays out of the account listing, and survives a restart', async () => {
    const { storage, secrets, registry, connections } = createHostWorld({ fetch: healthFetch({ [NEW_URL]: 'inst-a' }) })
    await registry.load()
    await registry.savePaired(pairedAt, 'ta')
    expect(await connections.addRoute('inst-a', NEW_URL)).toBeNull()
    expect(listingOf(registry.host('inst-a')!)?.routes.map((route) => route.url)).toEqual([pairedAt.url])
    await connections.moveRoute('inst-a', NEW_URL, -1)
    const restarted = await restartedRegistry(storage, secrets)
    expect(dialableRoutes(restarted.host('inst-a')?.routes ?? [], '', null, { order: restarted.host('inst-a')?.routeOrder }).map((route) => route.url))
      .toEqual([NEW_URL, pairedAt.url])
  })

  test('an address that answers as another host is refused and not saved', async () => {
    const { registry, connections } = createHostWorld({ fetch: healthFetch({ [NEW_URL]: 'inst-other' }) })
    await registry.load()
    await registry.savePaired(pairedAt, 'ta')
    expect(await connections.addRoute('inst-a', NEW_URL)).toBe('another-host')
    expect(registry.host('inst-a')?.routes.map((route) => route.url)).toEqual([pairedAt.url])
  })

  test('a directory read keeps the order, the removals, the token flag, and the identity key', async () => {
    const { registry, answerDirectory } = createHostWorld()
    await registry.load()
    await registry.savePaired({ ...pairedAt, id: 'inst-cloud', url: 'https://box.example.com' }, 'ta')
    await registry.moveRoute('inst-cloud', 'https://box.example.com', 1)
    await answerDirectory([directoryHost()])
    await registry.moveRoute('inst-cloud', 'https://build.tunnel.solus.sh', -1)
    await answerDirectory([directoryHost()])
    expect(registry.host('inst-cloud')).toMatchObject({
      routeOrder: ['https://build.tunnel.solus.sh', 'https://box.example.com'],
      tokenPairedOverHttps: true,
      identityKey: pairedAt.identityKey,
    })
  })

  test('a removed paired route leaves the listing and does not come back from another device', async () => {
    const { registry } = createHostWorld()
    await registry.load()
    const list = accountList()
    await registry.useListSource(list.source)
    await registry.savePaired(pairedAt, 'ta')
    const stale = listingOf(registry.host('inst-a')!)!
    list.writes.length = 0
    await registry.removeRoute('inst-a', pairedAt.url)
    await flushPromises()
    expect(list.writes.map((write) => (JSON.parse(write.slice('put inst-a '.length)) as HostListing).routes.map((route) => route.url))).toEqual([[]])
    // Another device still lists the old address: a pairing route is this phone's own, so it does not return.
    list.held.set('inst-a', stale)
    await registry.refreshList()
    expect(registry.host('inst-a')?.routes.map((route) => route.url)).toEqual([])
  })

  test('a token paired over HTTPS is not dialed on a learned plain http route', async () => {
    const { registry, connections, transports } = createHostWorld({ fetch: healthFetch({ 'https://box.example.com': 'inst-a', 'http://192.168.1.20:3000': 'inst-a' }) })
    await registry.load()
    await registry.savePaired({ ...pairedAt, url: 'https://box.example.com' }, 'ta')
    registry.applyAdvertised('inst-a', { routes: [{ kind: 'lan', url: 'http://192.168.1.20:3000' }], identityKey: identityKeyFor('inst-a') })
    connections.connection('inst-a')
    await flushPromises()
    expect(transports[0]?.serverUrl).toBe('https://box.example.com')
  })

  test('a host found on the tailnet by a scan is a tailnet route, not a VPN guess', async () => {
    const { registry } = createHostWorld()
    await registry.load()
    await registry.savePaired(pairedAt, 'ta')
    registry.applyNearby([{ host: '100.64.0.2', port: 3000, name: 'A', installationId: 'inst-a', source: 'tailnet' }])
    expect(registry.host('inst-a')?.routes.find((route) => route.source === 'discovery')?.kind).toBe('tailnet')
  })
})

describe('native host connections', () => {
  test('one transport and supervisor per host, however often it is asked for', async () => {
    const { registry, connections, transports } = createHostWorld({ fetch: healthFetch({ 'http://a:1': 'inst-a' }) })
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1', identityKey: identityKeyFor('inst-a') }, 'ta')
    const first = connections.connection('inst-a')
    const second = connections.connection('inst-a')
    expect(first).toBe(second)
    expect(transports).toHaveLength(1)
    // The dial goes out once the host has proved itself on its http route.
    await transports[0]!.whenDialed(1)
    expect(transports[0]?.dials).toBe(1)
    expect(transports[0]?.sessionToken).toBe('ta')
  })

  test('a native reconnect waits for the preferred route before sending its credential', async () => {
    const preferred = 'https://preferred.example.com'
    const fallback = 'https://fallback.example.com'
    const reply = Promise.withResolvers<void>()
    const answer = healthFetch({ [preferred]: 'inst-a', [fallback]: 'inst-a' })
    let delayPreferred = false
    let fallbackChecks = 0
    const { registry, connections, transports } = createHostWorld({
      preferSavedRouteOrder: true,
      fetch: (async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (url.startsWith(fallback + '/')) fallbackChecks++
        if (delayPreferred && url.startsWith(preferred + '/')) await reply.promise
        return answer(input, init)
      }) as typeof fetch,
    })
    await registry.load()
    const identityKey = identityKeyFor('inst-a')
    await registry.savePaired({ id: 'inst-a', label: 'A', url: preferred, identityKey }, 'ta')
    registry.applyAdvertised('inst-a', { routes: [{ kind: 'public', url: fallback }], identityKey })
    connections.connection('inst-a')
    const transport = transports[0]!
    await transport.whenDialed(1)
    expect(transport.serverUrl).toBe(preferred)
    await transport.accept()

    delayPreferred = true
    const firstChecks = fallbackChecks
    transport.fail('dropped')
    connections.retry('inst-a')
    await flushPromises()
    expect(transport.dials).toBe(1)
    expect(fallbackChecks).toBeGreaterThan(firstChecks)
    reply.resolve()
    await transport.whenDialed(2)
    expect(transport.serverUrl).toBe(preferred)
    expect(transport.sessionToken).toBe('ta')
    connections.disposeAll()
  })

  test('a host that answers with another installation id is blocked, not used', async () => {
    // An https route needs no proof before the dial, so the check after it is what blocks the host.
    const { registry, connections, transports } = createHostWorld({ fetch: healthFetch({ 'https://a:1': 'someone-else' }) })
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'https://a:1' }, 'ta')
    const connection = connections.connection('inst-a')
    await transports[0]?.accept()
    expect(connection?.state.readiness).toBe('refused')
    expect(connection?.state.refusedReason).toBe('identity-mismatch')
  })

  test('a managed host is accepted although its server reports its own installation id', async () => {
    const url = 'https://bills.solus.sh'
    const { registry, answerDirectory, connections, transports } = createHostWorld({ fetch: healthFetch({ [url]: 'a37b55ff' }) })
    await registry.load()
    await answerDirectory([directoryHost({
      installationId: 'managed:bills', kind: 'cloud', hasManagedCompute: true, managedState: 'ready',
      routes: [{ kind: 'tunnel', url }],
    })])
    const connection = connections.connection('managed:bills')
    await transports[0]?.accept()
    expect(connection?.state.refusedReason).toBeNull()
    expect(connection?.state.readiness).toBe('ready')
  })

  test('a managed host never probes a saved or newly advertised cloud network address', async () => {
    const url = 'https://managed.solus.test'
    const internal: HostRoute = { kind: 'lan', url: 'http://10.0.0.1:3000', source: 'host' }
    const requested: string[] = []
    const health = healthFetch({ [url]: 'managed:test' })
    const { registry, answerDirectory, connections, transports, timers } = createHostWorld({
      fetch: ((input: string | URL | Request, init?: RequestInit) => {
        requested.push(String(input))
        return health(input, init)
      }) as typeof fetch,
    })
    await registry.load()
    await answerDirectory([directoryHost({
      installationId: 'managed:test', kind: 'cloud', hasManagedCompute: true, managedState: 'ready',
      routes: [internal, { kind: 'tunnel', url }],
    })])
    const connection = connections.connection('managed:test')
    expect(transports[0]?.serverUrl).toBe(url)
    await transports[0]?.accept()
    expect(connection?.state.readiness).toBe('ready')
    registry.applyAdvertised('managed:test', { routes: [internal], identityKey: identityKeyFor('managed:test') })
    timers.runAll()
    connections.suspend(0)
    connections.resume(60_000)
    await flushPromises()
    expect(requested.length).toBeGreaterThan(0)
    expect(requested.every((request) => request.startsWith(url))).toBe(true)
    expect(transports[0]?.serverUrl).toBe(url)
    connections.disposeAll()
  })

  test('a matching host is accepted and the system it reports is kept', async () => {
    const { registry, connections, transports } = createHostWorld({ fetch: healthFetch({ 'http://a:1': 'inst-a' }) })
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'a:1', url: 'http://a:1', identityKey: identityKeyFor('inst-a') }, 'ta')
    const connection = connections.connection('inst-a')
    await flushPromises()
    let accepted = 0
    connection?.onAccepted(() => { accepted += 1 })
    await transports[0]?.accept()
    expect(connection?.state.readiness).toBe('ready')
    expect(accepted).toBe(1)
    // The label stays the person's list's: a pairing already took the name the host reported.
    expect(registry.host('inst-a')).toMatchObject({ label: 'a:1', os: 'macos' })
  })

  test('an expired credential blocks the host; retry builds a fresh transport', async () => {
    const { registry, connections, transports } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    connections.connection('inst-a')
    transports[0]?.fail('auth-blocked')
    expect(connections.readiness('inst-a')).toMatchObject({ readiness: 'refused', refusedReason: 'auth' })
    connections.retry('inst-a')
    expect(transports[0]?.destroyed).toBe(true)
    expect(transports).toHaveLength(2)
  })

  test('a cloud host passes a refused token back to the account, and every dial goes through route choice', async () => {
    // WHY (simplify-auth-and-sync §4.4): one route policy. A failed dial is not
    // re-aimed round-robin; the next dial asks every route again, in parallel.
    const { registry, answerDirectory, connections, transports, timers, grantOptions } = createHostWorld()
    await registry.load()
    await answerDirectory([directoryHost({
      routes: [{ kind: 'lan', url: 'http://10.0.0.20:51234' }, { kind: 'tunnel', url: 'https://build.tunnel.solus.sh' }],
    })])
    connections.connection('inst-cloud')
    const transport = transports[0]
    expect(transport?.sessionToken).toBe('')
    expect(await transport?.options.grants?.acquire()).toBe('grant-for-inst-cloud')
    expect(await transport?.options.grants?.acquire({ refused: 'grant-old' })).toBe('grant-for-inst-cloud')
    expect(grantOptions).toEqual([undefined, { refused: 'grant-old' }])
    expect(transport?.serverUrl).toBe('http://10.0.0.20:51234')
    await flushRouteChecks()
    expect(transport?.dials).toBe(1)
    // No route proved the host, so the dial starts from the first route it may try
    // unproven, not from the http route that failed (docs/plans/tailscale-support.md D12).
    expect(transport?.serverUrl).toBe('https://build.tunnel.solus.sh')
    transport?.fail('dial-failed')
    timers.runAll()
    await flushRouteChecks()
    expect(transport?.dials).toBe(2)
  })

  test('a phone away from the host network dials the tunnel first, and returns to the network on wake', async () => {
    // WHY: a dead local address used to cost a ticket timeout on every dial, and a
    // phone that fell back to the tunnel stayed there until that socket dropped.
    const answering: Record<string, string> = { 'https://build.tunnel.solus.sh': 'inst-cloud' }
    // Over its first connection through the tunnel, the host gives its identity key, so its LAN route can prove it later.
    const advertised = { routes: [], identityKey: identityKeyFor('inst-cloud') }
    const { registry, answerDirectory, connections, transports } = createHostWorld({ fetch: healthFetch(answering), api: () => new FakeApi().on('connectionsGetServerInfo', () => advertised) })
    await registry.load()
    await answerDirectory([directoryHost({
      routes: [{ kind: 'lan', url: 'http://10.0.0.20:51234' }, { kind: 'tunnel', url: 'https://build.tunnel.solus.sh' }],
    })])
    connections.connection('inst-cloud')
    const transport = transports[0]
    await flushRouteChecks()
    expect(transport?.serverUrl).toBe('https://build.tunnel.solus.sh')
    expect(transport?.dials).toBe(1)
    await transport?.accept()
    expect(connections.state('inst-cloud')?.readiness).toBe('ready')
    await flushRouteChecks()
    expect(registry.host('inst-cloud')?.identityKey).toBe(advertised.identityKey)

    answering['http://10.0.0.20:51234'] = 'inst-cloud'
    connections.wake('activation')
    await flushRouteChecks()
    expect(transport?.serverUrl).toBe('http://10.0.0.20:51234')
    expect(transport?.dials).toBe(2)
  })

  test('a cloud host dial names its organization at the ticket; a paired host dial names none', async () => {
    const { registry, answerDirectory, connections, transports } = createHostWorld()
    await registry.load()
    await answerDirectory([directoryHost({ organizationIds: ['org-1'] })])
    await registry.savePaired({ id: 'inst-a', label: 'Studio Mac', url: 'http://10.0.0.8:51234' }, 'token-a')
    connections.connection('inst-cloud')
    connections.connection('inst-a')
    const [cloud, paired] = transports
    // An access token lists every organization that reaches the host; the dial picks one (ADR 0001 §6.4).
    expect(cloud?.options.dialOrganizationId?.()).toBe('org-1')
    // A paired host's dial presents the phone's session token ahead of any grant, so it names no organization (ws-dial-organization.test.ts).
    expect(paired?.sessionToken).toBe('token-a')
    expect(cloud?.sessionToken).toBe('')
  })

  test('a managed host whose compute is not ready is not dialed', async () => {
    // WHY: a stopped host is not "offline": the way out is Start, not Retry.
    const { registry, answerDirectory, connections, transports } = createHostWorld()
    await registry.load()
    await answerDirectory([directoryHost({ kind: 'cloud', hasManagedCompute: true, managedState: 'stopped' })])
    expect(connections.connection('inst-cloud')).toBeNull()
    expect(connections.readiness('inst-cloud')).toMatchObject({ readiness: 'unreachable', unreachableReason: 'not-running' })
    expect(transports).toHaveLength(0)
  })

  test('a managed host Solus Cloud is starting is checking, so screens wait for it', async () => {
    const { registry, answerDirectory, connections, transports } = createHostWorld()
    await registry.load()
    await answerDirectory([directoryHost({ kind: 'cloud', hasManagedCompute: true, managedState: 'starting' })])
    expect(connections.connection('inst-cloud')).toBeNull()
    expect(connections.readiness('inst-cloud').readiness).toBe('checking')
    expect(transports).toHaveLength(0)
  })

  test('a host with no route this phone can dial has no address, and is not dialed', async () => {
    const { registry, answerDirectory, connections, transports } = createHostWorld()
    await registry.load()
    await answerDirectory([directoryHost({ routes: [] })])
    expect(connections.connection('inst-cloud')).toBeNull()
    expect(connections.readiness('inst-cloud')).toMatchObject({ readiness: 'unreachable', unreachableReason: 'no-address' })
    expect(transports).toHaveLength(0)
  })

  test('a host down past the grace is unreachable because it did not answer', async () => {
    // WHY: time is the only rule (docs/plans/host-readiness.md). Inside the
    // grace the host is still checking, so screens wait; after it they fail.
    const { registry, connections, transports, timers } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    connections.connection('inst-a')
    transports[0]?.fail('dial-failed')
    expect(connections.readiness('inst-a').readiness).toBe('checking')
    timers.runAll()
    expect(connections.readiness('inst-a')).toMatchObject({ readiness: 'unreachable', unreachableReason: 'no-answer', refusedReason: null })
  })

  test('forgetting a host disposes its connection', async () => {
    const { registry, connections, transports } = createHostWorld()
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1' }, 'ta')
    connections.connection('inst-a')
    await registry.forget('inst-a')
    expect(transports[0]?.destroyed).toBe(true)
    expect(connections.state('inst-a')).toBeNull()
    // A screen still open on the forgotten host says it was removed, not that it connects.
    expect(connections.readiness('inst-a').readiness).toBe('gone')
  })

  test('a long suspension resumes every host now; a short one only pulls a due dial forward', async () => {
    const { registry, connections, transports, timers } = createHostWorld({ fetch: healthFetch({ 'http://a:1': 'inst-a' }) })
    await registry.load()
    await registry.savePaired({ id: 'inst-a', label: 'A', url: 'http://a:1', identityKey: identityKeyFor('inst-a') }, 'ta')
    connections.connection('inst-a')
    await transports[0]!.whenDialed(1)
    transports[0]?.fail('dial-failed')
    // The grace and the next dial.
    expect(timers.pending.size).toBe(2)
    connections.suspend(0)
    connections.resume(60_000)
    // The host proves itself on its http route again before the dial goes out.
    await transports[0]!.whenDialed(2)
    expect(transports[0]?.dials).toBe(2)
    // The due dial ran now; only the grace, started again, waits.
    expect(timers.pending.size).toBe(1)
    await flushPromises()
  })
})

describe('pairing input', () => {
  test('a pairing link carries the address and the token', () => {
    expect(decodePairInput('http://10.0.0.8:51234/pair#token=abc')).toEqual({ kind: 'link', url: 'http://10.0.0.8:51234', pairToken: 'abc' })
  })

  test('a pasted link can fill separate fields, then accept a corrected code', () => {
    const input = decodePairInput('https://studio.example.com/pair#token=old-code')
    expect(input.kind).toBe('link')
    if (input.kind !== 'link') throw new Error('Expected a pairing link')
    expect(input.url).not.toContain('token')
    expect(decodePairInput(input.url, ' new-code ')).toEqual({ kind: 'address', url: 'https://studio.example.com', pairToken: 'new-code' })
  })

  test('a bare address assumes the Solus port and takes the typed code', () => {
    expect(decodePairInput('10.0.0.8', ' ABC123 ')).toEqual({ kind: 'address', url: 'http://10.0.0.8:3000', pairToken: 'ABC123' })
  })

  test('a scanned code must be a pairing link', () => {
    expect(decodeScannedCode('http://10.0.0.8:51234').kind).toBe('invalid')
    expect(decodeScannedCode('otpauth://totp/x').kind).toBe('invalid')
    expect(decodeScannedCode('http://h:1/pair#token=t').kind).toBe('link')
  })

  test('the target is shown from its health answer before pairing', async () => {
    const result = await previewHost(healthFetch({ 'http://h:1': 'inst-h' }), 'http://h:1')
    expect(result).toEqual({ kind: 'found', preview: { url: 'http://h:1', host: 'h:1', name: 'Studio Mac', installationId: 'inst-h', os: 'macos', trusted: false } })
    expect((await previewHost(healthFetch({}), 'http://gone:1')).kind).toBe('unreachable')
  })

  // A host that trusts its local network lets this phone join without a code;
  // the preview is how the pairing screen knows not to ask for one.
  test('a host that does not require auth from this device is trusted', async () => {
    const trustingFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: true, installationId: 'inst-h', name: 'Studio Mac', requireAuth: false }))
    const result = await previewHost(trustingFetch, 'http://h:1')
    expect(result.kind === 'found' && result.preview.trusted).toBe(true)
  })

  test('an expired code says so', () => {
    expect(pairFailureMessage(new Error('Invalid or expired pair token'))).toContain('expired')
  })
})

function sourceAndUrl(route: HostRoute): string {
  return `${route.source} ${route.url}`
}

/** Lets the parallel route checks before a dial settle. */
function flushRouteChecks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
