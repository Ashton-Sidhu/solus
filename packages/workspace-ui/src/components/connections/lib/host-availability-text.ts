import type { HostAvailability } from '@solus/client-core/host-availability'

const OPTIONS: ReadonlyArray<{ value: HostAvailability; label: string }> = [
  { value: 'local-only', label: 'Local only' },
  { value: 'reachable', label: 'Reachable from my devices' },
  { value: 'connected', label: 'Connected to my account' },
]

export function availabilityOptions(offersLocalOnly: boolean): ReadonlyArray<{ value: HostAvailability; label: string }> {
  return offersLocalOnly ? OPTIONS : OPTIONS.filter((option) => option.value !== 'local-only')
}

export function availabilityDescription(availability: HostAvailability, isWaitingForSignIn: boolean, hasTailscaleHttps: boolean): string {
  if (availability === 'local-only' && hasTailscaleHttps) return 'This computer and your paired Tailscale devices use this host. Your local network cannot reach it. No session data goes to Solus Cloud.'
  if (availability === 'local-only') return 'Only the desktop on this computer uses this host. No session data goes to Solus Cloud.'
  if (availability === 'reachable') return 'Your paired devices use this host over your local network or tailnet. No session data goes to Solus Cloud.'
  if (isWaitingForSignIn) return 'Connected · waiting for your sign-in. Sign in to Solus on this host or on a paired device to sync again.'
  return 'This host acts for you. Your sessions sync to Solus Cloud, and your account settings and connections apply here.'
}
