import type { WebhookSenderId } from './webhook-senders'

export interface WebhookSenderLogo {
  icon: string
  color: string | null
}

const WEBHOOK_SENDER_LOGOS = new Map<WebhookSenderId, WebhookSenderLogo>([
  ['github', { icon: 'simple-icons:github', color: null }],
  ['stripe', { icon: 'simple-icons:stripe', color: '#635BFF' }],
  ['linear', { icon: 'logos:linear-icon', color: null }],
  ['slack', { icon: 'logos:slack-icon', color: null }],
  ['shopify', { icon: 'logos:shopify', color: null }],
  ['sentry', { icon: 'simple-icons:sentry', color: null }],
  ['gitlab', { icon: 'logos:gitlab-icon', color: null }],
  ['standard_webhooks', { icon: 'logos:webhooks', color: null }],
])

export function webhookSenderLogo(id: WebhookSenderId): WebhookSenderLogo | null {
  return WEBHOOK_SENDER_LOGOS.get(id) ?? null
}

export const WEBHOOK_SENDER_LOGO_NAMES: string[] = [...WEBHOOK_SENDER_LOGOS.values()].map((logo) => logo.icon)
