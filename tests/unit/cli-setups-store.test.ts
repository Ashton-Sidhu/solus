import { describe, expect, mock, test } from 'bun:test'
import type { AtlassianCliSetup, AtlassianCliSetupRequest, AtlassianCliSite } from '@solus/contracts/atlassian-cli'
import { ATLASSIAN_CLI_SERVER_ADDRESS } from '@solus/contracts/atlassian-cli'
import type { Integration } from '@solus/contracts/integration-types'
import { singleHostServerConnections } from './helpers/server-connections-mock'

const connections = singleHostServerConnections()
mock.module('@solus/client-core/server-connections', () => ({ serverConnections: connections }))
const { CliSetupsStore } = await import('@solus/workspace-ui/contexts/mcp/cli-setups.svelte')
const { mcpStore } = await import('@solus/workspace-ui/contexts/mcp')

// docs/plans/atlassian-cli-server.md §13 and §15 on desktop and web: the host
// owns the setup, and a client shows the newest record it has. The page of a
// sign-in code opens by itself only as the direct result of the person's
// click, never after a download. A token is passed through and not kept.

const ACME: AtlassianCliSite = { name: 'Acme', url: 'https://acme.atlassian.net', cloudId: 'cloud-acme' }
const SUPPORT: AtlassianCliSite = { name: 'Acme Support', url: 'https://acme-support.atlassian.net', cloudId: 'cloud-support' }
const INSTALLED = { state: 'done', version: '1.4.8' } as const
const SIGNED_IN = { state: 'done', method: 'oauth', account: 'ada@acme.com' } as const
const CODE = { state: 'code', userCode: '7KQ2-M4XD', verificationUrl: 'https://id.atlassian.com/device?code=7KQ2-M4XD', expiresAt: '2026-12-01T10:05:00Z' } as const
const TOKEN = 'ATATT3xFfGF0_secret_token_never_kept'
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A host that keeps one setup record, as `AtlassianCliSetups` does: each change grows the revision. */
function fakeHost(serverId: string, start: Partial<AtlassianCliSetup> = {}) {
  const requests: AtlassianCliSetupRequest[] = []
  const host = {
    setup: { install: { state: 'waiting' }, signIn: { state: 'waiting' }, site: { state: 'waiting' }, rovoCommands: false, revision: 1, ...start } as AtlassianCliSetup,
    requests,
    /** What an action does to the record before the host answers. */
    on: {} as { [action in AtlassianCliSetupRequest['action']]?: (request: AtlassianCliSetupRequest) => Partial<AtlassianCliSetup> | void },
    actions: () => requests.map((request) => request.action),
    /** A change on the host that reaches the client as an event. */
    change(next: Partial<AtlassianCliSetup>) {
      host.setup = { ...host.setup, ...next, revision: host.setup.revision + 1 }
      connections.emit(serverId, 'integration.cliSetupChanged', { setup: host.setup })
    },
  }
  connections.registerHost(serverId, {
    integrationCliSetup: async (request: AtlassianCliSetupRequest) => {
      requests.push(request)
      const next = host.on[request.action]?.(request)
      if (next) host.setup = { ...host.setup, ...next, revision: host.setup.revision + 1 }
      return host.setup
    },
  })
  return host
}

function newStore() {
  const opened: string[] = []
  const store = new CliSetupsStore(async (url) => { opened.push(url) })
  return { store, opened }
}

