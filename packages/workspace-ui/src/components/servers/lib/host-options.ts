import { CircleDashed, Server } from '@lucide/svelte'
import type { ServerItem } from '../../../contexts/connections/servers.store.svelte'
import { matchesSearch } from '../../../lib/search-match'
import { hostRowForId, hostRowOf, type HostDirectoryFacts, type HostRow, type HostRowFacts } from './host-row'

export interface HostOption {
  id: string
  row: HostRow
  disabled?: boolean
  count?: number | null
  isSpecial?: boolean
}

export interface HostOptionFacts extends HostRowFacts {
  sameNameAddress(serverId: string): string | null
}

export function hostOptionOf(server: ServerItem, facts: HostOptionFacts): HostOption {
  return { id: server.id, row: { ...hostRowOf(server, facts), detail: facts.sameNameAddress(server.id) } }
}

export function hostOptionForId(serverId: string, label: string, facts: HostOptionFacts & HostDirectoryFacts): HostOption {
  return { id: serverId, row: { ...hostRowForId(serverId, label, facts), detail: facts.sameNameAddress(serverId) } }
}

export function allHostsOption(id: string, label = 'All hosts', count: number | null = null): HostOption {
  return { id, row: { label, icon: Server }, count, isSpecial: true }
}

export function noHostOption(id: string, label: string): HostOption {
  return { id, row: { label, icon: CircleDashed }, isSpecial: true }
}

export function hostOptionLabel(option: HostOption): string {
  return option.row.detail ? `${option.row.label} (${option.row.detail})` : option.row.label
}

export function matchingHostOptions(options: readonly HostOption[], query: string): HostOption[] {
  return options.filter((option) => matchesSearch(`${option.row.label} ${option.row.detail ?? ''}`, query))
}
