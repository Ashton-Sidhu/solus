import type { AppAddress, AppAddressSource } from '@solus/contracts/host-api'
import type { AppAddressTests, AppEndpoint } from '../../../contexts/connections/connections.store.svelte'
import { isHairpinReason, type AppAddressReach } from './app-addresses'
import { outsideAppAddress, type OutsideAppAddressKind } from './outside-apps'

export type OutsideAppGate =
  | { kind: 'checking'; testSource: AppAddressSource | null }
  | { kind: 'no-address'; reach: AppAddressReach }
  | { kind: 'offline'; where: 'host' | 'address'; address: AppAddress | null; reason: string; canGoOn: boolean }
  | { kind: 'open'; mcpUrl: string; address: AppAddress | null; warning: string | null }

export interface OutsideAppGateInput {
  addressKind: OutsideAppAddressKind
  endpoint: AppEndpoint | null
  endpointError: string | null
  addressTests: AppAddressTests
  acceptedUrl: string | null
}

export function resolveOutsideAppGate(input: OutsideAppGateInput): OutsideAppGate {
  const { endpoint } = input
  if (input.endpointError !== null) return { kind: 'offline', where: 'host', address: null, reason: input.endpointError, canGoOn: false }
  if (!endpoint) return { kind: 'checking', testSource: null }
  const chosen = outsideAppAddress(input.addressKind, endpoint)
  if (chosen && (!chosen.address || input.addressKind === 'any-or-local')) return { kind: 'open', mcpUrl: chosen.url, address: chosen.address, warning: null }
  if (chosen?.address) return testedAddressGate(chosen.address, input.addressTests[chosen.address.source], input.acceptedUrl)
  return { kind: 'no-address', reach: input.addressKind === 'internet' ? 'internet' : 'internet-or-tailnet' }
}

function testedAddressGate(address: AppAddress, test: AppAddressTests[AppAddressSource], acceptedUrl: string | null): OutsideAppGate {
  if (!test || test.url !== address.url) return { kind: 'checking', testSource: address.source }
  if (test.kind === 'running') return { kind: 'checking', testSource: null }
  if (test.kind === 'error') return { kind: 'offline', where: 'address', address, reason: `The address test could not run: ${test.message}`, canGoOn: false }
  if (test.reachable) return { kind: 'open', mcpUrl: address.url, address, warning: null }
  const reason = test.reason ?? 'The address does not answer.'
  const canGoOn = isHairpinReason(reason)
  if (canGoOn && acceptedUrl === address.url) return { kind: 'open', mcpUrl: address.url, address, warning: reason }
  return { kind: 'offline', where: 'address', address, reason, canGoOn }
}
