import { isLoopbackAddress } from './websocket'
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

export function isPrivateLanAddress(address: string): boolean {
  if (address.startsWith('10.')) return true
  if (address.startsWith('192.168.')) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return true
  if (address.startsWith('169.254.')) return true
  const lower = address.toLowerCase()
  return lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')
}
