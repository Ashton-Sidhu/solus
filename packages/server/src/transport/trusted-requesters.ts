import { isLoopbackAddress } from './websocket'
import { isPrivateLanAddress } from './web-page-requests'
import { tailnetAddresses } from './endpoints'
import { machineKind } from '../host/machine-kind'
import { effectiveTrustLocalNetwork } from '../host/settings'
import { isApiMode } from '../host/api-mode'

export async function isTrustedRequesterAddress(address: string | undefined): Promise<boolean> {
  if (!address || machineKind() === 'cloud' || isApiMode()) return false
  if (isLoopbackAddress(address)) return true
  const normalized = address.startsWith('::ffff:') ? address.slice(7) : address
  if (effectiveTrustLocalNetwork() && isPrivateLanAddress(normalized)) return true
  return (await tailnetAddresses()).has(normalized)
}
