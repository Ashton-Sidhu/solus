import { describe, expect, test } from 'bun:test'
import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import type { ForwardedHost, SshAddProgress, SshAddRequest, SshAddResult } from '@solus/contracts/remote-machines'
import { ForwardedHosts, forwardedHostRow, forwardedRemoveChoice, type ForwardedHostsConnection } from '../../apps/mobile/solus-core/features/hosts/forwarded-hosts'
import { runSshAdd, sshAddFormIssue, sshAddOutcome, sshPasswordIssue, sshRunnerChoices, type SshAddForm } from '../../apps/mobile/solus-core/features/hosts/lib/ssh-add'

// A phone cannot run SSH: it asks a connected host to (docs/plans/host-routes.md D6).
// A machine linked to the account is reachable from the phone; a forwarded one only
// from the host that holds the forward (D7), and a linked host's failed forward is
// not an error while the tunnel works (D9).

function forwarded(overrides: Partial<ForwardedHost> = {}): ForwardedHost {
  return {
    installationId: 'inst-box',
    label: 'box',
    sshTarget: 'me@box',
    route: { kind: 'forwarded', url: 'http://127.0.0.1:5123', viaHostId: 'inst-mac' },
    identityKey: 'key-box',
    state: 'open',
    startedBySolus: true,
    ...overrides,
  }
}

/** Event fan-out for one fake host connection. */
class FakeEvents {
  private readonly listeners = new Map<HostEventName, Set<(payload: never) => void>>()
  subscribe<K extends HostEventName>(type: K, listener: (payload: HostEventMap[K]) => void): () => void {
    const set = this.listeners.get(type) ?? new Set()
    this.listeners.set(type, set)
    set.add(listener as (payload: never) => void)
    return () => { set.delete(listener as (payload: never) => void) }
  }
  emit<K extends HostEventName>(type: K, payload: HostEventMap[K]): void {
    for (const listener of this.listeners.get(type) ?? []) (listener as (payload: HostEventMap[K]) => void)(payload)
  }
  count(type: HostEventName): number {
    return this.listeners.get(type)?.size ?? 0
  }
}

const FORM: SshAddForm = { runnerHostId: 'inst-mac', sshTarget: ' me@box ', identityFile: '', authSecret: 'pw' }

describe('the host that runs SSH for the phone', () => {
  const hosts = [
    { hostId: 'old', label: 'Old', lastConnected: 1 },
    { hostId: 'new', label: 'New', lastConnected: 3 },
    { hostId: 'off', label: 'Off', lastConnected: 9 },
  ]
  const canRun = (hostId: string) => hostId !== 'off'

  test('only a connected host that allows local reach runs it; the last connected is the default', () => {
    expect(sshRunnerChoices(hosts, canRun).map((host) => host.hostId)).toEqual(['new', 'old'])
  })

  test('the host whose details opened the flow is the default when it can run SSH', () => {
    expect(sshRunnerChoices(hosts, canRun, 'old')[0]!.hostId).toBe('old')
    expect(sshRunnerChoices(hosts, canRun, 'off')[0]!.hostId).toBe('new')
  })

  test('the form needs a runner and a target', () => {
    expect(sshAddFormIssue({ ...FORM, runnerHostId: null })).toContain('Connect a computer')
    expect(sshAddFormIssue({ ...FORM, sshTarget: '  ' })).toContain('SSH target')
    expect(sshAddFormIssue(FORM)).toBeNull()
  })
})

