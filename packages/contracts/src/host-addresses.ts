import { z } from 'zod'

export const HOST_ADDRESS_SOURCES = ['solus', 'tailscale-funnel', 'custom', 'tailscale-serve', 'tailnet', 'lan', 'localhost'] as const
export const hostAddressSourceSchema = z.enum(HOST_ADDRESS_SOURCES)
export type HostAddressSource = z.infer<typeof hostAddressSourceSchema>

export type HostAddressReach = 'internet' | 'tailnet' | 'lan' | 'local'

export interface HostAddress {
  source: HostAddressSource
  reach: HostAddressReach
  origin: string
}

export const HOST_ADDRESS_REACH = {
  solus: 'internet',
  'tailscale-funnel': 'internet',
  custom: 'internet',
  'tailscale-serve': 'tailnet',
  tailnet: 'tailnet',
  lan: 'lan',
  localhost: 'local',
} as const satisfies Record<HostAddressSource, HostAddressReach>