describe('the setup record of a host', () => {
  test('a surface that opens reads the record, and the copy with the highest revision stays', async () => {
    const host = fakeHost('revisions', { install: INSTALLED, revision: 5 })
    const { store } = newStore()
    const stop = store.watch('revisions', 'atlassian')
    expect(store.states.get('revisions')).toMatchObject({ setup: null, status: 'loading' })
    await flush()
    expect(host.requests).toEqual([{ id: 'atlassian', action: 'read' }])
    expect(store.states.get('revisions')).toMatchObject({ status: 'loaded', setup: { revision: 5 } })

    // An event that the host sent before a newer one arrives late: it is dropped.
    connections.emit('revisions', 'integration.cliSetupChanged', { setup: { ...host.setup, signIn: { state: 'starting' }, revision: 4 } })
    expect(store.states.get('revisions')?.setup?.signIn.state).toBe('waiting')
    host.change({ signIn: { state: 'starting' } })
    expect(store.states.get('revisions')?.setup).toMatchObject({ revision: 6, signIn: { state: 'starting' } })
    stop()

    // No event is followed while no surface watches.
    host.change({ signIn: CODE })
    expect(store.states.get('revisions')?.setup?.revision).toBe(6)
  })

  test('after a reconnect the record is read again, also from a host that started again and counts from zero', async () => {
    const host = fakeHost('restart', { install: INSTALLED, signIn: CODE, revision: 40 })
    const { store } = newStore()
    const stop = store.watch('restart', 'atlassian')
    await flush()
    expect(store.states.get('restart')?.setup?.signIn.state).toBe('code')

    connections.emitReadiness('restart', 'reconnecting')
    // The new process has no sign-in in progress, and its revisions start again.
    host.setup = { ...host.setup, signIn: { state: 'waiting' }, revision: 1 }
    connections.emitReadiness('restart', 'ready')
    await flush()
    expect(host.actions()).toEqual(['read', 'read'])
    expect(store.states.get('restart')?.setup).toMatchObject({ revision: 1, signIn: { state: 'waiting' } })
    // From there the order of the new process holds.
    host.change({ signIn: { state: 'starting' } })
    expect(store.states.get('restart')?.setup?.revision).toBe(2)
    stop()
  })

  test('a host that does not answer the read says so, and Retry reads again', async () => {
    let fails = true
    const requests: string[] = []
    connections.registerHost('unread', {
      integrationCliSetup: async (request: AtlassianCliSetupRequest) => {
        requests.push(request.action)
        if (fails) throw new Error('The host is busy.')
        return { install: INSTALLED, signIn: { state: 'waiting' }, site: { state: 'waiting' }, rovoCommands: false, revision: 1 } satisfies AtlassianCliSetup
      },
    })
    const { store } = newStore()
    const stop = store.watch('unread', 'atlassian')
    await flush()
    expect(store.states.get('unread')).toMatchObject({ status: 'error', setup: null })
    fails = false
    await store.reload('unread')
    expect(store.states.get('unread')).toMatchObject({ status: 'loaded', setup: { revision: 1 } })
    stop()
  })
})

describe('who opens the browser', () => {
  test('with the CLI on the host already, the sign-in follows the click and the page of its code opens one time', async () => {
    const host = fakeHost('direct', { install: INSTALLED })
    host.on['sign-in'] = () => ({ signIn: { state: 'starting' } })
    const { store, opened } = newStore()
    const stop = store.drive('direct', 'atlassian')
    await flush()

    await store.start('direct', 'atlassian')
    expect(host.actions()).toEqual(['read', 'install', 'sign-in'])
    expect(opened).toEqual([])
    host.change({ signIn: CODE })
    expect(opened).toEqual([CODE.verificationUrl])
    expect(store.states.get('direct')?.openedCode).toBe(CODE.userCode)
    // The same code in a later record, such as with the install's last update, opens nothing more.
    host.change({ rovoCommands: false })
    expect(opened).toEqual([CODE.verificationUrl])
    stop()
  })

  test('after a download, the open dialog starts the sign-in and takes no focus: the person opens the page', async () => {
    const host = fakeHost('download')
    host.on.install = () => ({ install: { state: 'downloading', receivedBytes: 0, totalBytes: null } })
    host.on['sign-in'] = () => ({ signIn: { state: 'starting' } })
    const { store, opened } = newStore()
    const stop = store.drive('download', 'atlassian')
    await flush()

    await store.start('download', 'atlassian')
    expect(host.actions()).toEqual(['read', 'install'])
    host.change({ install: { state: 'downloading', receivedBytes: 44_000_000, totalBytes: 112_000_000 } })
    host.change({ install: { state: 'checking' } })
    expect(host.actions()).toEqual(['read', 'install'])
    host.change({ install: INSTALLED })
    await flush()
    expect(host.actions()).toEqual(['read', 'install', 'sign-in'])
    host.change({ signIn: CODE })
    expect(opened).toEqual([])
    expect(store.states.get('download')?.openedCode).toBeNull()

    // "Open Atlassian" is the person's own click.
    await store.openCodePage('download')
    expect(opened).toEqual([CODE.verificationUrl])
    expect(store.states.get('download')?.openedCode).toBe(CODE.userCode)
    stop()
  })

  test('with no dialog open, an install that ends starts no sign-in: the step waits for the person', async () => {
    const host = fakeHost('closed', { install: { state: 'downloading', receivedBytes: 0, totalBytes: null } })
    const { store } = newStore()
    const stop = store.watch('closed', 'atlassian')
    await flush()
    host.change({ install: INSTALLED })
    await flush()
    expect(host.actions()).toEqual(['read'])
    stop()
  })

  test('"New code" is a click: the page of the new code opens, and a record from before the answer does not cancel that', async () => {
    const host = fakeHost('new-code', { install: INSTALLED, signIn: { state: 'failed', reason: 'expired', message: 'The code expired before Atlassian got an approval.' } })
    const { store, opened } = newStore()
    const stop = store.watch('new-code', 'atlassian')
    await flush()
    host.on['sign-in'] = () => {
      // The host changes the site step first, so one record still has the old sign-in.
      host.change({ site: { state: 'waiting' } })
      return { signIn: { state: 'starting' } }
    }
    await store.signIn('new-code', 'atlassian')
    host.change({ signIn: { ...CODE, userCode: 'NEW1-CODE' } })
    expect(opened).toEqual([CODE.verificationUrl])
    expect(store.states.get('new-code')?.openedCode).toBe('NEW1-CODE')
    stop()
  })

  test('a sign-in that the host refuses to start says why, and is not asked again and again', async () => {
    const host = fakeHost('refused', { install: { state: 'downloading', receivedBytes: 0, totalBytes: null } })
    host.on['sign-in'] = () => { throw new Error('The CLI did not start.') }
    const { store } = newStore()
    const stop = store.drive('refused', 'atlassian')
    await flush()
    host.change({ install: INSTALLED })
    await flush()
    expect(store.states.get('refused')).toMatchObject({ error: 'The CLI did not start.', pending: null })
    host.change({ rovoCommands: false })
    await flush()
    expect(host.actions()).toEqual(['read', 'sign-in'])
    stop()
  })
})

