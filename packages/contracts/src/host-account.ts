export interface HostAccountOrganization {
  organizationId: string
  name?: string
}

export type HostAccountState =
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; accountId: string; displayName?: string; email?: string; organizations: HostAccountOrganization[] }
