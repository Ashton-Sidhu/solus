import { describe, expect, test } from 'bun:test'
import type { HostIntroduction, IntroducedHostsSummary } from '@solus/contracts/host-api'
import { introduceHosts, introducePair, type ChosenIntroducerHost, type IntroducerHost } from '@solus/client-core/host-introducer'

// WHY: docs/plans/host-reach.md §4 — a device connected to two of a person's hosts
// introduces them, so the hosts reach each other with no pairing step. Each side gets
// the token the other issued, with the device it issued in return; hosts that already
// know each other are left alone, and a host the person forgot is never introduced again.

interface FakeHost extends IntroducerHost {
  accepted: Array<{ introduction: HostIntroduction; grantedDeviceId: string }>
}

function fakeHost(installationId: string, known: IntroducedHostsSummary = { hosts: [], refused: [] }, options: { cannotReach?: boolean } = {}): FakeHost {
  const accepted: FakeHost['accepted'] = []
  return {
    installationId,
    label: `Name ${installationId}`,
    accepted,
    api: {
      hostIntroductionsList: async () => known,
      hostIntroductionIssue: async (forHost) => ({ installationId, label: `Name ${installationId}`, urls: [`http://${installationId}:7777`], sessionToken: `token-from-${installationId}-for-${forHost.installationId}`, deviceId: `device-on-${installationId}` }),
      hostIntroductionAccept: async (args) => {
        if (options.cannotReach) throw new Error('cannot reach')
        accepted.push(args)
        return { ok: true as const }
      },
    },
  }
}

const knows = (...installationIds: string[]): IntroducedHostsSummary => ({ hosts: installationIds.map((installationId) => ({ installationId, label: installationId, url: '', introducedAt: 0 })), refused: [] })

describe('introducing a person\'s hosts', () => {
  test('each host keeps the token the other issued, with the device it issued in return', async () => {
    const mac = fakeHost('mac')
    const omarchy = fakeHost('omarchy')
    await introduceHosts([mac, omarchy])
    expect(mac.accepted).toEqual([{ introduction: expect.objectContaining({ installationId: 'omarchy', sessionToken: 'token-from-omarchy-for-mac' }), grantedDeviceId: 'device-on-mac' }])
    expect(omarchy.accepted).toEqual([{ introduction: expect.objectContaining({ installationId: 'mac', sessionToken: 'token-from-mac-for-omarchy' }), grantedDeviceId: 'device-on-omarchy' }])
  })

  test('hosts that already know each other are left alone; a half introduction is made again', async () => {
    const both = [fakeHost('mac', knows('omarchy')), fakeHost('omarchy', knows('mac'))]
    await introduceHosts(both)
    expect(both.flatMap((host) => host.accepted)).toEqual([])
    const half = [fakeHost('mac', knows('omarchy')), fakeHost('omarchy')]
    await introduceHosts(half)
    expect(half.map((host) => host.accepted.length)).toEqual([1, 1])
  })

  test('a host the person forgot on either side is never introduced again', async () => {
    const mac = fakeHost('mac', { hosts: [], refused: [{ installationId: 'omarchy', label: 'Omarchy' }] })
    const omarchy = fakeHost('omarchy')
    await introduceHosts([mac, omarchy])
    expect([mac.accepted, omarchy.accepted]).toEqual([[], []])
  })

  test('a failed acceptance on one side still hands the other side its token', async () => {
    const mac = fakeHost('mac', undefined, { cannotReach: true })
    const omarchy = fakeHost('omarchy')
    await introduceHosts([mac, omarchy])
    expect(omarchy.accepted.map((entry) => entry.introduction.installationId)).toEqual(['mac'])
  })

  test('every pair of three hosts is introduced, and one failure does not stop the others', async () => {
    const hosts = [fakeHost('a', undefined, { cannotReach: true }), fakeHost('b'), fakeHost('c')]
    await introduceHosts(hosts)
    expect(hosts[1]!.accepted.map((entry) => entry.introduction.installationId).sort()).toEqual(['a', 'c'])
    expect(hosts[2]!.accepted.map((entry) => entry.introduction.installationId).sort()).toEqual(['a', 'b'])
  })
})

