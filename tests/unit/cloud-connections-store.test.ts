import { afterEach, expect, test } from 'bun:test'
import { configureCloudAccount, webCloudAccount } from '@solus/client-core/cloud-account'
import { agentsHostWait } from '@solus/workspace-ui/components/onboarding/lib/agent-rows'
import { SvelteRunes } from './helpers/svelte-runes'

// Cloud onboarding connects GitHub, Google, and Atlassian without leaving its page
// (docs/plans/one-page-onboarding.md decision 5): the sign-in window's last page posts
// the outcome to this page, which changes at once and never trusts another origin.

const ORIGIN = 'https://app.solus.sh'
const runes = new SvelteRunes()
const realWindow = globalThis.window
afterEach(() => {
  configureCloudAccount(null)
  globalThis.window = realWindow
})

test('GitHub connects in a window, and the page learns of it from that window alone', async () => {
  let connected = false
  const session = { accessToken: async () => 'account-token', signOut: async () => true, state: () => ({ kind: 'signed-out' as const }), onChange: () => () => {} }
  configureCloudAccount(webCloudAccount(ORIGIN, session, (async (input: string | URL | Request) => {
    if (new URL(String(input)).pathname === '/v1/vault/connect') return Response.json({ kind: 'browser', url: `${ORIGIN}/oauth/vault/start?ticket=t` })
    return Response.json({ connections: connected ? [{ ref: { kind: 'provider', provider: 'github' }, material: 'oauth', status: 'connected', label: 'ada', updatedAt: 1 }] : [] })
  }) as typeof fetch))
  // SAFETY: the store reads only `location.origin` and the message listener of the page's window.
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: ORIGIN } }) as unknown as Window & typeof globalThis
  const path = runes.source('cloud-connections', 'packages/workspace-ui/src/components/onboarding/cloud-connections.store.svelte.ts', {
    '@solus/client-core/cloud-account': SvelteRunes.file('packages/client-core/src/cloud-account.ts'),
    '@solus/client-core/local-api': runes.module('local-api', 'export const localApi = { openExternal: async () => {} };'),
    '@solus/contracts/vault': SvelteRunes.file('packages/contracts/src/vault.ts'),
    'svelte/reactivity': SvelteRunes.file('node_modules/svelte/src/reactivity/index-client.js'),
  })
  const { cloudConnectionsStore: store } = await import(path) as typeof import('@solus/workspace-ui/components/onboarding/cloud-connections.store.svelte')
  const reported: string[] = []
  const stop = store.watch((provider) => reported.push(provider))
  const popup = { closed: false, location: { href: 'about:blank' }, close() { this.closed = true } }
  // SAFETY: the store reads only `closed`, `location.href`, and `close()` of the window.
  await store.connect('github', popup as unknown as Window)
  expect(popup.location.href).toBe(`${ORIGIN}/oauth/vault/start?ticket=t`)
  expect(store.signIns.get('github')?.step).toBe('open')

  // Bun's MessageEvent takes only a MessagePort as its source; the page's is a window.
  const message = (origin: string) => Object.assign(new Event('message'), { origin, data: { type: 'solus:vault-sign-in', result: 'connected' }, source: popup })
  window.dispatchEvent(message('https://evil.example'))
  expect(store.signIns.get('github')?.step).toBe('open')
  connected = true
  window.dispatchEvent(message(ORIGIN))
  expect(store.signIns.has('github')).toBe(false)
  expect(reported).toEqual(['github'])
  await store.load()
  expect(store.connected('github')).toBe(true)
  stop()
})

// An agent signs in on the cloud machine itself (docs/plans/provider-terms-compliance.md
// §3.5): the Agents step waits for the machine, and says why, before it offers a sign-in.
test('the cloud Agents step waits for its machine and says why', () => {
  expect(agentsHostWait(null, false)).toBe('Choose where your agents run first.')
  expect(agentsHostWait({ label: 'Otter', readiness: 'connecting' }, false)).toBe('Waiting for Otter to start…')
  expect(agentsHostWait({ label: 'Otter', readiness: 'offline' }, true)).toBe('Solus cannot reach Otter. Fix it in step 1.')
  expect(agentsHostWait({ label: 'Otter', readiness: 'ready' }, false)).toBeNull()
})
