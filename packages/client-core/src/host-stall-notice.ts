import type { HostEventLoopStall } from '@solus/contracts/host-api'

export interface HostStallNotice {
  key: string
  title: string
  description: string
}

export function hostStallNotice(serverId: string, hostLabel: string, stall: HostEventLoopStall | undefined): HostStallNotice | null {
  if (!stall) return null
  const { loadAverage, cpuCount } = stall
  return {
    key: `${serverId}:${stall.endedAt}`,
    title: `${hostLabel} stopped answering for ${Math.max(1, Math.round(stall.durationMs / 1000))} s`,
    description: loadAverage !== undefined && loadAverage > cpuCount
      ? `The computer was overloaded (load ${Math.round(loadAverage)} on ${cpuCount} cores).`
      : `Solus on ${hostLabel} was too busy to answer.`,
  }
}

export function unshownHostStallNotice(
  shownKeys: Set<string>,
  serverId: string,
  hostLabel: string,
  stall: HostEventLoopStall | undefined,
): HostStallNotice | null {
  const notice = hostStallNotice(serverId, hostLabel, stall)
  if (!notice || shownKeys.has(notice.key)) return null
  shownKeys.add(notice.key)
  return notice
}
