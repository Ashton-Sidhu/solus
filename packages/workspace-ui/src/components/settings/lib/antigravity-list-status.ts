import type { HostReadiness } from '@solus/contracts/types'
import type { SeatStatus } from '@solus/contracts/seats'

interface AntigravityFacts {
  version: string | null | undefined
  /** The person's own seat. It decides the sign-in on a host with seats. */
  seat: Pick<SeatStatus, 'state'> | undefined
  host: HostReadiness['agents']['agy'] | undefined
}

export function antigravityListStatus({ version, seat, host }: AntigravityFacts): string {
  if (!version && host?.installed === false) return 'Not installed'
  return [version, signInLabel(seat, host)].filter(Boolean).join(' · ') || 'Status unavailable'
}

function signInLabel(seat: AntigravityFacts['seat'], host: AntigravityFacts['host']): string | null {
  switch (seat?.state) {
    case 'connected': return 'Signed in'
    case 'connecting': return 'Signing in…'
    case 'expired': return 'Sign-in expired'
    case 'none': return 'Not signed in'
    default: return host ? host.signedIn ? 'Signed in' : 'Not signed in' : null
  }
}
