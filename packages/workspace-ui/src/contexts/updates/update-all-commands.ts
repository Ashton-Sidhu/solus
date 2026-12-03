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

/** Refresh the offers before starting the app download and host updates together. */
export async function installAllUpdates(): Promise<void> {
  const desktop = updatesStore.isAvailable && updatesStore.state.kind !== 'manual'
  await Promise.allSettled([
    hostUpdatesStore.checkAll().then(() => hostUpdater.update(eligibleHostUpdates())),
    ...(desktop ? [updatesStore.download()] : []),
  ])
}

/** The palette's "Update all", for desktop and web alike. */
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
