import { resourceRoleAtLeast, type ShareLinkTarget, type ShareLinkVisitor } from '@solus/contracts/sharing'
import { standingAllows, type ResourceStanding } from '@solus/contracts/permissions'
import type { HostRoute } from '@solus/contracts/host-routes'
import type { Principal } from '../admission/principal'
import type { OpenedLink, ShareManager } from './share-manager'

export interface ShareLinkResolverDeps {
  shares: Pick<ShareManager, 'openLink'>
  hostRoutes?(hostId: string): Promise<HostRoute[]>
}

export class ShareLinkResolver {
  constructor(private readonly deps: ShareLinkResolverDeps) {}

  async resolve(secret: string, memberIn: (organizationId: string) => Promise<Principal | null>): Promise<ShareLinkTarget | null> {
    const link = await this.deps.shares.openLink(secret)
    if (!link) return null
    const { share } = link
    const [host, member] = await Promise.all([this.hostOf(link.runnerHostId), memberIn(share.organizationId)])
    return { resource: share.resource, organizationId: share.organizationId, opensAs: visitorOf(link, member), host }
  }

  private async hostOf(hostId: string | null): Promise<ShareLinkTarget['host']> {
    if (!hostId) return null
    return { hostId, routes: this.deps.hostRoutes ? await this.deps.hostRoutes(hostId) : [] }
  }
}

function visitorOf(link: OpenedLink, member: Principal | null): ShareLinkVisitor {
  const standing = member ? link.standingOf(member) : null
  const visitor: ShareLinkVisitor = standing && covers(standing, link.share)
    ? { kind: 'member', role: standing.role }
    : { kind: 'guest', role: link.share.role }
  const actions = visitor.kind === 'member' ? standing?.actions : link.share.actions
  if (actions) visitor.actions = [...actions]
  return visitor
}

function covers(standing: ResourceStanding, link: OpenedLink['share']): boolean {
  if (link.role !== 'custom') return standing.role !== 'custom' && resourceRoleAtLeast(standing.role, link.role)
  return standing.role !== 'none' && (link.actions ?? []).every((leaf) => standingAllows(standing, leaf))
}
