import { expect, test } from 'bun:test'
import { configureCloudAccount, webCloudAccount } from '@solus/client-core/cloud-account'
import { SvelteRunes } from './helpers/svelte-runes'

test('cloud connections stay correct with no host status, survive an outage, and refresh after disconnect', async () => {
  const runes = new SvelteRunes()
  let connected = true
  let offline = false
  let seatReads = 0
  const session = {
    accessToken: async () => 'account-token', signOut: async () => true, state: () => ({ kind: 'signed-out' as const }), onChange: () => () => {},
  }
  const source = webCloudAccount('https://app.solus.sh', session, (async (input) => {
    if (String(input).endsWith('/v1/account')) return Response.json({ userId: 'ab', onboardingCompletedAt: null, activeOrganizationId: null, organizations: [] })
    seatReads++
    if (offline) return new Response(null, { status: 503 })
    return Response.json({ connections: connected ? [{ ref: { kind: 'seat', provider: 'claude-code' }, material: 'cli-login', status: 'connected', label: null, updatedAt: 5 }] : [] })
  }) as typeof fetch)
  configureCloudAccount(source)
  try {
    const stub = runes.module('host-deps', `
      export const serverConnections = { connectionFor: (id) => ({ target: { uplink: { kind: id === 'cloud' ? 'cloud' : 'personal' } } }) };
      export const localApi = { openExternal: async () => {} };
    `)
    const path = runes.source('cloud-seats', 'packages/workspace-ui/src/contexts/seats/cloud-agent-seats.store.svelte.ts', {
      '@solus/client-core/cloud-account': SvelteRunes.file('packages/client-core/src/cloud-account.ts'),
      '@solus/client-core/server-connections': stub,
      '@solus/client-core/local-api': stub,
      'svelte/reactivity': SvelteRunes.file('node_modules/svelte/src/reactivity/index-client.js'),
    })
    // Get started must see the account connection even with no execution host.
    const onboardingDeps = runes.module('onboarding-deps', `
      export { cloudAccount, startupAccountRead } from ${JSON.stringify(SvelteRunes.file('packages/client-core/src/cloud-account.ts'))};
      export { cloudAgentSeatsStore } from ${JSON.stringify(path)};
      export const serverConnections = { apiFor: () => { throw new Error('must not check a host'); } };
      export const uplinkAccountSource = () => null;
      export const serversStore = { servers: [], activeCloudServerId: null };
      export const workspaceProjectsStore = { hasLoaded: () => false };
      export const connectionsStore = {};
      export const computeChoices = () => ({ cloudHost: null, ownMachines: [], sharedMachines: [] });
      export const defaultComputeHost = () => null;
      export const createHostFailureMessage = () => '';
      export const awaitsManagedCompute = () => false;
      export const managedHostNeedsStart = () => false;
      export const ensureRepositoryCheckout = () => { throw new Error('must not reach a host'); };
    `)
    const onboardingPath = runes.source('cloud-onboarding', 'packages/workspace-ui/src/components/onboarding/cloud-onboarding.store.svelte.ts', {
      '@solus/client-core/cloud-account': onboardingDeps,
      '@solus/client-core/server-connections': onboardingDeps,
      '@solus/client-core/uplink-account': onboardingDeps,
      '../../contexts': onboardingDeps,
      './lib/cloud-compute': onboardingDeps,
      '@solus/client-core/known-host': onboardingDeps,
      '../../contexts/seats/cloud-agent-seats.store.svelte': onboardingDeps,
      '../../contexts/workspace/repository-checkout': onboardingDeps,
      '@solus/contracts/chat': SvelteRunes.file('packages/contracts/src/chat.ts'),
      '@solus/client-core/link-code-state': SvelteRunes.file('packages/client-core/src/link-code-state.ts'),
    })
    const { CloudAgentSeatsStore, usesCloudAgentSeats } = await import(path) as typeof import('@solus/workspace-ui/contexts/seats/cloud-agent-seats.store.svelte')
    const store = new CloudAgentSeatsStore()
    expect(store.connected('claude-code')).toBeNull()
    expect(usesCloudAgentSeats('cloud')).toBe(true)
    expect(usesCloudAgentSeats('personal')).toBe(false)
    await Promise.all([store.refresh(), store.refresh()])
    expect(seatReads).toBe(1)
    expect(store.connected('claude-code')).toBe(true)
    expect(store.connected('codex')).toBe(false)

    const { cloudOnboardingStore } = await import(onboardingPath) as typeof import('@solus/workspace-ui/components/onboarding/cloud-onboarding.store.svelte')
    const { cloudAgentSeatsStore } = await import(path) as typeof import('@solus/workspace-ui/contexts/seats/cloud-agent-seats.store.svelte')
    await cloudAgentSeatsStore.refresh()
    expect(cloudOnboardingStore.getStartedFacts.hasMachine).toBe(false)
    expect(cloudOnboardingStore.getStartedFacts.hasSignedInAgent).toBe(true)
    cloudOnboardingStore.reopenAt('agents')
    expect(cloudOnboardingStore.reopenedAt).toBe('agents')
    offline = true
    await store.refresh()
    expect(store.connected('claude-code')).toBe(true)
    expect(store.error).not.toBeNull()
    const unknown = new CloudAgentSeatsStore()
    await unknown.refresh()
    expect(unknown.connected('claude-code')).toBeNull()
    offline = false
    connected = false
    await store.refresh()
    expect(store.connected('claude-code')).toBe(false)
    expect(store.error).toBeNull()
    await cloudAgentSeatsStore.refresh()
    expect(cloudOnboardingStore.getStartedFacts.hasSignedInAgent).toBe(false)
  } finally {
    configureCloudAccount(null)
    runes.dispose()
  }
})

