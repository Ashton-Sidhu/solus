import { updatesStore } from './updates.store.svelte'
import { hostUpdatesStore } from './host-updates.store.svelte'

export async function checkAllUpdates(): Promise<void> {
  await Promise.allSettled([
    ...(updatesStore.isAvailable ? [updatesStore.check()] : []),
    hostUpdatesStore.checkAll(),
  ])
}
