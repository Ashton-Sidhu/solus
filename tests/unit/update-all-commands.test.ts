import { expect, mock, test } from 'bun:test'
import type { HostUpdateItem } from '@solus/workspace-ui/contexts/updates/host-updates.store.svelte'

const installableUpdates: HostUpdateItem[] = []
const hostUpdatesStore = { installableUpdates, checkAll: mock(async () => {}) }
const hostUpdater = { isRunning: false, update: mock(async (_items: HostUpdateItem[]) => {}) }
const updatesStore = { isAvailable: true, state: { kind: 'idle' }, download: mock(async () => {}) }

mock.module('@solus/workspace-ui/contexts/updates/host-updates.store.svelte', () => ({ hostUpdatesStore }))
mock.module('@solus/workspace-ui/contexts/updates/host-updater.svelte', () => ({ hostUpdater }))
mock.module('@solus/workspace-ui/contexts/updates/updates.store.svelte', () => ({ updatesStore }))
mock.module('@solus/workspace-ui/contexts/hosts/hosts.svelte', () => ({
  hosts: {
    get: (serverId: string) => ({
      me: { may: () => serverId !== 'member' },
      policies: { updatesManagedMessage: () => serverId === 'managed' ? 'Updates managed' : null },
    }),
  },
}))

test('installing updates checks the app and includes eligible server offers found during the refresh', async () => {
  const { installAllUpdates } = await import('@solus/workspace-ui/contexts/updates/update-all-commands')
  const server = { serverId: 'server', target: 'solus', version: '2.0.0' } as const
  hostUpdatesStore.checkAll.mockImplementationOnce(async () => {
    installableUpdates.push(server, { ...server, serverId: 'managed' }, { ...server, serverId: 'member' })
  })

  await installAllUpdates()

  expect(updatesStore.download).toHaveBeenCalledTimes(1)
  expect(hostUpdater.update).toHaveBeenCalledWith([server])
})