describe('one add over SSH', () => {
  function runner(answer: (request: SshAddRequest, events: FakeEvents) => SshAddResult) {
    const events = new FakeEvents()
    const requests: SshAddRequest[] = []
    const connection = {
      events,
      api: {
        hostsAddOverSsh: async (request: SshAddRequest) => {
          requests.push(request)
          return answer(request, events)
        },
      },
    }
    return { connection, events, requests }
  }

  test('an SSH add sends the password; progress of other adds is not shown', async () => {
    const { connection, events, requests } = runner((request, events) => {
      events.emit('host.sshProgress', { requestId: 'other', step: 'connect', message: 'not ours' })
      events.emit('host.sshProgress', { requestId: request.requestId, step: 'install', message: 'Installing' })
      return { status: 'forwarded', host: forwarded(), sessionToken: 'st' }
    })
    const seen: SshAddProgress[] = []
    const result = await runSshAdd(connection, FORM, { requestId: 'r1', deviceLabel: 'Phone', onProgress: (event) => seen.push(event) })
    expect(result.status).toBe('forwarded')
    expect(requests[0]).toEqual({ sshTarget: 'me@box', requestId: 'r1', deviceLabel: 'Phone', authSecret: 'pw' })
    expect(seen.map((event) => event.message)).toEqual(['Installing'])
    expect(events.count('host.sshProgress')).toBe(0)
  })

  test('an identity file goes to the host without a link, so a forward can use an AWS key', async () => {
    const { connection, requests } = runner(() => ({ status: 'forwarded', host: forwarded(), sessionToken: 'st' }))
    await runSshAdd(connection, { ...FORM, identityFile: ' ~/.ssh/aws.pem ' }, { requestId: 'r5', deviceLabel: 'Phone', onProgress: () => {} })
    expect(requests[0]!.identityFile).toBe('~/.ssh/aws.pem')
  })

  test('the subscription ends when the host refuses', async () => {
    const { connection, events } = runner(() => { throw new Error('That SSH target is this computer.') })
    await expect(runSshAdd(connection, FORM, { requestId: 'r4', deviceLabel: 'Phone', onProgress: () => {} })).rejects.toThrow('this computer')
    expect(events.count('host.sshProgress')).toBe(0)
  })
})

describe('what the phone shows for each answer', () => {
  test('a forwarded machine is reachable only from the host that ran SSH', () => {
    const outcome = sshAddOutcome({ status: 'forwarded', host: forwarded(), sessionToken: 'st' }, 'Mac')
    expect(outcome.kind).toBe('forwarded')
    expect(outcome.kind === 'forwarded' && outcome.note).toContain('reachable only from Mac')
  })

  test('a refused key asks for a password, with or without a link', () => {
    const result: SshAddResult = { status: 'needs-auth', sshTarget: 'me@box', message: 'Permission denied.' }
    expect(sshAddOutcome(result, 'Mac')).toMatchObject({ kind: 'ask-auth', sshTarget: 'me@box' })
  })

  test('a missing target offers the suggestions', () => {
    const outcome = sshAddOutcome({ status: 'needs-target', candidates: [{ target: 'box', label: 'box', source: 'ssh-config' }], defaultTarget: 'box', message: 'Pick one.' }, 'Mac')
    expect(outcome).toMatchObject({ kind: 'ask-target', defaultTarget: 'box' })
  })
})

describe('a forwarded host row', () => {
  test('open, reconnecting, and failed with its error', () => {
    expect(forwardedHostRow(forwarded(), 'Mac')).toMatchObject({ status: 'Connected over SSH', tone: 'default' })
    expect(forwardedHostRow(forwarded({ state: 'reconnecting' }), 'Mac').status).toBe('Reconnecting')
    const failed = forwardedHostRow(forwarded({ state: 'failed', error: 'Connection refused.' }), 'Mac')
    expect(failed).toMatchObject({ status: 'Failed', tone: 'danger' })
    expect(failed.note).toContain('Connection refused.')
    expect(failed.note).toContain('Reachable only from Mac')
  })

  test('remove offers to stop Solus only where Solus started it', () => {
    expect(forwardedRemoveChoice(forwarded(), 'Mac').offersStop).toBe(true)
    expect(forwardedRemoveChoice(forwarded({ startedBySolus: false }), 'Mac').offersStop).toBe(false)
  })
})

