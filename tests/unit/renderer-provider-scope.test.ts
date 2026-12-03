import { beforeEach, describe, expect, mock, test } from 'bun:test'
import type { AtlassianOAuthCompleted, AtlassianStatus } from '@solus/contracts/atlassian'

const statuses = new Map<string, AtlassianStatus>()
let oauthListener: ((serverId: string, event: AtlassianOAuthCompleted) => void) | null = null

mock.module('@solus/client-core/server-connections', () => ({
  serverConnections: {
    defaultServerId: () => 'host-a',
    // The works store reads host roles from the hosts registry, which listens for connections.
    resolveId: (serverId: string) => serverId,
    serverIds: () => [],
    onConnectionCreated: () => () => {},
    onStatusChange: () => () => {},
    apiFor: (serverId: string) => ({
      atlassianStatus: async () => statuses.get(serverId) ?? {
        connected: false,
        oauthAvailable: true,
      },
      atlassianStartOAuth: async () => ({
        ok: true as const,
        authUrl: `https://auth.atlassian.test/${serverId}`,
        expiresAt: Date.now() + 300_000,
      }),
    }),
  },
}))
mock.module('@solus/client-core/host-events', () => ({
  subscribeAllHosts: (
    _topic: string,
    listener: (serverId: string, event: AtlassianOAuthCompleted) => void,
  ) => {
    oauthListener = listener
    return () => { oauthListener = null }
  },
}))
mock.module('@solus/client-core/local-api', () => ({
  localApi: { openExternal: async () => {} },
}))

Object.assign(globalThis, {
  $state: Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value }),
})

const { AtlassianStore } = await import('@solus/workspace-ui/contexts/atlassian/atlassian.store.svelte')

beforeEach(() => {
  statuses.clear()
  oauthListener = null
})

describe('renderer provider ownership', () => {
  test('keeps Atlassian connection and browser-flow state on the owning host', async () => {
    // WHY: a Jira picker on host A must never bind the cloudId delivered by a
    // browser callback from host B.
    statuses.set('host-a', {
      connected: true,
      cloudId: 'cloud-a',
      products: ['jira'],
      oauthAvailable: true,
    })
    statuses.set('host-b', {
      connected: true,
      cloudId: 'cloud-b',
      products: ['jira'],
      oauthAvailable: true,
    })
    const store = new AtlassianStore()
    await Promise.all([store.ensureStatus('host-a'), store.ensureStatus('host-b')])
    await store.startOAuth('host-a')
    store.listenForOAuthCompletion()

    oauthListener?.('host-b', { connected: true })
    await Promise.resolve()

    expect(store.status('host-a')?.cloudId).toBe('cloud-a')
    expect(store.status('host-b')?.cloudId).toBe('cloud-b')
    expect(store.awaitingBrowser('host-a')).toBe(true)
    expect(store.awaitingBrowser('host-b')).toBe(false)
  })

})
