import { hostCatalog } from '@solus/client-core/host-catalog'
import { windowOrganizationSelection, type SelectableWorkspace } from '@solus/client-core/organization-selection'
import { serverConnections } from '@solus/client-core/server-connections'
import { solusApiId } from '@solus/contracts/uplink'

type OrganizationListener = (organizationId: string | null) => void

class OrganizationSelectionStore {
  activeOrganizationId = $state<string | null>(windowOrganizationSelection.reconcile(hostCatalog.workspaces()))
  private readonly listeners = new Set<OrganizationListener>()

  constructor() {
    windowOrganizationSelection.subscribe((organizationId) => { this.activeOrganizationId = organizationId })
  }

  onChange(listener: OrganizationListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  select(organizationId: string, workspaces: readonly SelectableWorkspace[]): boolean {
    if (!workspaces.some((workspace) => workspace.organizationId === organizationId)) return false
    const previous = this.activeOrganizationId
    const previousServiceId = previous && workspaces.some((workspace) => workspace.organizationId === previous) ? solusApiId(previous) : null
    if (!windowOrganizationSelection.set(organizationId)) return false
    serverConnections.switchSolusApi(previousServiceId, solusApiId(organizationId))
    this.notify()
    return true
  }

  reconcile(workspaces: readonly SelectableWorkspace[]): void {
    const previous = this.activeOrganizationId
    windowOrganizationSelection.reconcile(workspaces)
    if (previous !== this.activeOrganizationId) this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener(this.activeOrganizationId)
  }
}

export const organizationSelection = new OrganizationSelectionStore()