describe('the forwarded hosts of one connected host', () => {
  function world(initial: ForwardedHost[]) {
    const events = new FakeEvents()
    const calls: string[] = []
    const connection: ForwardedHostsConnection = {
      events,
      api: {
        hostsListForwarded: async () => initial,
        hostsRemoveForwarded: async ({ installationId, stopRemote }) => { calls.push(`remove ${installationId} ${stopRemote}`); return { removed: true } },
      },
    }
    const store = new ForwardedHosts((hostId) => hostId === 'inst-mac' ? connection : null)
    return { store, events, calls }
  }

  test('loads the list and follows the host’s changes', async () => {
    const { store, events } = world([forwarded()])
    await store.load('inst-mac')
    expect(store.stateOf('inst-mac')).toMatchObject({ kind: 'loaded', hosts: [{ state: 'open' }] })
    events.emit('host.forwardedHostsChanged', { hosts: [forwarded({ state: 'failed', error: 'x' })] })
    expect(store.stateOf('inst-mac')).toMatchObject({ kind: 'loaded', hosts: [{ state: 'failed' }] })
  })

  test('a host that cannot be reached is an error, not an empty list', async () => {
    const { store } = world([])
    await store.load('gone')
    expect(store.stateOf('gone')).toEqual({ kind: 'error', message: 'This host cannot be reached now.' })
  })

  test('remove drops the row and passes the stop choice', async () => {
    const { store, calls } = world([forwarded()])
    await store.load('inst-mac')
    await store.remove('inst-mac', 'inst-box', true)
    expect(calls).toEqual(['remove inst-box true'])
    expect(store.stateOf('inst-mac')).toMatchObject({ kind: 'loaded', hosts: [] })
  })

  test('forgetting the host ends its subscription', async () => {
    const { store, events } = world([forwarded()])
    await store.load('inst-mac')
    store.forgetHost('inst-mac')
    expect(events.count('host.forwardedHostsChanged')).toBe(0)
    expect(store.stateOf('inst-mac')).toEqual({ kind: 'idle' })
  })
})

describe('a forward that waits for its password on the phone', () => {
  test('asks for the password', () => {
    const row = forwardedHostRow(forwarded({ state: 'needs-auth' }), 'Mac')
    expect(row).toMatchObject({ status: 'Password needed', needsPassword: true, tone: 'default' })
  })

  test('a refused password says so', () => {
    const row = forwardedHostRow(forwarded({ state: 'needs-auth', error: 'box refused that password or passphrase.' }), 'Mac')
    expect(row).toMatchObject({ note: 'box refused that password or passphrase.', tone: 'danger', needsPassword: true })
  })

  test('the row takes the forward the host answered with', async () => {
    const before = forwarded({ state: 'needs-auth' })
    const asked: Array<{ installationId: string; authSecret: string }> = []
    const connection = {
      api: {
        hostsListForwarded: async () => [before],
        hostsRemoveForwarded: async () => ({ removed: true }),
        hostsUnlockForwarded: async (args: { installationId: string; authSecret: string }) => {
          asked.push(args)
          return { ...before, state: 'open' as const }
        },
      },
      events: { subscribe: () => () => {} },
    } as unknown as ForwardedHostsConnection
    const forwards = new ForwardedHosts(() => connection)
    await forwards.load('mac')
    await forwards.unlock('mac', before.installationId, 'hunter2')
    expect(asked).toEqual([{ installationId: before.installationId, authSecret: 'hunter2' }])
    const state = forwards.stateOf('mac')
    expect(state.kind === 'loaded' && state.hosts[0]!.state).toBe('open')
  })

  test('a password does not go over a plain http connection', () => {
    const connected = (serverUrl: string) => ({ transport: { serverUrl } })
    expect(sshPasswordIssue(connected('http://192.168.1.20:7777'), 'Mac')).toContain('not encrypted')
    expect(sshPasswordIssue(null, 'Mac')).toContain('not encrypted')
    expect(sshPasswordIssue(connected('https://mac.tunnel.solus.sh'), 'Mac')).toBeNull()
    const tailnetAddress = 'http://100.101.102.103:7777'
    expect(sshPasswordIssue(connected(tailnetAddress), 'Mac')).toContain('not encrypted')
    expect(sshPasswordIssue(connected(tailnetAddress), 'Mac', [{ kind: 'vpn', url: tailnetAddress }])).toContain('not encrypted')
    expect(sshPasswordIssue(connected(tailnetAddress), 'Mac', [{ kind: 'tailnet', url: tailnetAddress }])).toBeNull()
  })
})
