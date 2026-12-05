import type { AppAddress, AppAddressSource, TailscaleServeStatus } from '@solus/contracts/host-api'
import type { AppAddressTestState } from '../../../contexts/connections/connections.store.svelte'
import { tailscaleServeStateText } from './tailscale-serve'


export type AppAddressReach = 'internet' | 'internet-or-tailnet'

const ADDRESS_PREFERENCE: readonly AppAddressSource[] = ['solus', 'tailscale-funnel', 'custom', 'tailscale-serve']

export function preferredAppAddress(addresses: readonly AppAddress[], reach: AppAddressReach): AppAddress | null {
  for (const source of ADDRESS_PREFERENCE) {
    const address = addresses.find((candidate) => candidate.source === source)
    if (address && (reach === 'internet-or-tailnet' || address.reach === 'internet')) return address
  }
  return null
}

export function appAddressSourceLabel(source: AppAddressSource): string {
  switch (source) {
    case 'solus': return 'Solus Cloud'
    case 'tailscale-funnel': return 'Tailscale Funnel'
    case 'tailscale-serve': return 'Tailscale Serve'
    case 'custom': return 'Your own address'
  }
}

export function isHairpinReason(reason: string | null): boolean {
  return reason !== null && /hairpin|nat loopback/i.test(reason)
}

export function appAddressTestText(test: AppAddressTestState | undefined, url: string): string | null {
  if (!test || test.url !== url) return null
  switch (test.kind) {
    case 'running': return 'Testing…'
    case 'error': return `The test could not run: ${test.message}`
    case 'done': return test.reachable ? 'Answers from outside' : test.reason ?? 'Does not answer from outside'
  }
}

export type TailscaleWay =
  | 'unknown'
  | 'turn-on-serve'
  | 'serve-elsewhere'
  | 'serve-waiting'
  | 'turn-on-funnel'
  | 'funnel-elsewhere'
  | 'funnel-on'

export function tailscaleWay(status: TailscaleServeStatus | null, mayReachLocally: boolean): TailscaleWay {
  if (!status) return 'unknown'
  if (!status.enabled) return mayReachLocally ? 'turn-on-serve' : 'serve-elsewhere'
  if (status.state !== 'active') return 'serve-waiting'
  if (!status.funnel) return mayReachLocally ? 'turn-on-funnel' : 'funnel-elsewhere'
  return 'funnel-on'
}

export function publicAddressProblem(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === '') return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return 'Type a full address, for example https://solus.example.com.'
  }
  return url.protocol === 'https:' ? null : 'Use an https address. Apps sign in only over https.'
}


export interface HostAppAddress {
  address: AppAddress | null
  isDevicesOnly: boolean
}

export function hostAppAddress(addresses: readonly AppAddress[]): HostAppAddress {
  const internet = preferredAppAddress(addresses, 'internet')
  if (internet) return { address: internet, isDevicesOnly: false }
  const tailnet = addresses.find((address) => address.reach === 'tailnet') ?? null
  return { address: tailnet, isDevicesOnly: tailnet !== null }
}

export function shownAppAddress(url: string): string {
  return url.replace(/^https?:\/\//, '')
}

export type AddressHealth = 'answers' | 'fails' | 'untested'

export function addressHealth(test: AppAddressTestState | undefined, url: string): AddressHealth {
  if (!test || test.url !== url || test.kind === 'running') return 'untested'
  return test.kind === 'done' && test.reachable ? 'answers' : 'fails'
}

export interface TailscaleCard {
  summary: string
  action: 'turn-on' | 'check' | null
}

export function tailscaleCard(way: TailscaleWay, status: TailscaleServeStatus | null, reach: AppAddressReach, hostName: string): TailscaleCard {
  switch (way) {
    case 'unknown': return { summary: `Install Tailscale on ${hostName} and sign in.`, action: 'check' }
    case 'turn-on-serve': return {
      summary: reach === 'internet' ? 'Give cloud apps a public HTTPS address with Funnel.' : 'Give devices on your tailnet an HTTPS address with Serve.',
      action: 'turn-on',
    }
    case 'turn-on-funnel':
    case 'funnel-elsewhere': {
      if (reach === 'internet-or-tailnet') return { summary: 'Tailscale Serve is on for your devices.', action: 'check' }
      return way === 'turn-on-funnel'
        ? { summary: 'Tailscale Serve is on for your devices. Turn on Funnel to give cloud apps a public address.', action: 'turn-on' }
        : { summary: `Tailscale Serve is on for your devices. Turn on Funnel from ${hostName} itself.`, action: 'check' }
    }
    case 'serve-elsewhere': return { summary: `Turn it on from ${hostName} itself.`, action: 'check' }
    case 'serve-waiting': return { summary: `Tailscale Serve: ${status ? tailscaleServeStateText(status.state) : 'starting'}.`, action: 'check' }
    case 'funnel-on': return {
      summary: status?.url ? 'Tailscale Funnel is on. A public HTTPS address is available.' : 'Tailscale Funnel is on. Waiting for a public address.',
      action: 'check',
    }
  }
}
