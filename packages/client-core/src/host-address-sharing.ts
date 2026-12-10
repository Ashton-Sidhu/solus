import type { HostAddressSharing } from '@solus/contracts/host-account'

export function addressReachText(reach: NonNullable<HostAddressSharing['reach']>): string {
  return reach === 'internet'
    ? 'Anyone on the internet can reach it, but they must sign in or pair.'
    : 'Only your Tailscale devices can reach it.'
}

export function addressSharingText(sharing: HostAddressSharing): string {
  if (!sharing.isRegistered) return 'Sign in to Solus on this computer first.'
  if (!sharing.address || !sharing.reach) {
    return sharing.answer === 'shared'
      ? 'This computer has no secure address now. Solus shares it again when Tailscale HTTPS is on.'
      : 'This computer has no secure address. Turn on Tailscale HTTPS first.'
  }
  const address = sharing.address.replace(/^https:\/\//, '')
  return sharing.answer === 'shared'
    ? `Your signed-in devices find this computer at ${address}. ${addressReachText(sharing.reach)}`
    : `Let your signed-in devices find this computer at ${address}. ${addressReachText(sharing.reach)}`
}

export function canShareAddress(sharing: HostAddressSharing): boolean {
  return sharing.isRegistered && sharing.address !== null
}
