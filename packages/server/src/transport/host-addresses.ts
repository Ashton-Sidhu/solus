import { HOST_ADDRESS_REACH, type HostAddress, type HostAddressSource } from '@solus/contracts/host-addresses'
import type { TailscaleServeStatus } from '@solus/contracts/host-api'
import type { CloudForwarder } from '../execution/webhooks/webhook-service'
import type { ReachableEndpoint } from './endpoints'


export interface HostAddressSnapshot {
  tunnel: string | null
  serve: Pick<TailscaleServeStatus, 'state' | 'url' | 'funnel'>
  publicAddress: string
  endpoints: ReachableEndpoint[]
}

export interface HostAddressFacts {
  tunnel(): string | null
  serve(): Promise<HostAddressSnapshot['serve']>
  publicAddress(): string
  endpoints(): Promise<ReachableEndpoint[]>
  cloudForwarder(): CloudForwarder | null
}

const address = (source: HostAddressSource, origin: string): HostAddress => ({ source, reach: HOST_ADDRESS_REACH[source], origin: origin.replace(/\/+$/, '') })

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

const FACTS_TTL_MS = 10_000

export class HostAddresses {
  private cached: { serve: HostAddressSnapshot['serve']; endpoints: ReachableEndpoint[]; expiresAt: number } | null = null
  private pending: Promise<{ serve: HostAddressSnapshot['serve']; endpoints: ReachableEndpoint[] }> | null = null
  private generation = 0

  constructor(private readonly facts: HostAddressFacts, private readonly now: () => number = Date.now) {}

  async list(): Promise<HostAddress[]> {
    const { serve, endpoints } = await this.slowFacts()
    return hostAddressesOf({ tunnel: this.facts.tunnel(), serve, publicAddress: this.facts.publicAddress(), endpoints })
  }

  cloudForwarder(): CloudForwarder | null {
    return this.facts.cloudForwarder()
  }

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
