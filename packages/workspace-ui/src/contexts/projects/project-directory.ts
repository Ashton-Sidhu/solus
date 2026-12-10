import { hosts } from '../hosts/hosts.svelte'
import { foldersStore } from './folders.store.svelte'
import { isSolusApiId } from '@solus/contracts/uplink'

export function listenForProjectDirectory(): () => void {
  return foldersStore.listen((serverId) => hosts.hasExecution(serverId) && !isSolusApiId(serverId))
}
