import type { RpcPlane } from '@solus/contracts/rpc-planes'

export type HostRole = RpcPlane

export const ALL_HOST_ROLES: readonly HostRole[] = ['collaboration', 'execution']

export interface HostRolesReport {
  roles?: readonly HostRole[]
}

export function hostRolesOf(report: HostRolesReport | null | undefined, fallback: readonly HostRole[] = ALL_HOST_ROLES): readonly HostRole[] {
  if (!report?.roles || report.roles.length === 0) return fallback
  return report.roles
}

export const COLLABORATION_ONLY_ROLES: readonly HostRole[] = ['collaboration']
