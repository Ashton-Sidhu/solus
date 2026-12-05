import { HostIntroducer, type IntroducerHost } from '@solus/client-core/host-introducer'
import type { HostTarget, RemoteHost } from './remote-hosts'

export function hostMesh(deps: {
  self: () => IntroducerHost
  targets: () => Promise<HostTarget[]>
  connect: (target: HostTarget) => RemoteHost | { error: string }
}): HostIntroducer {
  return new HostIntroducer(async () => {
    const targets = (await deps.targets()).filter((target) => target.source === 'paired' || target.source === 'introduced')
    const held = targets.flatMap((target): IntroducerHost[] => {
      const remote = deps.connect(target)
      if ('error' in remote) return []
      return [{
        installationId: target.installationId,
        label: target.label,
        api: {
          hostIntroductionsList: () => remote.call('its introductions', () => remote.api.hostIntroductionsList()),
          hostIntroductionIssue: (forHost) => remote.call('an introduction', () => remote.api.hostIntroductionIssue(forHost)),
          hostIntroductionAccept: (accepted) => remote.call('an introduction', () => remote.api.hostIntroductionAccept(accepted)),
        },
      }]
    })
    return [deps.self(), ...held]
  })
}
