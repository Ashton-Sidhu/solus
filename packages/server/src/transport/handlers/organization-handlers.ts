import { z } from 'zod'
import type { HostOrganizationsStatus } from '@solus/contracts/organization-scope'
import type { ShareResource } from '@solus/contracts/sharing'
import { LOCAL_ORGANIZATION_ID, recordScopeOf } from '../../admission/principal'
import { exportWorkForCloud, markWorkMoved } from '../../data/works/works'
import { machineKind } from '../../host/machine-kind'
import type { HostOrganizations } from '../../host/organizations'
import type { HostPolicyStore } from '../../host/policy/host-policy-store'
import { getInsightsOptIn, setInsightsOptIn } from '../../host/settings'
import type { HostEventPublisher } from '../events/host-event-publisher'
import type { SolusServer } from '../server'


export interface OrganizationHandlerDeps {
  hostOrganizations: HostOrganizations
  policyStore: HostPolicyStore
  forgetResource: (resource: ShareResource) => Promise<void>
  events: HostEventPublisher
  registeredHostId: () => string | null
  apiUrl: () => string | null
  delivery: () => { backlog: HostOrganizationsStatus['delivery']; error: string | null }
}

export function hostOrganizationsStatus(deps: Pick<OrganizationHandlerDeps, 'hostOrganizations' | 'registeredHostId' | 'apiUrl' | 'delivery'>): HostOrganizationsStatus {
  const standing = deps.hostOrganizations.current()
  const delivery = deps.delivery()
  return {
    registered: deps.registeredHostId() !== null,
    hostId: deps.registeredHostId(),
    kind: standing?.kind ?? machineKind(),
    owner: standing?.owner ?? null,
    organizations: (standing?.organizations ?? []).map(({ policy: _policy, hostPolicy: _hostPolicy, ...organization }) => organization),
    insightsOptIn: getInsightsOptIn(),
    apiUrl: deps.apiUrl(),
    delivery: delivery.backlog,
    deliveryError: delivery.error,
  }
}

export function registerOrganizationHandlers(server: SolusServer, deps: OrganizationHandlerDeps): void {
  const status = () => hostOrganizationsStatus(deps)
  deps.hostOrganizations.onChanged(() => deps.events.broadcast('host.organizationsChanged', status()))
  deps.policyStore.onChanged(() => deps.events.broadcast('host.policyChanged', deps.policyStore.current().summary().set))

  server.register('hostPolicy', () => deps.policyStore.current().summary().set)

  server.register('hostOrganizations', async () => {
    const standing = deps.hostOrganizations.current()
    if (!standing || Date.now() - standing.refreshedAt > 30_000) await deps.hostOrganizations.refresh()
    return status()
  })

  server.register('hostSetInsightsOptIn', (args) => {
    const [organizationId, enabled] = args
    if (!organizationId?.trim()) throw new Error('hostSetInsightsOptIn requires an organization')
    setInsightsOptIn(organizationId, enabled)
    const next = status()
    deps.events.broadcast('host.organizationsChanged', next)
    return next
  })

  server.register('workExportForCloud', async ([workId], ctx) => {
    const transfer = await exportWorkForCloud(recordScopeOf(ctx.principal), workId)
    if (transfer.work.organizationId !== LOCAL_ORGANIZATION_ID) throw new Error('This work already belongs to an organization.')
    return transfer
  })

  server.register('workMarkMoved', async ([workId, fingerprint, organizationId], ctx) => {
    await markWorkMoved(recordScopeOf(ctx.principal), workId, fingerprint, z.string().min(1).parse(organizationId))
    await deps.forgetResource({ kind: 'work', id: workId })
  })
}
