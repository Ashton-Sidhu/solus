import { solusApiId } from '@solus/contracts/uplink'

export function agentWorkHost(organizationId: string | null | undefined, sessionHost: string | undefined): string | undefined {
  return organizationId ? solusApiId(organizationId) : sessionHost
}
