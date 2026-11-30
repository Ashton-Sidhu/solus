import type { WebhookSenderId } from './webhook-senders'

/** An Iconify mark, and the one brand colour of a glyph that has one; null takes the text colour. */
export interface WebhookSenderLogo {
  icon: string
  color: string | null
}

/**
 * The mark of each known webhook sender, as an Iconify name from the build-time
 * subset (`scripts/vite-icon-collections.ts`), so it renders offline. A
 * full-colour `logos:` mark where it reads in both themes; a `simple-icons:`
 * glyph, which takes the text colour, where the brand mark is near black. This
 * module imports no runtime code: the Vite config reads it.
 */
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

/** Null for a sender with no brand: another service, or no verification. */
export function webhookSenderLogo(id: WebhookSenderId): WebhookSenderLogo | null {
  return WEBHOOK_SENDER_LOGOS.get(id) ?? null
}

/** Registered in the build-time Iconify subset. */
export const WEBHOOK_SENDER_LOGO_NAMES: string[] = [...WEBHOOK_SENDER_LOGOS.values()].map((logo) => logo.icon)
