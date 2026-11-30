import { expect, mock, test } from 'bun:test'
import type { Session, StatusCardState } from '@solus/contracts/types'
import { folderLocation } from '@solus/workspace-ui/contexts/workspace/run-location'

const servers: { localHostName?: string } = {}
const newestHostFor = mock(() => 'local')
mock.module('@solus/workspace-ui/contexts/connections/servers.store.svelte', () => ({ serversStore: servers }))
mock.module('@solus/workspace-ui/contexts/workspace/session-list.store.svelte', () => ({
  sessionListStore: { newestHostFor },
}))
mock.module('@solus/client-core/host-catalog', () => ({
  hostCatalog: { find: (id: string) => ({ label: id === 'local' ? 'This computer' : 'Build host' }) },
}))
mock.module('@solus/client-core/server-connections', () => ({
  serverConnections: { resolveId: (id: string) => id },
}))

const { presentedStatusCard } = await import('@solus/workspace-ui/components/conversation/lib/session-sync-view')
const session: Pick<Session, 'id' | 'run'> = {
  id: 'session-1',
  run: {
    location: folderLocation({ serverId: 'remote', path: '/project' }),
    modelConfig: { modelId: null, reasoningEffort: 'medium', contextWindow: null, fastMode: false },
    permissionMode: 'supervised',
    provider: 'codex',
    sessionSkills: [],
  },
}
const card: StatusCardState = {
  id: 'session-sync-session-1', title: 'Syncing', icon: 'server', status: 'active',
  steps: [{ id: 'fetch', label: 'Fetching session repository', status: 'done' }],
}

test('syncing from the desktop host names that machine in the title and fetch step', () => {
  servers.localHostName = 'Studio Mac'
  const shown = presentedStatusCard(session, card)
  expect(shown.title).toBe('Syncing from Studio Mac')
  expect(shown.steps[0]?.label).toBe('Getting the session from Studio Mac')
})

test('an unread desktop host name uses the source role until the name is known', () => {
  servers.localHostName = undefined
  const shown = presentedStatusCard(session, card)
  expect(shown.title).toBe('Syncing from the last host')
  expect(shown.steps[0]?.label).toBe('Getting the session from the last host')
})

test('a remote source uses the name saved in the host catalog', () => {
  newestHostFor.mockReturnValueOnce('remote-source')
  const shown = presentedStatusCard(session, card)
  expect(shown.title).toBe('Syncing from Build host')
  expect(shown.steps[0]?.label).toBe('Getting the session from Build host')
})
