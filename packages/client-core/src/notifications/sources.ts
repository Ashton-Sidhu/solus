import { solusApiId } from '@solus/contracts/uplink'
import { ambiguousOrganizationIds, type KnownWorkspace } from '../workspace-registry'
import type { NotificationSource } from './hub-client'

export type { NotificationSource }

export interface NotificationHostEntry {
  serverId: string
  label: string
  installationId?: string
  isLocal?: boolean
  url?: string
}

export interface NotificationSourceList {
  sources: NotificationSource[]
  conflicts: string[]
}

export function notificationSources(hosts: readonly NotificationHostEntry[], workspaces: readonly KnownWorkspace[]): NotificationSourceList {
  const sources: NotificationSource[] = []
  const seenHosts = new Set<string>()
  const distinctHosts: NotificationHostEntry[] = []
  for (const host of hosts) {
    const identity = host.installationId ?? host.serverId
    if (seenHosts.has(identity)) continue
    seenHosts.add(identity)
    distinctHosts.push(host)
  }
  const labelCounts = new Map<string, number>()
  for (const host of distinctHosts) labelCounts.set(host.label, (labelCounts.get(host.label) ?? 0) + 1)
  for (const host of distinctHosts) {
    const identity = host.installationId ?? host.serverId
    const label = (labelCounts.get(host.label) ?? 0) > 1 ? distinctLabel(host) : host.label
    sources.push({ sourceId: `host:${identity}`, serverId: host.serverId, kind: 'host', label })
  }
  const ambiguous = ambiguousOrganizationIds(workspaces)
  const seenOrganizations = new Set<string>()
  for (const workspace of workspaces) {
    if (ambiguous.has(workspace.organizationId) || seenOrganizations.has(workspace.organizationId)) continue
    seenOrganizations.add(workspace.organizationId)
    const serverId = solusApiId(workspace.organizationId)
    sources.push({ sourceId: serverId, serverId, kind: 'organization', label: workspace.label, organizationId: workspace.organizationId })
  }
  return { sources, conflicts: [...ambiguous] }
}

function distinctLabel(host: NotificationHostEntry): string {
  if (host.isLocal) return `${host.label} (this device)`
  const address = addressOf(host.url)
  return address ? `${host.label} (${address})` : host.label
}

function addressOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).host || null
  } catch {
    return null
  }
}
