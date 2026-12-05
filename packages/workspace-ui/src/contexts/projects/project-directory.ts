import { hosts } from '../hosts/hosts.svelte'
import { projectsStore } from './projects.store.svelte'
import { isSolusApiId } from '@solus/contracts/uplink'

export function listenForProjectDirectory(): () => void {
  return projectsStore.listen((serverId) => hosts.hasExecution(serverId) && !isSolusApiId(serverId))
}
