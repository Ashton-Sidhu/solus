import { afterAll, describe, expect, mock, test } from 'bun:test'
import type { Session } from '@solus/contracts/types'
import type { SessionContinuation, SessionContinueRequest } from '@solus/contracts/session-continuation'

/**
 * Continue on another host (docs/plans/continue-on-another-host.md §6). The
 * source host runs a continuation and reports its state; the client reads it
 * from the watch reply and from events, asks for it, and moves the tab when
 * the session `continued`. These tests hold the rules that keep the shown
 * state true: a reply or event from another host is not this session's state,
 * an RPC answer never undoes a newer event, and the tab follows only to a host
 * this device reaches.
 */

const toastsShown: string[] = []
mock.module('@solus/workspace-ui/lib/toasts', () => ({
  toasts: { error: (message: string) => toastsShown.push(message), info: (message: string) => toastsShown.push(message), success: () => {} },
}))
mock.module('@solus/workspace-ui/contexts/connections/servers.store.svelte', () => ({ serversStore: {} }))
mock.module('@solus/workspace-ui/contexts/sharing/resource-roles', () => ({ canDriveSession: () => true }))
const runes = globalThis as unknown as { $state?: unknown }
const previousRunes = { $state: runes.$state }
runes.$state = Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value, raw: <T>(value: T) => value })
afterAll(() => Object.assign(runes, previousRunes))

const { SessionContinuations } = await import('@solus/workspace-ui/contexts/workspace/session-continuations.store.svelte')
const { continueHostList, pickContinueHost } = await import('@solus/workspace-ui/components/servers/lib/continue-on-host-picker')
const { continueOnHostBlockedReason, continuationNotice } = await import('@solus/workspace-ui/components/servers/lib/continue-on-host')
const { folderLocation, runHost, workingPlace } = await import('@solus/workspace-ui/contexts/workspace/run-location')

const PENDING: SessionContinuation = { state: 'pending', targetHostId: 'install-b', targetLabel: 'Studio', acceptedAt: 1 }
const CONTINUING: SessionContinuation = { state: 'continuing', targetHostId: 'install-b', targetLabel: 'Studio', step: 'transfer' }
const CONTINUED: SessionContinuation = { state: 'continued', targetHostId: 'install-b', targetLabel: 'Studio', at: 2 }