// Cloud onboarding signs each agent in on its own page (docs/plans/one-page-onboarding.md
// decision 5): the provider page opens in the window the click opened, and the row turns
// connected the moment the server says the login is in the vault, with no poll of its own.
test('an agent signs in on the page: the window goes to the provider, and the seat is connected at once', async () => {
  const runes = new SvelteRunes()
  const seen: string[] = []
  let vaultHasLogin = false
  let waits = 0
  let store: InstanceType<typeof import('@solus/workspace-ui/contexts/seats/cloud-agent-seats.store.svelte').CloudAgentSeatsStore> | null = null
  const session = {
    accessToken: async () => 'account-token', signOut: async () => true, state: () => ({ kind: 'signed-out' as const }), onChange: () => () => {},
  }
  const source = webCloudAccount('https://app.solus.sh', session, (async (input, init) => {
    const route = `${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`
    seen.push(route)
    if (route === 'POST /v1/vault/seats/sign-in/antigravity') return Response.json({ verificationUrl: 'https://accounts.google.com/o/oauth2/auth?x=1', requiresCodeInput: true })
    if (route === 'POST /v1/vault/seats/sign-in/antigravity/code') return new Response(null, { status: 204 })
    if (route === 'GET /v1/vault/seats/sign-in/antigravity') {
      // While the server waits, the row shows the code field, not a check.
      expect(store?.signIns.get('antigravity')?.step).toBe('waiting')
      expect(store?.connected('antigravity')).not.toBe(true)
      if (++waits < 2) return Response.json({ state: 'waiting' })
      vaultHasLogin = true
      return Response.json({ state: 'connected' })
    }
    if (route === 'POST /v1/vault/seats/sign-in/codex') return Response.json({ error: 'sign_in_unavailable', message: 'The sign-in did not print a link.' }, { status: 502 })
    return Response.json({ connections: vaultHasLogin ? [{ ref: { kind: 'seat', provider: 'antigravity' }, material: 'cli-login', status: 'connected', label: null, updatedAt: 5 }] : [] })
  }) as typeof fetch)
  configureCloudAccount(source)
  try {
    const stub = runes.module('host-deps', `
      export const serverConnections = { connectionFor: () => null };
      export const localApi = { openExternal: async () => {} };
    `)
    const path = runes.source('cloud-seats-sign-in', 'packages/workspace-ui/src/contexts/seats/cloud-agent-seats.store.svelte.ts', {
      '@solus/client-core/cloud-account': SvelteRunes.file('packages/client-core/src/cloud-account.ts'),
      '@solus/client-core/server-connections': stub,
      '@solus/client-core/local-api': stub,
      'svelte/reactivity': SvelteRunes.file('node_modules/svelte/src/reactivity/index-client.js'),
    })
    const { CloudAgentSeatsStore } = await import(path) as typeof import('@solus/workspace-ui/contexts/seats/cloud-agent-seats.store.svelte')
    store = new CloudAgentSeatsStore()
    await store.refresh()
    const popup = { closed: false, location: { href: 'about:blank' }, close() { this.closed = true } }
    // SAFETY: the store reads only `closed`, `location.href`, and `close()` of the window.
    await store.signIn('antigravity', popup as unknown as Window)
    expect(popup.location.href).toBe('https://accounts.google.com/o/oauth2/auth?x=1')
    expect(popup.closed).toBe(true)
    expect(store.connected('antigravity')).toBe(true)
    expect(store.signIns.has('antigravity')).toBe(false)
    expect(waits).toBe(2)

    // A sign-in that does not start says why on its row, and its window closes.
    const blocked = { closed: false, location: { href: 'about:blank' }, close() { this.closed = true } }
    await store.signIn('codex', blocked as unknown as Window)
    expect(store.signIns.get('codex')).toEqual({ step: 'failed', message: 'The sign-in did not print a link.' })
    expect(blocked.closed).toBe(true)
  } finally {
    configureCloudAccount(null)
    runes.dispose()
  }
})
