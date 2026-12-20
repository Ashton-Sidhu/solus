import type { HostApi } from './host-api'

export interface IntroducerHost {
  hostId: string
  label: string
  api: Pick<HostApi, 'hostIntroductionsList' | 'hostIntroductionIssue' | 'hostIntroductionAccept'>
}

export class HostIntroducer {
  private running: Promise<void> | null = null
  private isWanted = false

  constructor(private readonly ownedHosts: () => Promise<IntroducerHost[]>) {}

  run(): void {
    if (this.running) {
      this.isWanted = true
      return
    }
    this.running = this.ownedHosts()
      .then(introduceHosts)
      .catch(() => undefined)
      .finally(() => {
        this.running = null
        if (!this.isWanted) return
        this.isWanted = false
        this.run()
      })
  }
}

export async function introduceHosts(hosts: readonly IntroducerHost[]): Promise<void> {
  if (hosts.length < 2) return
  const known = await Promise.all(hosts.map(async (host) => {
    try {
      const { hosts: introduced, refused, automatic } = await host.api.hostIntroductionsList()
      if (automatic === false) return null
      return { introduced: new Set(introduced.map((entry) => entry.hostId)), refused: new Set(refused.map((entry) => entry.hostId)) }
    } catch {
      return null
    }
  }))
  for (let i = 0; i < hosts.length; i += 1) {
    for (let j = i + 1; j < hosts.length; j += 1) {
      const [a, b, knownA, knownB] = [hosts[i]!, hosts[j]!, known[i], known[j]]
      if (!knownA || !knownB || a.hostId === b.hostId) continue
      if (knownA.refused.has(b.hostId) || knownB.refused.has(a.hostId)) continue
      const aKnowsB = knownA.introduced.has(b.hostId)
      if (aKnowsB && knownB.introduced.has(a.hostId)) continue
      await (aKnowsB ? introduce(b, a) : introduce(a, b)).catch(() => undefined)
    }
  }
}

export interface ChosenIntroducerHost extends IntroducerHost {
  api: IntroducerHost['api'] & Pick<HostApi, 'hostIntroductionAllow'>
}

export async function introducePair(a: ChosenIntroducerHost, b: ChosenIntroducerHost): Promise<void> {
  if (a.hostId === b.hostId) throw new Error('A host cannot be introduced to itself.')
  const [knownA, knownB] = await Promise.all([a.api.hostIntroductionsList(), b.api.hostIntroductionsList()])
  const names = (list: ReadonlyArray<{ hostId: string }>) => new Set(list.map((entry) => entry.hostId))
  if (names(knownA.refused).has(b.hostId)) await a.api.hostIntroductionAllow({ hostId: b.hostId })
  if (names(knownB.refused).has(a.hostId)) await b.api.hostIntroductionAllow({ hostId: a.hostId })
  const aKnowsB = names(knownA.hosts).has(b.hostId)
  if (aKnowsB && names(knownB.hosts).has(a.hostId)) return
  await (aKnowsB ? introduce(b, a) : introduce(a, b))
}

async function introduce(a: IntroducerHost, b: IntroducerHost): Promise<void> {
  const [fromA, fromB] = await Promise.all([
    a.api.hostIntroductionIssue({ hostId: b.hostId, label: b.label }),
    b.api.hostIntroductionIssue({ hostId: a.hostId, label: a.label }),
  ])
  const [first] = await Promise.allSettled([a.api.hostIntroductionAccept({ introduction: fromB, grantedDeviceId: fromA.deviceId })])
  const [second] = await Promise.allSettled([b.api.hostIntroductionAccept({ introduction: fromA, grantedDeviceId: fromB.deviceId })])
  const failed = [first, second].find((result) => result?.status === 'rejected')
  if (failed?.status === 'rejected') throw failed.reason
}
