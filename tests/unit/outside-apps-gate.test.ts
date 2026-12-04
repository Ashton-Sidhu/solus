import { describe, expect, test } from 'bun:test'
import type { AppAddress } from '@solus/contracts/host-api'
import type { AppAddressTests, AppEndpoint } from '@solus/workspace-ui/contexts/connections/connections.store.svelte'
import {
  resolveOutsideAppGate,
  type OutsideAppGateInput,
} from '@solus/workspace-ui/components/connections/lib/outside-apps-gate'

// The gate of an open row of "Use Solus from your other apps" (after T3 Code's
// resolveMcpGate; plans/035 §0.8). What a person would notice going wrong: a
// cloud app sent a tailnet address it cannot reach, or an address that does not
// answer; a host with Tailscale or its own address stopped because it has no
// Solus account; an app on their own computer blocked by an address it does not
// need; a dialog that spins forever; and a hairpin failure that blocks an app
// that could reach the host.

const LOCAL = 'http://localhost:4810/mcp'
const SOLUS: AppAddress = { source: 'solus', url: 'https://h-1.solus.dev/mcp', reach: 'internet' }
const FUNNEL: AppAddress = { source: 'tailscale-funnel', url: 'https://box.tail1.ts.net/mcp', reach: 'internet' }
const SERVE: AppAddress = { source: 'tailscale-serve', url: 'https://box.tail1.ts.net/mcp', reach: 'tailnet' }
const CUSTOM: AppAddress = { source: 'custom', url: 'https://solus.example.com/mcp', reach: 'internet' }
const endpointWith = (...addresses: AppAddress[]): AppEndpoint => ({ localUrl: LOCAL, publicUrl: addresses.find((a) => a.reach === 'internet')?.url ?? null, addresses })
const LOCAL_ONLY = endpointWith()
const WITH_TUNNEL = endpointWith(SOLUS)

const passed = (address: AppAddress): AppAddressTests => ({ [address.source]: { kind: 'done', url: address.url, reachable: true, reason: null, checkedAt: 1 } })
const failed = (address: AppAddress, reason: string | null): AppAddressTests => ({ [address.source]: { kind: 'done', url: address.url, reachable: false, reason, checkedAt: 1 } })

function gate(overrides: Partial<OutsideAppGateInput>) {
  return resolveOutsideAppGate({
    addressKind: 'internet',
    endpoint: WITH_TUNNEL,
    endpointError: null,
    addressTests: passed(SOLUS),
    acceptedUrl: null,
    ...overrides,
  })
}

