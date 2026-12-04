import { z } from 'zod'

/**
 * The ways another machine or service reaches a host (plans/035 §0.8,
 * docs/webhooks.md). Outside apps use the internet and tailnet ones for `/mcp`;
 * a webhook takes requests at the ones its owner chooses.
 *  - `solus`: Solus Cloud, for an organization cloud machine. For `/mcp` it is
 *    the machine's public route; for a webhook it is the forwarder, which also holds requests
 *    while the host is offline.
 *  - `tailscale-funnel`: Tailscale Funnel, open to the internet.
 *  - `custom`: the https address of the person's own ingress (host setting `publicAddress`).
 *  - `tailscale-serve`: Tailscale Serve, only for devices on the person's tailnet.
 *  - `tailnet`: the host's own Tailscale IP address, only for the tailnet.
 *  - `lan`: the host's address on the local network.
 *  - `localhost`: this machine only.
 */
export const HOST_ADDRESS_SOURCES = ['solus', 'tailscale-funnel', 'custom', 'tailscale-serve', 'tailnet', 'lan', 'localhost'] as const
export const hostAddressSourceSchema = z.enum(HOST_ADDRESS_SOURCES)
export type HostAddressSource = z.infer<typeof hostAddressSourceSchema>

/** Who can open an address: anyone on the internet, the person's tailnet, the local network, or this machine. */
export type HostAddressReach = 'internet' | 'tailnet' | 'lan' | 'local'

/** One address the host has now (`HostAddresses` on the host). */
export interface HostAddress {
  source: HostAddressSource
  reach: HostAddressReach
  /** The origin, without a trailing slash. */
  origin: string
}

/** The reach of each source. `HOST_ADDRESS_SOURCES` is in this order, the widest first. */
export const HOST_ADDRESS_REACH = {
  solus: 'internet',
  'tailscale-funnel': 'internet',
  custom: 'internet',
  'tailscale-serve': 'tailnet',
  tailnet: 'tailnet',
  lan: 'lan',
  localhost: 'local',
} as const satisfies Record<HostAddressSource, HostAddressReach>
