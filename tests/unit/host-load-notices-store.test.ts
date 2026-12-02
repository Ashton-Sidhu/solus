import { expect, test } from 'bun:test'
import type { hostLoadNoticesStore } from '../../packages/workspace-ui/src/contexts/hosts/host-load-notices.store.svelte'
import { SvelteRunes } from './helpers/svelte-runes'

test('the sidebar names one or several overloaded hosts and hides only the selected host', async () => {
  const runes = new SvelteRunes()
  try {
    const servers = runes.module('servers', `
      export const serversStore = $state({ servers: [] })
    `)
    const hosts = runes.module('hosts', `
      const load = { state: 'ready', value: { severeSince: { cpu: 1000 }, diskAvailableBytes: null, readings: {} } }
      export const hosts = { get: () => ({ load }) }
    `)
    const notices = runes.source('notices', 'packages/workspace-ui/src/contexts/hosts/host-load-notices.store.svelte.ts', {
      '@solus/client-core/host-load-notice': SvelteRunes.file('packages/client-core/src/host-load-notice.ts'),
      '../connections/servers.store.svelte': servers,
      './hosts.svelte': hosts,
    })
    const { serversStore } = await import(servers)
    const { hostLoadNoticesStore: store }: { hostLoadNoticesStore: typeof hostLoadNoticesStore } = await import(notices)
    serversStore.servers.push({ id: 'studio', label: 'Studio', readiness: 'ready' })
    expect(store.notices.map(({ title }) => title)).toEqual(['Studio is overloaded'])

    serversStore.servers.push({ id: 'workshop', label: 'Workshop', readiness: 'ready' })
    expect(store.notices.map(({ title }) => title)).toEqual(['Studio is overloaded', 'Workshop is overloaded'])

    store.hide(store.notices[1]!, 'untilClear')
    expect(store.notices.map(({ hostId }) => hostId)).toEqual(['studio'])
  } finally {
    runes.dispose()
  }
})
