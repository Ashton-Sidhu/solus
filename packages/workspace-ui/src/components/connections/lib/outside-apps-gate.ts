import type { AppAddress, AppAddressSource } from '@solus/contracts/host-api'
import type { AppAddressTests, AppEndpoint } from '../../../contexts/connections/connections.store.svelte'
import { isHairpinReason, type AppAddressReach } from './app-addresses'
import { outsideAppAddress, type OutsideAppAddressKind } from './outside-apps'

/**
 * What stands between a person and the steps of an open row of "Use Solus
 * from your other apps" (after T3 Code's `resolveMcpGate`). Only `open` lets them go on.
 *
 * The rule (plans/035 §0.8): an app on the host's computer gets the local
 * address, which the host always serves, so it skips every other gate. Any
 * other app needs one of the host's addresses that it reaches: a cloud app an
 * `internet` one, an app on another computer an `internet` or a `tailnet` one.
 * The host does not have to be linked to a Solus account: Tailscale or the
 * person's own ingress gives an address too. Before `open`, the host tests the
 * chosen address from outside.
 */
export type OutsideAppGate =
  /** `testSource`: the address the gate waits to test; null while a read or a test runs. */
  | { kind: 'checking'; testSource: AppAddressSource | null }
  /** The host has no address the app reaches: link it to Solus, use Tailscale, or use the person's own address. */
  | { kind: 'no-address'; reach: AppAddressReach }
  /**
   * The host (`where: 'host'`) or the chosen address does not answer. `canGoOn`:
   * the host could not reach its own address from itself (hairpin), which says
   * nothing about the app, so the person may go on with a warning.
   */
  | { kind: 'offline'; where: 'host' | 'address'; address: AppAddress | null; reason: string; canGoOn: boolean }
  /** `address` is null for the local one; `warning` says why the address was not proved to answer. */
  | { kind: 'open'; mcpUrl: string; address: AppAddress | null; warning: string | null }

export interface OutsideAppGateInput {
  addressKind: OutsideAppAddressKind
  /** Null until read. */
  endpoint: AppEndpoint | null
  endpointError: string | null
  /** The host's last test of each of its addresses. */
  addressTests: AppAddressTests
  /** The address the person chose to use although the host could not test it from itself. */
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

/** The host serves the address: open it once the host's own test proves that it answers. */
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
