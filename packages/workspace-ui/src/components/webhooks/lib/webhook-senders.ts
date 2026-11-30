import { emptyVerificationDraft, type ValueSourceDraft, type VerificationDraft } from './webhook-draft'

/**
 * The senders the webhook editor knows (docs/webhooks.md): choosing one fills
 * how Solus checks its requests, so the person only pastes the secret. Each
 * value follows the sender's own documentation. `custom` shows every field, and
 * `none` asks why the sender cannot sign.
 */
export type WebhookSenderId =
  | 'github'
  | 'stripe'
  | 'linear'
  | 'slack'
  | 'shopify'
  | 'sentry'
  | 'gitlab'
  | 'standard_webhooks'
  | 'custom'
  | 'none'

export interface WebhookSender {
  id: WebhookSenderId
  label: string
  /** One short line under the label. */
  hint: string
  /** Where the person finds the secret; null when the sender has none. */
  secretHelp: string | null
  /** The replay key the sender's delivery ID gives; empty when it sends none. */
  replayKey: string
  /** The verification fields the sender needs, without the secret. Null for `custom`, which keeps what was typed. */
  verification: Partial<VerificationDraft> | null
}

const header = (name: string): ValueSourceDraft => ({ kind: 'header', name, key: '', separator: '' })
const headerPart = (name: string, key: string): ValueSourceDraft => ({ kind: 'header_part', name, key, separator: ',' })
const hmacSha256 = (signedText: string, signatureSource: ValueSourceDraft, signatureEncoding: 'hex' | 'base64', signaturePrefix = ''): Partial<VerificationDraft> => ({
  scheme: 'hmac',
  algorithm: 'sha256',
  secretEncoding: 'text',
  signedText,
  signatureSource,
  signatureEncoding,
  signaturePrefix,
  signatureListSeparator: '',
  hasTimestamp: false,
})

export const WEBHOOK_SENDERS: readonly WebhookSender[] = [
  {
    id: 'github',
    label: 'GitHub',
    hint: 'Repository and organization webhooks',
    secretHelp: 'The secret you type in the webhook settings on GitHub.',
    replayKey: '{{headers.x-github-delivery}}',
    verification: hmacSha256('{{body}}', header('x-hub-signature-256'), 'hex', 'sha256='),
  },
  {
    id: 'stripe',
    label: 'Stripe',
    hint: 'Payment and account events',
    secretHelp: 'The signing secret of the endpoint, in Stripe → Developers → Webhooks. It starts with whsec_.',
    replayKey: '{{body.id}}',
    verification: {
      ...hmacSha256('{{headers.stripe-signature|t}}.{{body}}', headerPart('stripe-signature', 'v1'), 'hex'),
      hasTimestamp: true,
      timestampSource: headerPart('stripe-signature', 't'),
      timestampTolerance: '300',
    },
  },
  {
    id: 'linear',
    label: 'Linear',
    hint: 'Issue and project changes',
    secretHelp: 'The signing secret that Linear shows for the webhook in Settings → API.',
    replayKey: '{{headers.linear-delivery}}',
    verification: hmacSha256('{{body}}', header('linear-signature'), 'hex'),
  },
  {
    id: 'slack',
    label: 'Slack',
    hint: 'Events API and interactivity',
    secretHelp: 'The signing secret of your Slack app, in Basic Information.',
    replayKey: '',
    verification: {
      ...hmacSha256('v0:{{headers.x-slack-request-timestamp}}:{{body}}', header('x-slack-signature'), 'hex', 'v0='),
      hasTimestamp: true,
      timestampSource: header('x-slack-request-timestamp'),
      timestampTolerance: '300',
    },
  },
  {
    id: 'shopify',
    label: 'Shopify',
    hint: 'Store and order events',
    secretHelp: 'The client secret of your app, or the key that the store shows under Notifications → Webhooks.',
    replayKey: '{{headers.x-shopify-webhook-id}}',
    verification: hmacSha256('{{body}}', header('x-shopify-hmac-sha256'), 'base64'),
  },
  {
    id: 'sentry',
    label: 'Sentry',
    hint: 'Issues and alerts from an integration',
    secretHelp: 'The client secret of your Sentry integration.',
    replayKey: '{{headers.request-id}}',
    verification: hmacSha256('{{body}}', header('sentry-hook-signature'), 'hex'),
  },
  {
    id: 'gitlab',
    label: 'GitLab',
    hint: 'Project and group webhooks',
    secretHelp: 'The secret token you type in the webhook settings on GitLab.',
    replayKey: '{{headers.x-gitlab-event-uuid}}',
    verification: { scheme: 'token', source: header('x-gitlab-token') },
  },
  {
    id: 'standard_webhooks',
    label: 'Standard Webhooks',
    hint: 'Svix, Resend, Clerk, and others',
    secretHelp: 'The signing secret of the endpoint. It starts with whsec_.',
    replayKey: '{{headers.webhook-id}}',
    verification: { scheme: 'standard_webhooks' },
  },
  {
    id: 'custom',
    label: 'Another service',
    hint: 'Set how its requests are signed',
    secretHelp: null,
    replayKey: '',
    verification: null,
  },
  {
    id: 'none',
    label: 'No verification',
    hint: 'Only for a sender that sends nothing to check',
    secretHelp: null,
    replayKey: '',
    verification: { scheme: 'none' },
  },
]

export function webhookSender(id: WebhookSenderId): WebhookSender {
  return WEBHOOK_SENDERS.find((sender) => sender.id === id)!
}

/** The verification a chosen sender gives: its fields, with the secret and reason the person typed kept. */
export function verificationForSender(sender: WebhookSender, current: VerificationDraft): VerificationDraft {
  if (!sender.verification) return current
  return { ...emptyVerificationDraft(), ...structuredClone(sender.verification), secret: current.secret, reason: current.reason }
}

function sameSource(a: ValueSourceDraft, b: ValueSourceDraft | undefined): boolean {
  return !!b && a.kind === b.kind && a.name === b.name && a.key === b.key && a.separator === b.separator
}

/**
 * The sender a saved verification matches, so editing a webhook shows the sender
 * it was made for; `custom` when it matches none. The secret is never compared:
 * the host does not give it back.
 */
export function senderOf(draft: VerificationDraft): WebhookSenderId {
  if (draft.scheme === '') return 'custom'
  const match = WEBHOOK_SENDERS.find(({ verification }) => {
    if (!verification || verification.scheme !== draft.scheme) return false
    if (draft.scheme === 'none' || draft.scheme === 'standard_webhooks') return true
    if (draft.scheme === 'token') return sameSource(draft.source, verification.source)
    return draft.algorithm === verification.algorithm
      && draft.signedText === verification.signedText
      && sameSource(draft.signatureSource, verification.signatureSource)
      && draft.signatureEncoding === verification.signatureEncoding
      && draft.signaturePrefix === (verification.signaturePrefix ?? '')
      && draft.hasTimestamp === (verification.hasTimestamp ?? false)
  })
  return match?.id ?? 'custom'
}
