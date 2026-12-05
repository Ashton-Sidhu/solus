import type { HostApi } from './host-api'

export interface IntroducerHost {
  installationId: string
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
      const { hosts: introduced, refused } = await host.api.hostIntroductionsList()
      return { introduced: new Set(introduced.map((entry) => entry.installationId)), refused: new Set(refused.map((entry) => entry.installationId)) }
    } catch {
      return null
    }
  }))
  for (let i = 0; i < hosts.length; i += 1) {
    for (let j = i + 1; j < hosts.length; j += 1) {
      const [a, b, knownA, knownB] = [hosts[i]!, hosts[j]!, known[i], known[j]]
      if (!knownA || !knownB || a.installationId === b.installationId) continue
      if (knownA.refused.has(b.installationId) || knownB.refused.has(a.installationId)) continue
      const aKnowsB = knownA.introduced.has(b.installationId)
      if (aKnowsB && knownB.introduced.has(a.installationId)) continue
      await (aKnowsB ? introduce(b, a) : introduce(a, b)).catch(() => undefined)
    }
  }
}

export interface ChosenIntroducerHost extends IntroducerHost {
  api: IntroducerHost['api'] & Pick<HostApi, 'hostIntroductionAllow'>
}

export async function introducePair(a: ChosenIntroducerHost, b: ChosenIntroducerHost): Promise<void> {
  if (a.installationId === b.installationId) throw new Error('A host cannot be introduced to itself.')
  const [knownA, knownB] = await Promise.all([a.api.hostIntroductionsList(), b.api.hostIntroductionsList()])
  const names = (list: ReadonlyArray<{ installationId: string }>) => new Set(list.map((entry) => entry.installationId))
  if (names(knownA.refused).has(b.installationId)) await a.api.hostIntroductionAllow({ installationId: b.installationId })
  if (names(knownB.refused).has(a.installationId)) await b.api.hostIntroductionAllow({ installationId: a.installationId })
  const aKnowsB = names(knownA.hosts).has(b.installationId)
  if (aKnowsB && names(knownB.hosts).has(a.installationId)) return
  await (aKnowsB ? introduce(b, a) : introduce(a, b))
}

async function introduce(a: IntroducerHost, b: IntroducerHost): Promise<void> {
  const [fromA, fromB] = await Promise.all([
    a.api.hostIntroductionIssue({ installationId: b.installationId, label: b.label }),
    b.api.hostIntroductionIssue({ installationId: a.installationId, label: a.label }),
  ])
  const [first] = await Promise.allSettled([a.api.hostIntroductionAccept({ introduction: fromB, grantedDeviceId: fromA.deviceId })])
  const [second] = await Promise.allSettled([b.api.hostIntroductionAccept({ introduction: fromA, grantedDeviceId: fromB.deviceId })])
  const failed = [first, second].find((result) => result?.status === 'rejected')
  if (failed?.status === 'rejected') throw failed.reason
}