// WHY: a host that cannot reach the other revokes the device it issued, and a token
// of a revoked device is refused. If the host that already reaches the other accepted
// first, it replaced a working introduction with that token on every connection a
// client made: a Mac lost its link to a Windows host that could not reach it, once a
// minute. The host that does not know the other must try first, so the other keeps
// what works.
describe('a host that cannot reach the other', () => {
  function revokingHost(installationId: string, revoked: Set<string>, known: IntroducedHostsSummary, options: { cannotReach?: boolean } = {}) {
    let issued = 0
    const accepted: FakeHost['accepted'] = []
    const host: FakeHost & ChosenIntroducerHost = {
      installationId,
      label: installationId,
      accepted,
      api: {
        hostIntroductionsList: async () => known,
        hostIntroductionAllow: async () => ({ allowed: true }),
        hostIntroductionIssue: async () => {
          const deviceId = `device-on-${installationId}-${++issued}`
          return { installationId, label: installationId, urls: [], sessionToken: deviceId, deviceId, identityKey: `key-${installationId}` }
        },
        hostIntroductionAccept: async (args) => {
          // As `IntroducedHosts.accept`: a failure revokes the device this host issued, before it changes anything.
          if (options.cannotReach || revoked.has(args.introduction.sessionToken)) {
            revoked.add(args.grantedDeviceId)
            throw new Error('cannot reach')
          }
          accepted.push(args)
          return { ok: true as const }
        },
      },
    }
    return host
  }

  test('the host that already reaches it keeps its introduction, whatever the order of the two', async () => {
    for (const order of ['mac first', 'windows first'] as const) {
      const revoked = new Set<string>()
      const mac = revokingHost('mac', revoked, knows('windows'))
      const windows = revokingHost('windows', revoked, knows(), { cannotReach: true })
      await introduceHosts(order === 'mac first' ? [mac, windows] : [windows, mac])
      expect({ order, macAccepted: mac.accepted.length }).toEqual({ order, macAccepted: 0 })
    }
  })

  test('a pair the person chose keeps the working side too, and the failure is the answer', async () => {
    const revoked = new Set<string>()
    const mac = revokingHost('mac', revoked, knows('windows'))
    const windows = revokingHost('windows', revoked, knows(), { cannotReach: true })
    await expect(introducePair(mac, windows)).rejects.toThrow('cannot reach')
    expect(mac.accepted).toEqual([])
  })

  test('when it can reach the other, both sides take the new tokens', async () => {
    const revoked = new Set<string>()
    const mac = revokingHost('mac', revoked, knows('windows'))
    const windows = revokingHost('windows', revoked, knows())
    await introduceHosts([mac, windows])
    expect([mac.accepted.length, windows.accepted.length]).toEqual([1, 1])
  })
})

// WHY: on the host map the person drags one of their hosts onto another to
// introduce them. That is the person's own choice, so it also undoes an earlier
// Forget on either side, which the automatic run must never do. And because the
// person waits on it, a failure must reach them instead of being swallowed.
describe('introducing two hosts the person chose', () => {
  function chosenHost(installationId: string, known: IntroducedHostsSummary = { hosts: [], refused: [] }, options: { cannotReach?: boolean } = {}) {
    const host = fakeHost(installationId, known, options)
    const allowed: string[] = []
    const chosen: ChosenIntroducerHost & { allowed: string[]; accepted: FakeHost['accepted'] } = {
      ...host,
      allowed,
      api: {
        ...host.api,
        hostIntroductionAllow: async ({ installationId: other }) => {
          allowed.push(other)
          known.refused = known.refused.filter((entry) => entry.installationId !== other)
          return { allowed: true }
        },
      },
    }
    return chosen
  }

  test('a host the person forgot is allowed again on that side, then the two are introduced', async () => {
    const mac = chosenHost('mac', { hosts: [], refused: [{ installationId: 'omarchy', label: 'Omarchy' }] })
    const omarchy = chosenHost('omarchy')
    await introducePair(mac, omarchy)
    expect(mac.allowed).toEqual(['omarchy'])
    expect(omarchy.allowed).toEqual([])
    expect([mac.accepted.length, omarchy.accepted.length]).toEqual([1, 1])
  })

  test('two hosts that already know each other are left as they are', async () => {
    const mac = chosenHost('mac', knows('omarchy'))
    const omarchy = chosenHost('omarchy', knows('mac'))
    await introducePair(mac, omarchy)
    expect([mac.accepted, omarchy.accepted]).toEqual([[], []])
  })

  test('a failure is the answer, so the map can say it', async () => {
    await expect(introducePair(chosenHost('mac', undefined, { cannotReach: true }), chosenHost('omarchy'))).rejects.toThrow('cannot reach')
  })

  test('a host is never introduced to itself', async () => {
    await expect(introducePair(chosenHost('mac'), chosenHost('mac'))).rejects.toThrow('itself')
  })
})