describe('the commands of a setup', () => {
  test('an API token goes to the host in one call and stays nowhere in the store, accepted or refused', async () => {
    const host = fakeHost('token', { install: INSTALLED })
    host.on['api-token'] = () => { throw new Error('Atlassian did not accept this email, token, and site.') }
    const { store } = newStore()
    const stop = store.watch('token', 'atlassian')
    await flush()
    const input = { email: 'ada@acme.com', token: TOKEN, site: 'acme.atlassian.net' }

    expect(await store.submitApiToken('token', 'atlassian', input)).toBe(false)
    expect(store.states.get('token')?.error).toBe('Atlassian did not accept this email, token, and site.')
    expect(JSON.stringify(store.states.get('token'))).not.toContain(TOKEN)

    host.on['api-token'] = () => ({ signIn: { state: 'done', method: 'apiToken', account: 'ada@acme.com' }, site: { state: 'done', site: ACME, sites: [ACME] } })
    expect(await store.submitApiToken('token', 'atlassian', input)).toBe(true)
    expect(host.requests.at(-1)).toEqual({ id: 'atlassian', action: 'api-token', ...input })
    expect(store.states.get('token')).toMatchObject({ error: '', setup: { signIn: { method: 'apiToken' } } })
    expect(JSON.stringify(store.states.get('token'))).not.toContain(TOKEN)
    stop()
  })

  test('the list of sites stays after the pick, for "Change site", and goes with the sign-in', async () => {
    const host = fakeHost('sites', { install: INSTALLED, signIn: SIGNED_IN, site: { state: 'choosing', sites: [ACME, SUPPORT] } })
    host.on['choose-site'] = (request) => ({ site: { state: 'done', site: request.action === 'choose-site' && request.cloudId === SUPPORT.cloudId ? SUPPORT : ACME, sites: [ACME, SUPPORT] } })
    const { store } = newStore()
    const stop = store.watch('sites', 'atlassian')
    await flush()
    expect(await store.chooseSite('sites', 'atlassian', SUPPORT.cloudId)).toBe(true)
    expect(host.requests.at(-1)).toEqual({ id: 'atlassian', action: 'choose-site', cloudId: SUPPORT.cloudId })
    expect(store.states.get('sites')).toMatchObject({ setup: { site: { state: 'done', site: SUPPORT, sites: [ACME, SUPPORT] } }, sites: [ACME, SUPPORT] })
    // Sign out on the host: the sites of the account are no longer this person's to pick.
    host.change({ signIn: { state: 'waiting' }, site: { state: 'waiting' } })
    expect(store.states.get('sites')?.sites).toEqual([])
    stop()
  })

  test('a surface that closes ends a sign-in that runs, and leaves a download to the host', async () => {
    const host = fakeHost('close', { install: { state: 'downloading', receivedBytes: 0, totalBytes: null } })
    host.on.cancel = () => ({ signIn: { state: 'failed', reason: 'cancelled', message: 'The sign-in was cancelled.' } })
    const { store } = newStore()
    const stop = store.watch('close', 'atlassian')
    await flush()
    await store.cancelSignIn('close', 'atlassian')
    expect(host.actions()).toEqual(['read'])

    host.change({ install: INSTALLED, signIn: CODE })
    // Another integration of the host is not this setup.
    await store.cancelSignIn('close', 'github')
    expect(host.actions()).toEqual(['read'])
    await store.cancelSignIn('close', 'atlassian')
    expect(host.actions()).toEqual(['read', 'cancel'])
    expect(store.states.get('close')?.setup?.signIn).toMatchObject({ state: 'failed', reason: 'cancelled' })
    stop()
  })

  test('Rovo commands are a request to the host, and the switch shows the host\'s answer', async () => {
    const host = fakeHost('rovo', { install: INSTALLED, signIn: SIGNED_IN, site: { state: 'done', site: ACME, sites: [ACME] } })
    host.on['rovo-commands'] = (request) => ({ rovoCommands: request.action === 'rovo-commands' && request.enabled })
    const { store } = newStore()
    const stop = store.watch('rovo', 'atlassian')
    await flush()
    expect(store.states.get('rovo')?.setup?.rovoCommands).toBe(false)
    await store.setRovoCommands('rovo', 'atlassian', true)
    expect(host.requests.at(-1)).toEqual({ id: 'atlassian', action: 'rovo-commands', enabled: true })
    expect(store.states.get('rovo')?.setup?.rovoCommands).toBe(true)
    stop()
  })
})

