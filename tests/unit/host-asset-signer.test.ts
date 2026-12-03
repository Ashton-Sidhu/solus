import { afterAll, beforeEach, expect, test } from 'bun:test'
import { SvelteRunes } from './helpers/svelte-runes'

// A guest of a link cannot call `assetCreateUrl` (it signs any file on the host),
// so its client signs a file attached to the shared session with
// `sessionAttachmentUrl`. A person who uses the host keeps `assetCreateUrl`. The
// choice waits for the host's answer: before it, the standing is the owner's,
// and a guest's image would be refused and stay failed.

const runes = new SvelteRunes()
afterAll(() => runes.dispose())

const fakes = runes.module('fakes', `
  export const state = { permissions: [], infoReady: null, standingReadAfterInfo: true, infoResolved: false }
  export const serverConnections = {
    serverInfoFor: async () => { await state.infoReady; state.infoResolved = true; return {} },
  }
  export const hosts = {
    get: () => ({ me: { may: (permission) => {
      if (!state.infoResolved) state.standingReadAfterInfo = false
      return state.permissions.includes(permission)
    } } }),
  }
`)
const signer = runes.source('host-asset-signer', 'packages/workspace-ui/src/lib/host-asset-signer.ts', {
  '@solus/client-core/server-connections': fakes,
  '../contexts/hosts/hosts.svelte': fakes,
})
const imageSources = runes.source('host-image-src', 'packages/workspace-ui/src/components/conversation/lib/host-image-src.svelte.ts', {
  '../../artifact/lib/asset-url': SvelteRunes.file('packages/workspace-ui/src/components/artifact/lib/asset-url.ts'),
  '../../../lib/host-asset-signer': signer,
  'svelte/reactivity': SvelteRunes.file('node_modules/svelte/src/reactivity/index-client.js'),
  '@solus/client-core/host-key': SvelteRunes.file('packages/client-core/src/host-key.ts'),
})

type Call = [string, unknown, unknown]
const { state } = await import(fakes) as { state: { permissions: string[]; infoReady: Promise<void> | null; standingReadAfterInfo: boolean; infoResolved: boolean } }
const { assetSignerFor } = await import(signer) as typeof import('../../packages/workspace-ui/src/lib/host-asset-signer')
const { hostImageSources } = await import(imageSources) as typeof import('../../packages/workspace-ui/src/components/conversation/lib/host-image-src.svelte')

function fakeApi() {
  const calls: Call[] = []
  const signed = { relativeUrl: '/api/assets/token', expiresAt: Date.now() + 3_600_000 }
  return {
    calls,
    api: {
      assetCreateUrl: async (ctx: unknown, request: unknown) => { calls.push(['assetCreateUrl', ctx, request]); return signed },
      sessionAttachmentUrl: async (ctx: unknown, request: unknown) => { calls.push(['sessionAttachmentUrl', ctx, request]); return signed },
    },
  }
}
const ctx = { session: { sessionId: 's1' } } as never

beforeEach(() => {
  state.permissions = []
  state.infoReady = null
  state.infoResolved = false
  state.standingReadAfterInfo = true
})

test('a guest signs a session attachment with sessionAttachmentUrl; a person who uses the host keeps assetCreateUrl', async () => {
  const guest = fakeApi()
  await (await assetSignerFor('host', guest.api)).assetCreateUrl(ctx, { path: '/up/s1/a.txt', name: 'a.txt', download: true })
  expect(guest.calls).toEqual([['sessionAttachmentUrl', ctx, { path: '/up/s1/a.txt', name: 'a.txt', download: true }]])

  // A guest has no other file to sign: a stored asset or a call with no session is not asked for.
  const guestSigner = await assetSignerFor('host', guest.api)
  await expect(guestSigner.assetCreateUrl(ctx, { assetId: 'abc.png' })).rejects.toThrow(/attached to this session/)
  await expect(guestSigner.assetCreateUrl(undefined, { path: '/up/s1/a.png' })).rejects.toThrow(/attached to this session/)

  state.permissions = ['host.use']
  const member = fakeApi()
  await (await assetSignerFor('host', member.api)).assetCreateUrl(ctx, { path: '/tmp/shot.png' })
  expect(member.calls).toEqual([['assetCreateUrl', ctx, { path: '/tmp/shot.png' }]])
})

test('the choice is made only after the host says what this client may do', async () => {
  const answered = Promise.withResolvers<void>()
  state.infoReady = answered.promise
  const pending = assetSignerFor('host', fakeApi().api)
  await Promise.resolve()
  answered.resolve()
  await pending
  expect(state.standingReadAfterInfo).toBe(true)
})

test("a guest's message image resolves once per host and path through sessionAttachmentUrl", async () => {
  const { api, calls } = fakeApi()
  const request = { hostPath: '/up/s1/shot.png', serverId: 'guest-host', origin: 'https://host.example', api, ctx }
  hostImageSources.request(request)
  hostImageSources.request(request)
  for (let i = 0; i < 10 && hostImageSources.stateFor('guest-host', '/up/s1/shot.png').status === 'pending'; i++) await Bun.sleep(1)
  expect(hostImageSources.stateFor('guest-host', '/up/s1/shot.png')).toEqual({ status: 'ready', url: 'https://host.example/api/assets/token' })
  expect(calls).toEqual([['sessionAttachmentUrl', ctx, { path: '/up/s1/shot.png' }]])
})
