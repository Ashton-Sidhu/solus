import { afterEach, describe, expect, test, mock } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { TailscaleServeStatus } from '@solus/contracts/host-api'

// Bun has no node:sqlite; the request rules read the host config through the settings module.
mock.module('node:sqlite', () => ({ DatabaseSync }))
const { HostAddresses, hostAddressesOf } = await import('@solus/server/transport/host-addresses')
const { addressSourceOf, setOwnMagicDnsName } = await import('@solus/server/transport/web-page-requests')
const settings = await import('@solus/server/host/settings')

// WHY (docs/webhooks.md): one owner says where other machines reach this host.
// Outside apps and webhooks read the same list, so an address the person sets
// up once (Tailscale, their own ingress, Solus Cloud) works for both.

type Serve = Pick<TailscaleServeStatus, 'state' | 'url' | 'funnel'>
const off: Serve = { state: 'off', url: null, funnel: false }
const serve = (funnel: boolean): Serve => ({ state: 'active', url: 'https://box.tail.ts.net', funnel })
const ENDPOINTS = [
  { kind: 'loopback' as const, label: 'Localhost', host: '127.0.0.1', port: 4000 },
  { kind: 'lan' as const, label: 'Wi-Fi (192.168.1.20)', host: '192.168.1.20', port: 4000 },
  { kind: 'lan' as const, label: 'bridge0 (10.0.0.2)', host: '10.0.0.2', port: 4000 },
  { kind: 'tailnet' as const, label: 'Tailnet (100.64.0.9)', host: '100.64.0.9', port: 4000 },
]

describe('the addresses of this host', () => {
  test('every address the host has, the widest reach first; one for each endpoint kind', () => {
    expect(hostAddressesOf({ tunnel: 'https://h1.solus.dev', serve: serve(false), publicAddress: 'https://solus.example.com/', endpoints: ENDPOINTS })).toEqual([
      { source: 'solus', reach: 'internet', origin: 'https://h1.solus.dev' },
      { source: 'custom', reach: 'internet', origin: 'https://solus.example.com' },
      { source: 'tailscale-serve', reach: 'tailnet', origin: 'https://box.tail.ts.net' },
      { source: 'tailnet', reach: 'tailnet', origin: 'http://100.64.0.9:4000' },
      { source: 'lan', reach: 'lan', origin: 'http://192.168.1.20:4000' },
      { source: 'localhost', reach: 'local', origin: 'http://localhost:4000' },
    ])
  })

  test('Funnel and Serve are one mapping: with Funnel on, it is listed once, as Funnel', () => {
    const sources = hostAddressesOf({ tunnel: null, serve: serve(true), publicAddress: '', endpoints: [] }).map((address) => address.source)
    expect(sources).toEqual(['tailscale-funnel'])
    expect(hostAddressesOf({ tunnel: null, serve: off, publicAddress: '', endpoints: [] })).toEqual([])
  })

  test('the Tailscale and network facts are read once for a while, and again after a change', async () => {
    let serveReads = 0
    let tunnel: string | null = null
    let funnel = false
    let clock = 0
    const addresses = new HostAddresses({
      tunnel: () => tunnel,
      serve: async () => { serveReads++; return serve(funnel) },
      publicAddress: () => '',
      endpoints: async () => [],
      cloudForwarder: () => null,
    }, () => clock)
    await addresses.list()
    tunnel = 'https://h1.solus.dev'
    funnel = true
    // The tunnel is read at each call; the Serve status comes from the cache.
    expect((await addresses.list()).map((address) => address.source)).toEqual(['solus', 'tailscale-serve'])
    expect(serveReads).toBe(1)
    // The person turned on Funnel through Solus: the next read sees it at once.
    addresses.invalidate()
    expect((await addresses.list()).map((address) => address.source)).toEqual(['solus', 'tailscale-funnel'])
    funnel = false
    clock += 60_000
    expect((await addresses.list()).map((address) => address.source)).toEqual(['solus', 'tailscale-serve'])
    expect(serveReads).toBe(3)
  })

  test('a read that started before a change does not fill the cache with the old facts', async () => {
    let release: (value: Serve) => void = () => {}
    let funnel = false
    const addresses = new HostAddresses({
      tunnel: () => null,
      serve: () => funnel ? Promise.resolve(serve(true)) : new Promise<Serve>((resolve) => { release = resolve }),
      publicAddress: () => '',
      endpoints: async () => [],
      cloudForwarder: () => null,
    })
    const stale = addresses.list()
    funnel = true
    addresses.invalidate()
    release(serve(false))
    await stale
    expect((await addresses.list()).map((address) => address.source)).toEqual(['tailscale-funnel'])
  })
})

describe('the address a request came through', () => {
  afterEach(() => {
    settings.setHostConfig({ publicAddress: '' })
    setOwnMagicDnsName(null)
  })

  test('the tunnel, Funnel, and the own ingress come first: they are the internet ones', () => {
    settings.setHostConfig({ publicAddress: 'https://solus.example.com' })
    expect(addressSourceOf('127.0.0.1', { host: 'localhost:4000' }, true)).toBe('solus')
    expect(addressSourceOf('127.0.0.1', { host: 'box.tail.ts.net', 'tailscale-funnel-request': '?1' }, false)).toBe('tailscale-funnel')
    expect(addressSourceOf('192.168.1.5', { host: 'solus.example.com' }, false)).toBe('custom')
    expect(addressSourceOf('127.0.0.1', { host: 'localhost:4000', 'x-forwarded-host': 'solus.example.com' }, false)).toBe('custom')
  })

  test('loopback is Tailscale Serve through its proxy, else this machine; a peer is the tailnet or the local network', () => {
    setOwnMagicDnsName('box.tail.ts.net')
    expect(addressSourceOf('127.0.0.1', { host: 'box.tail.ts.net' }, false)).toBe('tailscale-serve')
    expect(addressSourceOf('::1', { host: 'localhost:4000', 'x-forwarded-proto': 'https' }, false)).toBe('tailscale-serve')
    expect(addressSourceOf('127.0.0.1', { host: 'localhost:4000' }, false)).toBe('localhost')
    expect(addressSourceOf('100.101.2.3', { host: '100.64.0.9:4000' }, false)).toBe('tailnet')
    expect(addressSourceOf('::ffff:100.64.0.1', { host: '100.64.0.9:4000' }, false)).toBe('tailnet')
    expect(addressSourceOf('fd7a:115c:a1e0::1', { host: 'box:4000' }, false)).toBe('tailnet')
    expect(addressSourceOf('192.168.1.5', { host: '192.168.1.20:4000' }, false)).toBe('lan')
    // 100.128.0.0 is outside Tailscale's range.
    expect(addressSourceOf('100.128.0.1', { host: '192.168.1.20:4000' }, false)).toBe('lan')
  })
})
