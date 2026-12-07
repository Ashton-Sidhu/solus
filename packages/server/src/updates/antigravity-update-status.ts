import type { HostUpdateStatus } from '@solus/contracts/host-update-types'
import { ownerKeyOf, type Actor } from '../admission/actor'
import { privateProviderInstances } from '../execution/seats/provider-instances'

export function antigravityBinaryOverride(actor: Actor): string | null {
  const person = ownerKeyOf(actor)
  if (!person) return null
  return privateProviderInstances().lookup(person, 'antigravity').binaryPath || null
}

export function providerUpdateStatusFor(status: HostUpdateStatus, path: string | null): HostUpdateStatus {
  if (!path) return status
  const remediation = 'Update the custom Antigravity binary with its installer.'
  return {
    ...status,
    providers: status.providers.map((provider) => provider.agent !== 'agy' ? provider : {
      agent: 'agy', installedVersion: null, check: { kind: 'idle', reason: remediation },
      installation: { method: 'override', managed: false, canUpdate: false, automatic: false, canSelectManaged: false, path, remediation, source: 'vendor' },
    }),
  }
}
