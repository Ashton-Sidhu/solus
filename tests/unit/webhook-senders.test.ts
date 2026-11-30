import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { emptyVerificationDraft, verificationFromDraft } from '@solus/workspace-ui/components/webhooks/lib/webhook-draft'
import { WEBHOOK_SENDERS, senderOf, verificationForSender, webhookSender } from '@solus/workspace-ui/components/webhooks/lib/webhook-senders'
import { renderSignedText, verifyRequest } from '@solus/server/execution/webhooks/verification'
import { requestData } from '@solus/server/execution/webhooks/request-data'

// WHY (docs/webhooks.md): choosing a sender replaces a page of signature fields
// with one secret field. A preset that is wrong in one character makes every
// real delivery fail verification, so each one is checked here against a
// request signed the way that sender signs it, through the host's own check.

function draftFor(id: Parameters<typeof webhookSender>[0], secret: string) {
  return verificationForSender(webhookSender(id), { ...emptyVerificationDraft(), secret })
}

async function verifies(id: Parameters<typeof webhookSender>[0], headers: [string, string][], body: string, secret: string, now: number): Promise<boolean> {
  const parsed = verificationFromDraft(draftFor(id, secret), null)
  if (!parsed.ok) throw new Error(parsed.error)
  const { secret: _secret, secretEncoding: _encoding, ...verification } = parsed.value
  const result = await verifyRequest(verification, requestData('POST', headers, [], Buffer.from(body)), { secret: Buffer.from(secret), now })
  return result.ok
}

describe('webhook sender presets', () => {
  const secret = 'shh-secret'
  const body = '{"id":"evt_1","action":"opened"}'
  const now = Date.now()
  const seconds = String(Math.floor(now / 1000))
  const hex = (text: string) => createHmac('sha256', secret).update(text).digest('hex')

  test('every preset with a scheme gives a verification the host accepts', () => {
    for (const sender of WEBHOOK_SENDERS) {
      if (!sender.verification || sender.id === 'none') continue
      expect(verificationFromDraft(draftFor(sender.id, secret), null).ok).toBe(true)
    }
  })

  test('GitHub, Linear, Sentry, and Shopify sign the raw body', async () => {
    expect(await verifies('github', [['x-hub-signature-256', `sha256=${hex(body)}`]], body, secret, now)).toBe(true)
    expect(await verifies('linear', [['linear-signature', hex(body)]], body, secret, now)).toBe(true)
    expect(await verifies('sentry', [['sentry-hook-signature', hex(body)]], body, secret, now)).toBe(true)
    const base64 = createHmac('sha256', secret).update(body).digest('base64')
    expect(await verifies('shopify', [['x-shopify-hmac-sha256', base64]], body, secret, now)).toBe(true)
    expect(await verifies('github', [['x-hub-signature-256', `sha256=${hex('other')}`]], body, secret, now)).toBe(false)
  })

  test('Stripe and Slack sign the timestamp with the body', async () => {
    const stripe = `t=${seconds},v1=${hex(`${seconds}.${body}`)}`
    expect(await verifies('stripe', [['stripe-signature', stripe]], body, secret, now)).toBe(true)
    expect(renderSignedText(webhookSender('stripe').verification!.signedText!, requestData('POST', [['stripe-signature', stripe]], [], Buffer.from(body)))?.toString()).toBe(`${seconds}.${body}`)
    const slack = `v0=${hex(`v0:${seconds}:${body}`)}`
    expect(await verifies('slack', [['x-slack-signature', slack], ['x-slack-request-timestamp', seconds]], body, secret, now)).toBe(true)
    // An old request fails.
    const old = String(Math.floor(now / 1000) - 3600)
    expect(await verifies('slack', [['x-slack-signature', `v0=${hex(`v0:${old}:${body}`)}`], ['x-slack-request-timestamp', old]], body, secret, now)).toBe(false)
  })

  test('GitLab sends its secret token in a header', async () => {
    expect(await verifies('gitlab', [['x-gitlab-token', secret]], body, secret, now)).toBe(true)
    expect(await verifies('gitlab', [['x-gitlab-token', 'wrong']], body, secret, now)).toBe(false)
  })

  test('a saved verification shows the sender it was made for, and anything else is another service', () => {
    for (const sender of WEBHOOK_SENDERS) {
      if (sender.verification) expect(senderOf(draftFor(sender.id, ''))).toBe(sender.id)
    }
    const changed = { ...draftFor('github', ''), signaturePrefix: '' }
    expect(senderOf(changed)).toBe('custom')
    expect(senderOf(emptyVerificationDraft())).toBe('custom')
  })

  test('choosing a sender keeps the secret that was typed', () => {
    expect(verificationForSender(webhookSender('linear'), { ...emptyVerificationDraft(), secret: 'typed' }).secret).toBe('typed')
  })
})

// WHY: a step's check mark tells the person what is left before Create works.
// It must follow exactly what a save needs, or it says done while Create fails.
describe('the editor step check marks', () => {
  test('each step is complete when a save has what it needs from it', async () => {
    const { completedEditorSteps, newWebhookDraft } = await import('@solus/workspace-ui/components/webhooks/lib/webhook-draft')
    const draft = newWebhookDraft(null, 'a1')
    expect(completedEditorSteps(draft, null)).toEqual({ name: false, sender: false, actions: false })
    draft.name = 'GitHub'
    draft.verification = verificationForSender(webhookSender('github'), draft.verification)
    expect(completedEditorSteps(draft, null).sender).toBe(false)
    draft.verification.secret = 'shh'
    draft.actions[0] = { ...draft.actions[0], type: 'send_to_session', sessionId: 's1', template: 'Hi' }
    expect(completedEditorSteps(draft, null)).toEqual({ name: true, sender: true, actions: true })
  })
})
