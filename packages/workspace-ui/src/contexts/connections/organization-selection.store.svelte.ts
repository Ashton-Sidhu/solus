import { hostCatalog } from '@solus/client-core/host-catalog'
import { windowOrganizationSelection, type SelectableWorkspace } from '@solus/client-core/organization-selection'

class OrganizationSelectionStore {
  activeOrganizationId = $state<string | null>(windowOrganizationSelection.reconcile(hostCatalog.workspaces()))

  constructor() {
    windowOrganizationSelection.subscribe((organizationId) => { this.activeOrganizationId = organizationId })
  }

  reconcile(workspaces: readonly SelectableWorkspace[]): boolean {
    const previous = this.activeOrganizationId
    windowOrganizationSelection.reconcile(workspaces)
    return previous !== this.activeOrganizationId
  }
}

export const organizationSelection = new OrganizationSelectionStore()
