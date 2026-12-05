import { HOST_ADDRESS_SOURCES, type HostAddressSource } from '@solus/contracts/host-addresses'
import type { HostWebhookSettings, Webhook, WebhookReach, WebhookUrl } from '@solus/contracts/webhooks'

export const REACHABILITY_TEXT = {
  heldWhileOffline: 'Requests wait in Solus Cloud for up to 24 hours while this host is offline.',
  failWhileOffline: 'Requests fail while this host is offline.',
  direct: 'Solus cannot hold requests at these addresses. Keep this host reachable.',
  noUrl: 'This webhook has no URL now. Add an address that this host has.',
} as const

export function webhookReachabilityText(
  webhook: Pick<Webhook, 'addresses' | 'reach'>,
  settings: HostWebhookSettings | undefined,
): string | null {
  if (webhook.reach === 'none') return REACHABILITY_TEXT.noUrl
  if (!webhook.addresses.includes('solus')) return REACHABILITY_TEXT.direct
  if (!settings) return null
  if (!settings.linked) return REACHABILITY_TEXT.direct
  if (settings.holdWhileOffline === true) return REACHABILITY_TEXT.heldWhileOffline
  return REACHABILITY_TEXT.failWhileOffline
}

export function reachLabel(reach: WebhookReach): string {
  switch (reach) {
    case 'internet': return 'Internet'
    case 'tailnet': return 'Tailnet'
    case 'lan': return 'Local network'
    case 'local': return 'This machine'
    case 'none': return 'No URL'
  }
}

export function addressLabel(source: HostAddressSource): string {
  switch (source) {
    case 'solus': return 'Solus Cloud'
    case 'tailscale-funnel': return 'Tailscale Funnel'
    case 'custom': return 'Your own address'
    case 'tailscale-serve': return 'Tailscale Serve'
    case 'tailnet': return 'Tailnet IP'
    case 'lan': return 'Local network'
    case 'localhost': return 'Localhost'
  }
}

export function addressMissingText(source: HostAddressSource): string {
  switch (source) {
    case 'solus': return 'This address requires an organization cloud machine with an active cloud route.'
    case 'tailscale-funnel': return 'Turn on Tailscale Funnel in Settings → Sharing & access.'
    case 'custom': return 'Set your own address in Settings → Sharing & access.'
    case 'tailscale-serve': return 'Turn on Tailscale HTTPS in Settings → Sharing & access. With Funnel on, the Funnel address serves the tailnet too.'
    case 'tailnet': return 'Connect this machine to Tailscale, and let the host take connections from other devices.'
    case 'lan': return 'Let the host take connections from other devices.'
    case 'localhost': return 'The host is not listening.'
  }
}

export function addableAddresses(webhook: Pick<Webhook, 'addresses'>): HostAddressSource[] {
  return HOST_ADDRESS_SOURCES.filter((source) => !webhook.addresses.includes(source))
}

export function withAddress(webhook: Pick<Webhook, 'addresses'>, source: HostAddressSource, taken: boolean): HostAddressSource[] {
  return HOST_ADDRESS_SOURCES.filter((candidate) => candidate === source ? taken : webhook.addresses.includes(candidate))
}

export function urlAt(urls: readonly WebhookUrl[] | null, source: HostAddressSource): string | null | undefined {
  if (!urls) return undefined
  return urls.find((url) => url.source === source)?.url ?? null
}