describe('Connect on a server that runs the CLI', () => {
  const cliServer: Integration = {
    id: 'atlassian', organizationId: 'local', ownerKey: 'local:test', kind: 'solus', slug: 'atlassian-cli', name: 'Atlassian', url: ATLASSIAN_CLI_SERVER_ADDRESS,
    auth: { kind: 'cli' }, disabledTools: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  }

  test('opens the setup, not a sign-in flow: for a record the client has, and for the host\'s answer `cli`', async () => {
    const setupRequests: string[] = []
    let connectStarts = 0
    let listed: Integration[] = [cliServer]
    connections.registerHost('card', {
      integrationList: async () => listed,
      integrationConnectionList: async () => [],
      integrationConnectStart: async ({ id }: { id: string }) => { connectStarts++; return { kind: 'cli', integrationId: id } },
      integrationCliSetup: async (request: AtlassianCliSetupRequest) => {
        setupRequests.push(request.action)
        return { install: { state: 'downloading', receivedBytes: 0, totalBytes: null }, signIn: { state: 'waiting' }, site: { state: 'waiting' }, rovoCommands: false, revision: setupRequests.length } satisfies AtlassianCliSetup
      },
    })
    await mcpStore.integrations.load('card')
    await flush()

    await mcpStore.integrations.connect('card', 'atlassian')
    await flush()
    expect(connectStarts).toBe(0)
    expect(setupRequests).toEqual(['install'])
    expect(mcpStore.integrations.connectFlow('card', 'atlassian')).toBeNull()
    expect(mcpStore.cliSetups.states.get('card')?.setup?.install.state).toBe('downloading')

    // The client does not have the record yet: the host's answer says what the server is.
    listed = []
    await mcpStore.integrations.load('card')
    await mcpStore.integrations.connect('card', 'atlassian')
    await flush()
    expect(connectStarts).toBe(1)
    expect(setupRequests).toEqual(['install', 'install'])
    expect(mcpStore.integrations.connectFlow('card', 'atlassian')).toBeNull()
  })
})
