import type { AppAddress } from '@solus/contracts/host-api'
import { appAddressesOf, appAddressSourceLabel, cloudAppAddress } from './app-addresses'
import type { AppAddressTestState, HostAccessState } from './host-access'

export type OutsideAppGate =
  | { kind: 'checking'; step: 'host' | 'address' }
  | { kind: 'no-address'; hasTailnetAddress: boolean }
  | { kind: 'unreachable'; address: AppAddress; reason: string }
  | { kind: 'offline'; reason: string }
  | { kind: 'open'; address: AppAddress }

export function outsideAppGate(input: {
  access: HostAccessState
  addressTest: AppAddressTestState | null
}): OutsideAppGate {
  const { access } = input
  if (access.kind === 'error') return { kind: 'offline', reason: access.message }
  if (access.kind !== 'loaded') return { kind: 'checking', step: 'host' }
  if (access.appEndpointError) return { kind: 'offline', reason: access.appEndpointError }
  const addresses = access.appEndpoint ? appAddressesOf(access.appEndpoint) : []
  const address = cloudAppAddress(addresses)
  if (address === null) {
    return {
      kind: 'no-address',
      hasTailnetAddress: addresses.some((entry) => entry.reach === 'tailnet'),
    }
  }
  const test = input.addressTest?.url === address.url ? input.addressTest : null
  if (test === null || test.kind === 'running') return { kind: 'checking', step: 'address' }
  if (test.kind === 'error') return { kind: 'unreachable', address, reason: test.message }
  if (!test.reachable) return { kind: 'unreachable', address, reason: test.reason ?? 'The address did not answer.' }
  return { kind: 'open', address }
}

export function addressToTest(gate: OutsideAppGate, access: HostAccessState): AppAddress | null {
  if (gate.kind !== 'checking' || gate.step !== 'address' || access.kind !== 'loaded' || !access.appEndpoint) return null
  return cloudAppAddress(appAddressesOf(access.appEndpoint))
}

export interface OutsideAppWay {
  label: string
  detail: string
}

export interface OutsideAppGateMessage {
  title: string
  lines: string[]
  ways: OutsideAppWay[]
  showsAddressField: boolean
  canCheckAgain: boolean
}

export function outsideAppGateMessage(
  gate: Exclude<OutsideAppGate, { kind: 'open' }>,
  hostName: string,
  options: { appName: string | null; mayChangeHostSettings: boolean },
): OutsideAppGateMessage {
  const none = { ways: [], showsAddressField: false }
  switch (gate.kind) {
    case 'checking':
      return {
        title: gate.step === 'host' ? `Reading the addresses of ${hostName}…` : `Testing the address of ${hostName}…`,
        lines: [],
        ...none,
        canCheckAgain: false,
      }
    case 'no-address': {
      const target = options.appName ?? 'cloud apps'
      return {
        title: options.appName ? `${options.appName} needs an internet address` : 'Cloud apps need an internet address',
        lines: [
          gate.hasTailnetAddress
            ? `${hostName} can only be reached on your devices now. Pick one way to open it to ${target}.`
            : `${hostName} has no address on the internet. Pick one way to open it to ${target}.`,
        ],
        ways: [
          {
            label: 'Tailscale Funnel',
            detail: gate.hasTailnetAddress
              ? `Tailscale Serve is on for your devices. Turn on Funnel in Solus on ${hostName}, then check again here.`
              : `Turn on Funnel in Solus on ${hostName}, then check again here.`,
          },
          {
            label: 'Your own address',
            detail: options.mayChangeHostSettings
              ? 'An https proxy or tunnel you run'
              : `The owner of ${hostName} sets it in the host settings`,
          },
        ],
        showsAddressField: options.mayChangeHostSettings,
        canCheckAgain: true,
      }
    }
    case 'unreachable': {
      const isOwnAddress = gate.address.source === 'custom'
      return {
        title: gate.address.source === 'tailscale-funnel' ? 'Could not verify the Tailscale Funnel address' : `${hostName} does not answer at its address`,
        lines: [
          `${gate.address.url} (${appAddressSourceLabel(gate.address.source)})`,
          gate.reason,
          ...(isOwnAddress && !options.mayChangeHostSettings ? [`The owner of ${hostName} sets this address in the host settings.`] : []),
        ],
        ways: [],
        showsAddressField: isOwnAddress && options.mayChangeHostSettings,
        canCheckAgain: true,
      }
    }
    case 'offline':
      return { title: `${hostName} cannot be read`, lines: [gate.reason], ...none, canCheckAgain: true }
  }
}
