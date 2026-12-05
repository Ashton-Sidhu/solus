import type { HostRegistration, MachineKind } from '@solus/contracts/uplink'


export const LOCAL_ORGANIZATION_ID = 'local'

export type CloudMachineFacts = Pick<HostRegistration, 'organizationId' | 'hasManagedCompute'>

let cloudOrganization: string | null = null
let managedCompute = false

export function adoptRegistration(registration: CloudMachineFacts | null): void {
  if (!registration?.organizationId) return
  cloudOrganization = registration.organizationId
  managedCompute = registration.hasManagedCompute === true
}

export function machineKind(): MachineKind {
  return cloudOrganization ? 'cloud' : 'personal'
}

export function cloudOrganizationId(): string | null {
  return cloudOrganization
}

export function hasManagedCompute(): boolean {
  return managedCompute
}

export function resetMachineKindForTests(): void {
  cloudOrganization = null
  managedCompute = false
}
