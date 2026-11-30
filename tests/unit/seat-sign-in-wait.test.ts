import { afterAll, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { SvelteRunes } from './helpers/svelte-runes'

// WHY: a sign-in waits on the host's `host.seatChanged` event. A reconnect, or a
// credential the host replaced, can lose that event after the person entered
// the code, and the host's setup then showed the code field forever although the
// agent was signed in. Reading the seats again must end the wait, and reading
// them before the sign-in started must not end it early.

const runes = new SvelteRunes()
afterAll(() => rmSync(runes.directory, { recursive: true, force: true }))

test('a sign-in that ended while its event was lost ends its wait when the seats are read again', async () => {
  const stub = runes.module('seat-deps', `
    export const host = { seats: [{ provider: 'antigravity', state: 'disconnected' }], readiness: [] };
    export const serverConnections = {
      apiFor: () => ({
        seatConnectStart: async () => {
          host.seats = [{ provider: 'antigravity', state: 'connecting' }];
          return { verificationUrl: 'https://accounts.example/sign-in', requiresCodeInput: true };
        },
        seatList: async () => host.seats,
      }),
      onReadinessChange: (listener) => { host.readiness.push(listener); return () => {} },
    };
    export const subscribeAllHosts = () => () => {};
    export const localApi = { openExternal: async () => {} };
    export const sharesStore = { identityFor: async () => null };
    export const toasts = { error: () => {} };
    export const agentProfileStore = { noteHost: () => {} };
    export const seatNeeded = () => false;
  `)
  const path = runes.source('seats', 'packages/workspace-ui/src/contexts/seats/seats.store.svelte.ts', {
    'svelte/reactivity': SvelteRunes.file('node_modules/svelte/src/reactivity/index-client.js'),
    '@solus/client-core/server-connections': stub,
    '@solus/client-core/host-events': stub,
    '@solus/client-core/local-api': stub,
    '../sharing/shares.store.svelte': stub,
    '../../lib/toasts': stub,
    './seat-need': stub,
    './agent-profile.store.svelte': stub,
    '@solus/contracts/seats': SvelteRunes.file('packages/contracts/src/seats.ts'),
    '@solus/contracts/types': SvelteRunes.file('packages/contracts/src/types.ts'),
  })
  const { seatsStore } = await import(path) as typeof import('@solus/workspace-ui/contexts/seats/seats.store.svelte')
  const { host } = await import(stub) as { host: { seats: Array<{ provider: string; state: string }>; readiness: Array<(serverId: string, readiness: string) => void> } }
  seatsStore.listen()

  let outcome: 'connected' | 'waiting' | Error = 'waiting'
  const waiting = seatsStore.connectAndWait('sidhu', 'antigravity').then(() => { outcome = 'connected' }, (error: Error) => { outcome = error })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(outcome).toBe('waiting')
  expect(seatsStore.verificationFor('sidhu', 'antigravity')).toBeDefined()

  // The host signed the agent in; its event never arrived. The host connects again.
  host.seats = [{ provider: 'antigravity', state: 'connected' }]
  for (const listener of host.readiness) listener('sidhu', 'ready')
  await waiting
  expect(outcome).toBe('connected')
  expect(seatsStore.verificationFor('sidhu', 'antigravity')).toBeUndefined()
})
