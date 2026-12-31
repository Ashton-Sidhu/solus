import type { Component } from 'svelte'
import { hostReadinessCopy, type HostReadinessState } from '@solus/client-core/host-readiness'
import type { HostOperatingSystem } from '@solus/contracts/types'
import { hostAffinityGlyph, type HostAffinityGlyph } from '../../../contexts/connections/host-affinity'
import type { ServerItem } from '../../../contexts/connections/servers.store.svelte'
import { isCloudHost, managedHostStateLabel } from './managed-host'
import { hostOrganizationMarks, type HostOrganizationMark } from './run-on-hosts'

export interface HostRow {
  label: string
  detail?: string | null
  icon?: Component<{ size?: number; class?: string }>
  os?: HostOperatingSystem
  cloud?: boolean
  affinity?: HostAffinityGlyph | null
  marks?: HostOrganizationMark[]
  reason?: string | null
}

export interface HostRowFacts {
  readinessFor(serverId: string): HostReadinessState
  organizations: readonly { organizationId: string; name: string }[]
}

export interface HostDirectoryFacts extends HostRowFacts {
  servers: readonly ServerItem[]
}

export function hostRowOf(server: ServerItem, facts: HostRowFacts): HostRow {
  const readiness = facts.readinessFor(server.id)
  return {
    label: server.label,
    os: server.local ? undefined : server.os,
    cloud: !server.local && isCloudHost(server.uplink),
    affinity: hostAffinityGlyph(server, readiness),
    marks: hostOrganizationMarks(server.uplink?.organizationIds, facts.organizations),
    reason: readiness.readiness === 'ready' ? managedHostStateLabel(server.uplink) : hostReadinessCopy(readiness, '').label,
  }
}

export function hostRowForId(serverId: string | null, label: string, facts: HostDirectoryFacts): HostRow {
  const server = serverId ? facts.servers.find((candidate) => candidate.id === serverId) : undefined
  return server ? { ...hostRowOf(server, facts), label } : { label }
}
