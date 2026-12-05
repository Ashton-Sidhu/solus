import { accountSettingsDestination } from '@solus/contracts/account-web'
import { parseRoute } from '@solus/workspace-ui/contexts/workspace/routing/codec'
import { ROUTES } from '@solus/workspace-ui/contexts/workspace/routing/route-registry'

export interface BootIntent {
  hostlessPage?: 'appearance' | 'agent-profile'
  firstServerId: string | null
  runnerHostId?: string | null
  opensResource: boolean
}

export function addressedBootIntent(pathname: string): BootIntent | undefined {
  const accountTab = accountSettingsDestination(pathname)
  if (accountTab) return { firstServerId: null, opensResource: false, hostlessPage: accountTab }
  const ref = parseRoute(pathname)
  if (ref?.name === 'settings' && (ref.params.tab === 'appearance' || ref.params.tab === 'agent-profile')) {
    return { firstServerId: null, opensResource: false, hostlessPage: ref.params.tab }
  }
  const serverId = ref && 'serverId' in ref.params ? ref.params.serverId : undefined
  if (!ref || !serverId) return undefined
  return { firstServerId: serverId, opensResource: ROUTES[ref.name].placement !== 'surface' }
}
