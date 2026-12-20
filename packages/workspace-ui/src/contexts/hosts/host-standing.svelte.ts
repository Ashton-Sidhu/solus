import { EVERY_PERMISSION, permissionsAllow, isResourceActionPath, type Permission, type ResourceActionPath, type ResourceRef } from '@solus/contracts/permissions'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import type { HostFact } from '@solus/client-core/host-facts'
import { resourceMay } from '../sharing/resource-roles'

export class HostStanding {
  constructor(
    private readonly serverId: string,
    private readonly serverInfo: () => HostFact<ConnectionsServerInfo>,
    private readonly isGone: () => boolean,
  ) {}

  get permissions(): readonly Permission[] {
    if (this.isGone()) return []
    const fact = this.serverInfo()
    if (fact.state !== 'ready') return EVERY_PERMISSION
    if (Array.isArray(fact.value.permissions)) return fact.value.permissions
    return fact.value.principal === 'local-owner' ? EVERY_PERMISSION : []
  }

  get principal(): ConnectionsServerInfo['principal'] | undefined {
    const fact = this.serverInfo()
    return fact.state === 'ready' ? fact.value.principal : undefined
  }

  get isGuest(): boolean {
    return this.principal === 'guest'
  }

  get githubConnected(): boolean {
    const fact = this.serverInfo()
    return fact.state === 'ready' && fact.value.githubConnected === true
  }

  get isPreparing(): boolean {
    const fact = this.serverInfo()
    return fact.state === 'ready' && fact.value.memberWorkspace === 'preparing'
  }

  may(permission: Permission): boolean
  may(action: ResourceActionPath, resource: ResourceRef): boolean
  may(action: Permission | ResourceActionPath, resource?: ResourceRef): boolean {
    if (resource && isResourceActionPath(action)) return resourceMay(this.serverId, resource, action)
    return permissionsAllow(this.permissions, action)
  }
}
