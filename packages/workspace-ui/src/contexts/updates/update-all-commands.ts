import { Download } from '@lucide/svelte'
import type { Command } from '../../components/command-palette/lib/commands'
import { hosts } from '../hosts/hosts.svelte'
import { hostUpdatesStore } from './host-updates.store.svelte'
import { hostUpdater } from './host-updater.svelte'
import { updatesStore } from './updates.store.svelte'

export function eligibleHostUpdates() {
  return hostUpdatesStore.installableUpdates.filter(({ serverId }) => {
    const host = hosts.get(serverId)
    return host.me.may('host.admin') && !host.policies?.updatesManagedMessage()
  })
}

export async function installAllUpdates(): Promise<void> {
  const desktop = updatesStore.supportsAutomaticUpdates && updatesStore.state.kind !== 'managed'
  await Promise.allSettled([
    hostUpdatesStore.checkAll().then(() => hostUpdater.update(eligibleHostUpdates())),
    ...(desktop ? [updatesStore.download()] : []),
  ])
}

export function updateAllPaletteCommands(): Command[] {
  const appUpdate = updatesStore.isAvailable && updatesStore.state.kind === 'available'
  const count = eligibleHostUpdates().length + Number(appUpdate)
  if (!count || hostUpdater.isRunning) return []
  return [{
    id: 'update-all',
    label: count === 1 ? 'Install 1 update' : `Install ${count} updates`,
    group: 'General', icon: Download,
    keywords: ['update all', 'upgrade', 'install', 'claude', 'codex', 'host', 'provider', 'app'],
    run: () => void installAllUpdates(),
  }]
}