describe('a cloud app, which needs an internet address', () => {
  test('opens on the Solus address once the host tested it, and names its source', () => {
    expect(gate({})).toEqual({ kind: 'open', mcpUrl: SOLUS.url, address: SOLUS, warning: null })
  })

  test('waits for the test of the chosen address, and asks for one when none ran for its current url', () => {
    expect(gate({ addressTests: {} })).toEqual({ kind: 'checking', testSource: 'solus' })
    expect(gate({ addressTests: { solus: { kind: 'running', url: SOLUS.url } } })).toEqual({ kind: 'checking', testSource: null })
    // A test of an older address (the person changed their own address) proves nothing.
    expect(gate({ endpoint: endpointWith(CUSTOM), addressTests: { custom: { kind: 'done', url: 'https://old.example.com/mcp', reachable: true, reason: null, checkedAt: 1 } } }))
      .toEqual({ kind: 'checking', testSource: 'custom' })
  })

  test('a failed test shows the reason, and the person checks again', () => {
    expect(gate({ addressTests: failed(SOLUS, 'The tunnel connector stopped.') })).toEqual({ kind: 'offline', where: 'address', address: SOLUS, reason: 'The tunnel connector stopped.', canGoOn: false })
    expect(gate({ addressTests: { solus: { kind: 'error', url: SOLUS.url, message: 'timeout' } } })).toMatchObject({ kind: 'offline', reason: 'The address test could not run: timeout', canGoOn: false })
    expect(gate({ addressTests: failed(SOLUS, null) })).toMatchObject({ reason: 'The address does not answer.' })
  })

  test('a hairpin failure lets the person go on, with a warning, only for the address they accepted', () => {
    const hairpin = failed(FUNNEL, 'The host cannot reach its own address (hairpin NAT).')
    const input = { endpoint: endpointWith(FUNNEL), addressTests: hairpin }
    expect(gate(input)).toMatchObject({ kind: 'offline', canGoOn: true })
    expect(gate({ ...input, acceptedUrl: FUNNEL.url })).toEqual({ kind: 'open', mcpUrl: FUNNEL.url, address: FUNNEL, warning: 'The host cannot reach its own address (hairpin NAT).' })
    expect(gate({ ...input, acceptedUrl: 'https://other.example/mcp' })).toMatchObject({ kind: 'offline' })
  })

  test('a host with no Solus account opens on Tailscale Funnel or its own address', () => {
    expect(gate({ endpoint: endpointWith(FUNNEL), addressTests: passed(FUNNEL) })).toMatchObject({ kind: 'open', address: FUNNEL })
    expect(gate({ endpoint: endpointWith(CUSTOM), addressTests: passed(CUSTOM) })).toMatchObject({ kind: 'open', address: CUSTOM })
  })

  test('prefers Solus, then Funnel, then the own address', () => {
    expect(gate({ endpoint: endpointWith(CUSTOM, FUNNEL, SOLUS) })).toMatchObject({ address: SOLUS })
    expect(gate({ endpoint: endpointWith(CUSTOM, FUNNEL), addressTests: passed(FUNNEL) })).toMatchObject({ address: FUNNEL })
  })

  test('Tailscale Serve alone does not reach a cloud app: the person gets the three ways', () => {
    expect(gate({ endpoint: endpointWith(SERVE) })).toEqual({ kind: 'no-address', reach: 'internet' })
  })

  test('a host that does not answer is offline, not checking forever', () => {
    expect(gate({ endpoint: null, endpointError: 'Host is offline' })).toEqual({ kind: 'offline', where: 'host', address: null, reason: 'Host is offline', canGoOn: false })
  })

  test('checks until the addresses and the link are read', () => {
    expect(gate({ endpoint: null })).toEqual({ kind: 'checking', testSource: null })
    expect(gate({ endpoint: LOCAL_ONLY })).toEqual({ kind: 'no-address', reach: 'internet' })
  })

})

describe('an app on another computer than the host', () => {
  test('can use Tailscale Serve on the tailnet, after it is tested', () => {
    expect(gate({ addressKind: 'internet-or-tailnet', endpoint: endpointWith(SERVE), addressTests: passed(SERVE) })).toEqual({ kind: 'open', mcpUrl: SERVE.url, address: SERVE, warning: null })
  })

  test('prefers an internet address to the tailnet one', () => {
    expect(gate({ addressKind: 'internet-or-tailnet', endpoint: endpointWith(SERVE, CUSTOM), addressTests: passed(CUSTOM) })).toMatchObject({ address: CUSTOM })
  })

  test('with no address at all, gets the three ways for any reach', () => {
    expect(gate({ addressKind: 'internet-or-tailnet', endpoint: LOCAL_ONLY })).toMatchObject({ kind: 'no-address', reach: 'internet-or-tailnet' })
  })
})

describe('an app on the host computer', () => {
  test('skips every address gate and gets the local address', () => {
    expect(gate({ addressKind: 'local', endpoint: LOCAL_ONLY, addressTests: {} })).toEqual({ kind: 'open', mcpUrl: LOCAL, address: null, warning: null })
  })

  test('Something else gets another address when the host has one, else the local one, with no test', () => {
    expect(gate({ addressKind: 'any-or-local', addressTests: {} })).toEqual({ kind: 'open', mcpUrl: SOLUS.url, address: SOLUS, warning: null })
    expect(gate({ addressKind: 'any-or-local', endpoint: LOCAL_ONLY })).toEqual({ kind: 'open', mcpUrl: LOCAL, address: null, warning: null })
  })

  test('still waits for the host to answer', () => {
    expect(gate({ addressKind: 'local', endpoint: null })).toMatchObject({ kind: 'checking' })
  })
})
