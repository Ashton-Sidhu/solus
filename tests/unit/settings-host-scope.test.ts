import { afterAll, expect, test } from 'bun:test'
import { SvelteRunes } from './helpers/svelte-runes'

const runes = new SvelteRunes()
afterAll(() => runes.dispose())
const { settingsHost } = await import(runes.source('settings-host', 'packages/workspace-ui/src/components/settings/lib/settings-host.svelte.ts'))

// WHY (docs/plans/settings-scope.md): Settings opens on all servers. Another
// surface that opens Settings for one host (a host's Connections page, the
// devices pane) picks that host, and All servers takes the scope back.
test('the host scope starts on all servers; picking a server, then all servers, keeps the last server for one-server pages', () => {
  expect(settingsHost.isAllServers).toBe(true)
  settingsHost.pick('host-b')
  expect(settingsHost.isAllServers).toBe(false)
  expect(settingsHost.serverId).toBe('host-b')
  settingsHost.pick(null)
  expect(settingsHost.isAllServers).toBe(true)
  expect(settingsHost.serverId).toBe('host-b')
})
