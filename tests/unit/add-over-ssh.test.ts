import { describe, expect, test } from 'bun:test'
import type { ForwardedHost, SshAddResult } from '@solus/contracts/remote-machines'
import {
  discoveredAddFailure,
  forwardedReachNote,
  forwardedRowStatus,
  forwardsNewlyWaiting,
  isMissingIdentityFile,
  sshAddOutcome,
  sshAddRequest,
  sshBridgePhase,
} from '@solus/workspace-ui/components/servers/lib/add-over-ssh'

function forwardedHost(overrides: Partial<ForwardedHost> = {}): ForwardedHost {
  return {
    installationId: 'install-box',
    label: 'box',
    sshTarget: 'me@box',
    route: { kind: 'forwarded', url: 'http://127.0.0.1:41001', source: 'ssh', viaHostId: 'install-mac' },
    identityKey: 'key-box',
    state: 'open',
    startedBySolus: true,
    ...overrides,
  }
}

const form = { sshTarget: '  me@box  ', identityFile: '', deviceLabel: 'Mac', requestId: 'req-1' }

describe('the SSH add request', () => {
  test('a password goes to the host, because a forward can sign in with it', () => {
    const withoutLink = sshAddRequest({ ...form, password: 'hunter2' })
    expect(withoutLink).toEqual({ sshTarget: 'me@box', deviceLabel: 'Mac', requestId: 'req-1', authSecret: 'hunter2' })

  })

  test('an identity file goes, because a forward signs in with that key too', () => {
    expect(sshAddRequest({ ...form, identityFile: ' ~/.ssh/aws.pem ', password: '' }).identityFile).toBe('~/.ssh/aws.pem')
    expect(sshAddRequest({ ...form, identityFile: '  ', password: '' })).not.toHaveProperty('identityFile')
  })

  // WHY: Fix permissions is the same add with one flag; the host changes a key only when the person asked, and only a key that the add names.
  test('Fix permissions goes only with a key that the add names', () => {
    expect(sshAddRequest({ ...form, identityFile: '~/.ssh/aws.pem', fixIdentityFilePermissions: true, password: '' }).fixIdentityFilePermissions).toBe(true)
    expect(sshAddRequest({ ...form, identityFile: '~/.ssh/aws.pem', password: '' })).not.toHaveProperty('fixIdentityFilePermissions')
    expect(sshAddRequest({ ...form, identityFile: '', fixIdentityFilePermissions: true, password: '' })).not.toHaveProperty('fixIdentityFilePermissions')
  })

})

describe('the outcome of an SSH add', () => {
  const desktop = { sshHostIsThisMachine: true, sshHostName: 'Studio Mac' }
  const web = { sshHostIsThisMachine: false, sshHostName: 'Linux server' }
  const forwarded: SshAddResult = { status: 'forwarded', host: forwardedHost(), sessionToken: 'token' }

  test('a forward held by this machine is saved, because only this machine can dial it', () => {
    expect(sshAddOutcome(forwarded, desktop).kind).toBe('save-forwarded')
  })

  test('a forward held by another host is not saved, and names the one machine that reaches it', () => {
    const outcome = sshAddOutcome(forwarded, web)
    expect(outcome.kind).toBe('forwarded-elsewhere')
    expect(outcome.message).toContain('reachable only from Linux server')
  })

  test('a refused key asks for a password,', () => {
    const refused: SshAddResult = { status: 'needs-auth', sshTarget: 'me@box', message: 'Permission denied.' }
    const outcome = sshAddOutcome(refused, desktop)
    expect(outcome.kind).toBe('ask-password')
    expect(outcome.message).toContain('Enter the password for me@box')
  })

  test('a key that others can read is a fix the person can choose, not a failure', () => {
    const readable: SshAddResult = { status: 'key-permissions', identityFile: '~/.ssh/aws.pem', message: 'Other users can read it.' }
    expect(sshAddOutcome(readable, web)).toEqual({ kind: 'key-permissions', identityFile: '~/.ssh/aws.pem', message: 'Other users can read it.' })
  })

  test('a discovered server with a readable key says so plainly, because its flow offers no fix', () => {
    expect(discoveredAddFailure({ status: 'key-permissions', identityFile: '~/k.pem', message: 'Other users can read ~/k.pem.' }, 'nas')).toBe('Other users can read ~/k.pem.')
  })

  test('only a missing key file belongs to the identity file field', () => {
    expect(isMissingIdentityFile('No file at ~/.ssh/aws.pem on Mac. Choose the private key on Mac.')).toBe(true)
    expect(isMissingIdentityFile('Error: No file at ~/.ssh/aws.pem.')).toBe(true)
    expect(isMissingIdentityFile('Permission denied (publickey).')).toBe(false)
  })

})

describe('a forwarded row', () => {
  test('a failed forward of a host with no link is an error that shows the SSH error', () => {
    expect(forwardedRowStatus(forwardedHost({ state: 'failed', error: 'Connection refused' }))).toEqual({ text: 'Connection refused', tone: 'error' })
  })

  test('open and reconnecting say so', () => {
    expect(forwardedRowStatus(forwardedHost()).tone).toBe('ok')
    expect(forwardedRowStatus(forwardedHost({ state: 'reconnecting' })).tone).toBe('pending')
  })

  test('only a client away from the holding machine is told where the host is reachable from (D7)', () => {
    expect(forwardedReachNote(true, 'Studio Mac')).toBeNull()
    expect(forwardedReachNote(false, 'Studio Mac')).toBe('Reachable only from Studio Mac')
  })
})

describe('the pairing bridge on the SSH tab', () => {
  test('the bridge follows the add, so the SSH tab moves like pairing does', () => {
    expect(sshBridgePhase({ phase: 'form', sshTarget: '  ', error: '' })).toBe('empty')
    expect(sshBridgePhase({ phase: 'form', sshTarget: 'me@box', error: '' })).toBe('found')
    expect(sshBridgePhase({ phase: 'running', sshTarget: 'me@box', error: '' })).toBe('pairing')
    expect(sshBridgePhase({ phase: 'form', sshTarget: 'me@box', error: 'SSH refused the key.' })).toBe('error')
    expect(sshBridgePhase({ phase: 'done', sshTarget: 'me@box', error: '' })).toBe('paired')
  })
})

describe('a forward that waits for its password', () => {
  test('asks without an error until SSH refuses a password', () => {
    expect(forwardedRowStatus({ state: 'needs-auth' })).toEqual({ text: 'Password needed to reconnect', tone: 'pending' })
    expect(forwardedRowStatus({ state: 'needs-auth', error: 'box refused that password or passphrase.' })).toEqual({ text: 'box refused that password or passphrase.', tone: 'error' })
  })

  test('interrupts the person once', () => {
    const waiting = forwardedHost({ installationId: 'a', state: 'needs-auth' })
    expect(forwardsNewlyWaiting([waiting], new Set()).map((host) => host.installationId)).toEqual(['a'])
    expect(forwardsNewlyWaiting([waiting], new Set(['a']))).toEqual([])
  })
})
