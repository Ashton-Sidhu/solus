import { HOST_ADDRESS_REACH, type HostAddress, type HostAddressSource } from '@solus/contracts/host-addresses'
import type { TailscaleServeStatus } from '@solus/contracts/host-api'
import type { CloudForwarder } from '../execution/webhooks/webhook-service'
import type { ReachableEndpoint } from './endpoints'

/**
 * The addresses of this host (plans/035 §0.8, docs/webhooks.md): the one owner
 * of where another machine or service reaches it. Outside apps take the
 * internet and tailnet ones for `/mcp` (`appAddressesOf`); a webhook gives a
 * URL at each one its owner chooses.
 */

/** What the addresses are made from, at one moment. */
export interface HostAddressSnapshot {
  /** The Solus tunnel's origin while the host is linked and its connector is online. */
  tunnel: string | null
  serve: Pick<TailscaleServeStatus, 'state' | 'url' | 'funnel'>
  /** The host setting `publicAddress`: an https origin, or empty. */
  publicAddress: string
  /** The listener's endpoints: loopback, then the local network, then the tailnet. */
  endpoints: ReachableEndpoint[]
}

export interface HostAddressFacts {
  tunnel(): string | null
  serve(): Promise<HostAddressSnapshot['serve']>
  publicAddress(): string
  endpoints(): Promise<ReachableEndpoint[]>
  /** Null while the host is not registered, or the link answer gave no forwarder secret (the forwarder does not serve it). */
  cloudForwarder(): CloudForwarder | null
}

const address = (source: HostAddressSource, origin: string): HostAddress => ({ source, reach: HOST_ADDRESS_REACH[source], origin: origin.replace(/\/+$/, '') })

/**
 * Every address, the widest reach first. Funnel and Serve are one mapping: with
 * Funnel on, its address is not also listed as tailnet only. Each endpoint kind
 * gives one address, the first one in reach order.
 */
export function hostAddressesOf(snapshot: HostAddressSnapshot): HostAddress[] {
  const addresses: HostAddress[] = []
  const serveUrl = snapshot.serve.state === 'active' ? snapshot.serve.url : null
  const endpoint = (kind: ReachableEndpoint['kind']) => snapshot.endpoints.find((candidate) => candidate.kind === kind)
  const endpointOrigin = (found: ReachableEndpoint) => `http://${found.host.includes(':') ? `[${found.host}]` : found.host}:${found.port}`
  if (snapshot.tunnel) addresses.push(address('solus', snapshot.tunnel))
  if (serveUrl && snapshot.serve.funnel) addresses.push(address('tailscale-funnel', serveUrl))
  if (snapshot.publicAddress) addresses.push(address('custom', snapshot.publicAddress))
  if (serveUrl && !snapshot.serve.funnel) addresses.push(address('tailscale-serve', serveUrl))
  const tailnet = endpoint('tailnet')
  if (tailnet) addresses.push(address('tailnet', endpointOrigin(tailnet)))
  const lan = endpoint('lan')
  if (lan) addresses.push(address('lan', endpointOrigin(lan)))
  const loopback = endpoint('loopback')
  if (loopback) addresses.push(address('localhost', `http://localhost:${loopback.port}`))
  return addresses
}

/** How long the Tailscale and network facts are kept: each read of them runs the Tailscale CLI or lists the interfaces. */
const FACTS_TTL_MS = 10_000

export class HostAddresses {
  private cached: { serve: HostAddressSnapshot['serve']; endpoints: ReachableEndpoint[]; expiresAt: number } | null = null
  private pending: Promise<{ serve: HostAddressSnapshot['serve']; endpoints: ReachableEndpoint[] }> | null = null
  /** Grows at each `invalidate`, so a read that started before it does not fill the cache. */
  private generation = 0

  constructor(private readonly facts: HostAddressFacts, private readonly now: () => number = Date.now) {}

  /** Every address the host has now, the widest reach first. The tunnel and `publicAddress` are read at each call. */
  async list(): Promise<HostAddress[]> {
    const { serve, endpoints } = await this.slowFacts()
    return hostAddressesOf({ tunnel: this.facts.tunnel(), serve, publicAddress: this.facts.publicAddress(), endpoints })
  }

  cloudForwarder(): CloudForwarder | null {
    return this.facts.cloudForwarder()
  }

  /** Forgets the Tailscale and network facts: Serve or Funnel changed, or the listener was bound again. */
  invalidate(): void {
    this.cached = null
    this.pending = null
    this.generation += 1
  }

  private async slowFacts(): Promise<{ serve: HostAddressSnapshot['serve']; endpoints: ReachableEndpoint[] }> {
    if (this.cached && this.cached.expiresAt > this.now()) return this.cached
    if (this.pending) return this.pending
    const generation = this.generation
    const pending = Promise.all([this.facts.serve(), this.facts.endpoints()])
      .then(([serve, endpoints]) => {
        if (generation === this.generation) this.cached = { serve, endpoints, expiresAt: this.now() + FACTS_TTL_MS }
        return { serve, endpoints }
      })
      .finally(() => { if (this.pending === pending) this.pending = null })
    this.pending = pending
    return pending
  }
}