function harness(opts: { unreachable?: string[]; knownInstallations?: Record<string, string>; mayDrive?: boolean; staying?: number } = {}) {
  const session = {
    id: 'session-1',
    agentSessionId: 'thread-1',
    forked: false,
    status: 'idle',
    readOnlyReason: null,
    run: { location: folderLocation({ serverId: 'host-a', path: '/a/solus' }) },
  } as unknown as Session
  const continueRequests: SessionContinueRequest[] = []
  let answerContinue: (continuation: SessionContinuation) => void = () => {}
  const followed: string[] = []
  const changed: string[] = []
  const workspace = {
    sessionFor: (tabId: string) => (tabId === 'tab-1' ? session : undefined),
    tabIdForSession: (sessionId: string) => (sessionId === 'session-1' ? 'tab-1' : undefined),
    apiFor: () => ({
      sessionContinuationTargets: async () => ({ targets: [{ hostId: 'install-b', label: 'Studio', os: 'macos' as const, reason: null }], ...(opts.staying !== undefined && { stayingChangedFiles: opts.staying }) }),
      sessionContinue: (request: SessionContinueRequest) => {
        continueRequests.push(request)
        return new Promise<SessionContinuation>((resolve) => { answerContinue = resolve })
      },
      sessionContinueCancel: async () => {},
      sessionContinuationDismiss: async () => {},
    }),
    runHosts: {
      follow: async (tabId: string, serverId: string) => {
        followed.push(`${tabId}:${serverId}`)
        return true
      },
      change: (tabId: string, location: Session['run']['location']) => {
        changed.push(`${tabId}:${runHost({ location })}:${workingPlace({ location }).path}`)
        return true
      },
    },
  }
  const installations = opts.knownInstallations ?? { 'install-b': 'host-b' }
  const continuations = new SessionContinuations(workspace, {
    resolveId: (serverId) => serverId,
    serverOfInstallation: (installationId) => installations[installationId] ?? null,
    isUnreachable: (serverId) => (opts.unreachable ?? []).includes(serverId),
    clientTargets: (sourceServerId) => [{ hostId: 'install-b', label: 'Studio', os: null, reason: sourceServerId === 'host-b' ? 'source' : null }],
    mayDrive: () => opts.mayDrive ?? true,
    knowsOtherHost: () => true,
  })
  return { continuations, session, continueRequests, answer: (continuation: SessionContinuation) => answerContinue(continuation), followed, changed }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('the state a client shows', () => {
  test('the watch reply sets it, an event changes it, and a reply with none clears it', () => {
    // WHY: running-turn-open rule 5. A tab that opens mid-continuation must
    // show it at once, and a reply is the whole truth for that moment.
    const { continuations, session } = harness()
    continuations.applyWatchReply(session, PENDING)
    expect(continuations.continuationFor('tab-1')).toEqual(PENDING)
    continuations.applyEvent('host-a', 'session-1', CONTINUING)
    expect(continuations.continuationFor('tab-1')).toEqual(CONTINUING)
    continuations.applyWatchReply(session, undefined)
    expect(continuations.continuationFor('tab-1')).toBeNull()
  })

  test('a state that another host reported is not the session state on its run host', () => {
    // WHY: a continuation belongs to the session on its source host. After the
    // tab moves, the old host's row must not show as the new host's.
    const { continuations, session } = harness()
    continuations.applyEvent('host-a', 'session-1', PENDING)
    session.run.location = folderLocation({ serverId: 'host-b', path: '/b/solus' })
    expect(continuations.continuationFor('tab-1')).toBeNull()
  })

  test('an RPC answer does not undo an event that arrived before it', async () => {
    // WHY: the host can start the continuation (an event) before the client
    // reads the answer of its own request; showing `pending` then would lie.
    const { continuations, answer } = harness()
    const asked = continuations.continueOn('tab-1', 'install-b')
    continuations.applyEvent('host-a', 'session-1', CONTINUING)
    answer(PENDING)
    expect(await asked).toBe(true)
    expect(continuations.continuationFor('tab-1')).toEqual(CONTINUING)
  })

  test('an RPC answer with no newer event is shown', async () => {
    const { continuations, answer, continueRequests } = harness()
    const asked = continuations.continueOn('tab-1', 'install-b', { questionId: 'q-1' })
    answer(PENDING)
    await asked
    expect(continueRequests).toEqual([{ sessionId: 'session-1', targetHostId: 'install-b', questionId: 'q-1' }])
    expect(continuations.continuationFor('tab-1')).toEqual(PENDING)
  })
})

describe('the follow on `continued`', () => {
  test('the tab moves to the target, named by its installation id, once', async () => {
    // WHY: the target is current, so the next prompt must go there. A reply
    // and an event for the same state must not start two moves.
    const { continuations, session, followed } = harness()
    continuations.applyEvent('host-a', 'session-1', CONTINUED)
    continuations.applyWatchReply(session, CONTINUED)
    await settle()
    expect(followed).toEqual(['tab-1:host-b'])
  })

  test('a device that does not reach the target keeps the tab and says so, with no Open', () => {
    // WHY: moving to a host this device cannot reach would show an empty, dead tab.
    const { continuations, followed } = harness({ knownInstallations: {} })
    continuations.applyEvent('host-a', 'session-1', CONTINUED)
    expect(followed).toEqual([])
    expect(continuations.reaches('install-b')).toBe(false)
    expect(continuationNotice(continuations.continuationFor('tab-1'), { sourceHost: 'Laptop', provider: 'Claude' }))
      .toEqual({ kind: 'note', text: 'This session continues on Studio.' })
  })

  test('Open on the target follows the session again, as the state did', async () => {
    // WHY: a follow that did not complete leaves the tab on the source; Open is the way there.
    const { continuations, followed } = harness()
    continuations.applyEvent('host-a', 'session-1', CONTINUED)
    await settle()
    continuations.openOnTarget('tab-1')
    await settle()
    expect(followed).toEqual(['tab-1:host-b', 'tab-1:host-b'])
  })
})

describe('a source host that is offline', () => {
  test('lists the hosts this client reaches, and continues by moving the tab, which syncs from the cloud copy', async () => {
    // WHY: an offline source cannot run a continuation; the cloud path is the
    // one way left (plan §10), and it is RunHostChanges' to run.
    const { continuations, continueRequests, changed } = harness({ unreachable: ['host-a'] })
    await continuations.loadTargets('tab-1')
    expect(continuations.targetsFor('tab-1')).toEqual({ state: 'ready', targets: [{ hostId: 'install-b', label: 'Studio', os: null, reason: null }], stayingChangedFiles: 0 })
    expect(await continuations.continueOn('tab-1', 'install-b')).toBe(true)
    expect(continueRequests).toEqual([])
    expect(changed).toEqual(['tab-1:host-b:~'])
  })
})

describe('the action rules', () => {
  test('a running turn leaves the action open; a continuation under way or no right to prompt closes it with a reason', () => {
    // WHY: decision 6. Mid-turn the continuation waits for the turn, so the
    // person can ask at once; a second request while one runs is refused.
    expect(continueOnHostBlockedReason({ mayDrive: true, readOnlyReason: null, continuation: null })).toBeNull()
    expect(continueOnHostBlockedReason({ mayDrive: true, readOnlyReason: null, continuation: PENDING })).toBe('Continues on Studio after this turn')
    expect(continueOnHostBlockedReason({ mayDrive: true, readOnlyReason: null, continuation: CONTINUING })).toBe('Continuing on Studio…')
    expect(continueOnHostBlockedReason({ mayDrive: false, readOnlyReason: null, continuation: null })).toContain('may send prompts')
    const failed: SessionContinuation = { state: 'failed', targetHostId: 'install-b', targetLabel: 'Studio', reason: 'target-unreachable', message: 'x' }
    expect(continueOnHostBlockedReason({ mayDrive: true, readOnlyReason: null, continuation: failed })).toBeNull()
  })

  test('the store applies the rules to the tab and opens no picker for a blocked action', () => {
    const { continuations, session } = harness()
    session.status = 'running'
    expect(continuations.blockedReason('tab-1')).toBeNull()
    continuations.openPicker('tab-1')
    expect(continuations.pickerTabId).toBe('tab-1')
    continuations.closePicker()
    expect(continuations.pickerTabId).toBeNull()
    continuations.applyEvent('host-a', 'session-1', PENDING)
    toastsShown.length = 0
    continuations.openPicker('tab-1')
    expect(continuations.pickerTabId).toBeNull()
    expect(toastsShown).toEqual(['Continues on Studio after this turn'])
  })

  test('the notice is one line in a callout of its kind', () => {
    // WHY: the person reads one short line, the same words on desktop, web, and
    // mobile; a failure says why in one short sentence when it can.
    const names = { sourceHost: 'Laptop', provider: 'Codex' }
    const failed = (reason: Extract<SessionContinuation, { state: 'failed' }>['reason']): SessionContinuation =>
      ({ state: 'failed', targetHostId: 'install-b', targetLabel: 'Studio', reason, message: 'x' })
    expect(continuationNotice(PENDING, names)).toEqual({ kind: 'info', text: 'Continues on Studio after this turn.' })
    expect(continuationNotice(CONTINUING, names)).toEqual({ kind: 'info', text: 'Continuing on Studio…' })
    expect(continuationNotice(CONTINUED, names)).toEqual({ kind: 'note', text: 'This session continues on Studio.' })
    expect(continuationNotice(failed('source-offline'), names)).toEqual({ kind: 'caution', text: 'Could not continue on Studio. Laptop is offline.' })
    expect(continuationNotice(failed('seat-required'), names)).toEqual({ kind: 'caution', text: 'Could not continue on Studio. Codex is not connected there.' })
    expect(continuationNotice(failed('failed'), names)).toEqual({ kind: 'caution', text: 'Could not continue on Studio.' })
  })
})

describe('the Run on picker in its continue mode', () => {
  // WHY: docs/plans/continue-on-another-host.md §6. The host list is the Run on
  // picker, listing only hosts: the session's host marked current, then each host
  // its host reaches, one that cannot take the session disabled with its one-word
  // reason. A pick asks the session's host to continue there; nothing else does.
  const CURRENT = { hostId: 'host-a', label: 'Laptop', os: 'macos' as const }

  test('lists the current host first, then the targets, a disabled one with its reason', () => {
    const list = continueHostList(CURRENT, { state: 'ready', stayingChangedFiles: 0, targets: [
      { hostId: 'install-b', label: 'Studio', os: 'macos', reason: null },
      { hostId: 'install-c', label: 'Build box', os: 'linux', reason: 'Offline' },
      { hostId: 'install-d', label: 'Gaming rig', os: 'windows', reason: 'Codex not signed in' },
    ] })
    expect(list).toEqual({ state: 'ready', stayingNote: null, rows: [
      { hostId: 'host-a', label: 'Laptop', os: 'macos', reason: null, isCurrent: true },
      { hostId: 'install-b', label: 'Studio', os: 'macos', reason: null, isCurrent: false },
      { hostId: 'install-c', label: 'Build box', os: 'linux', reason: 'Offline', isCurrent: false },
      { hostId: 'install-d', label: 'Gaming rig', os: 'windows', reason: 'Codex not signed in', isCurrent: false },
    ] })
    expect(continueHostList(CURRENT, { state: 'loading' })).toEqual({ state: 'loading' })
    expect(continueHostList(CURRENT, { state: 'failed', message: 'Host A did not answer' })).toEqual({ state: 'failed', message: 'Host A did not answer' })
  })

  test('a pick on a host that can take the session calls sessionContinue; the current host and a disabled one do not', async () => {
    const { continuations, continueRequests, answer } = harness()
    await continuations.loadTargets('tab-1')
    const list = continueHostList(CURRENT, continuations.targetsFor('tab-1'))
    if (list.state !== 'ready') throw new Error('The targets did not load')
    const [current, studio] = list.rows
    expect(await pickContinueHost(continuations, 'tab-1', current!)).toBe(false)
    expect(await pickContinueHost(continuations, 'tab-1', { ...studio!, reason: 'Offline' })).toBe(false)
    expect(continueRequests).toEqual([])
    const picked = pickContinueHost(continuations, 'tab-1', studio!)
    answer(PENDING)
    expect(await picked).toBe(true)
    expect(continueRequests).toEqual([{ sessionId: 'session-1', targetHostId: 'install-b' }])
  })

  test('a session in a shared checkout says how many of its other changed files stay here', async () => {
    // WHY: decision 10. Only the session's own paths leave a shared checkout; the
    // person must know that the rest stays before they continue elsewhere.
    const { continuations } = harness({ staying: 2 })
    await continuations.loadTargets('tab-1')
    const list = continueHostList(CURRENT, continuations.targetsFor('tab-1'))
    expect(list.state === 'ready' && list.stayingNote).toBe('2 other changed files stay here.')
    const one = continueHostList(CURRENT, { state: 'ready', targets: [], stayingChangedFiles: 1 })
    expect(one.state === 'ready' && one.stayingNote).toBe('1 other changed file stays here.')
    const { continuations: own } = harness()
    await own.loadTargets('tab-1')
    const none = continueHostList(CURRENT, own.targetsFor('tab-1'))
    expect(none.state === 'ready' && none.stayingNote).toBeNull()
  })
})
