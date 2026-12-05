import type { AppAddress, AppAddressSource } from '@solus/contracts/host-api'
import { HOST_CONFIG_FIELDS } from '@solus/contracts/host-config'
import type { HostAppEndpoint } from './host-access'


const CLOUD_APP_SOURCES: readonly AppAddressSource[] = ['solus', 'tailscale-funnel', 'custom']

export function appAddressesOf(endpoint: HostAppEndpoint): AppAddress[] {
  const listed = endpoint.addresses as AppAddress[] | undefined
  if (listed) return listed
  return endpoint.publicUrl ? [{ source: 'solus', url: endpoint.publicUrl, reach: 'internet' }] : []
}

export function cloudAppAddress(addresses: readonly AppAddress[]): AppAddress | null {
  for (const source of CLOUD_APP_SOURCES) {
    const address = addresses.find((entry) => entry.source === source && entry.reach === 'internet')
    if (address) return address
  }
  return null
}



export function appReachOf(addresses: readonly AppAddress[]) {
  const anywhere = cloudAppAddress(addresses)
  return {
    anywhere,
    devices: anywhere ? null : addresses.find((entry) => entry.reach === 'tailnet') ?? null,
  }
}

export function shortAppAddress(url: string): string {
  return url.replace(/^https?:\/\//, '')
}

export function appAddressSourceLabel(source: AppAddressSource): string {
  switch (source) {
    case 'solus': return 'Solus account'
    case 'tailscale-funnel': return 'Tailscale Funnel'
    case 'tailscale-serve': return 'Tailscale Serve'
    case 'custom': return 'Your own address'
  }
}

export function appAddressReachLabel(reach: AppAddress['reach']): string {
  return reach === 'internet' ? 'Internet' : 'Your tailnet only'
}

export function publicAddressInput(text: string): { ok: true; value: string } | { ok: false; message: string } {
  const parsed = HOST_CONFIG_FIELDS.publicAddress.patch.safeParse(text.trim())
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, message: 'Enter an https address, such as https://solus.example.com.' }
}
