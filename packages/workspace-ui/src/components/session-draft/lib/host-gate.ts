import {
  hostReadinessCopy,
  isWaitingForHost,
  lastSeenText,
  type HostReadinessAction,
  type HostReadinessState,
} from '@solus/client-core/host-readiness'
import { awaitsManagedCompute, managedHostNeedsStart } from '@solus/client-core/known-host'
import type { ServerItem } from '../../../contexts/connections/servers.store.svelte'
import { managedHostStateLabel } from '../../servers/lib/managed-host'


export interface GatedHost extends ServerItem {
  state: HostReadinessState
  isPreparing: boolean
}

function isUsable(host: GatedHost): boolean {
  return host.readiness === 'ready' && !host.isPreparing
}

export function isSettingUpWorkspace(hosts: readonly GatedHost[]): boolean {
  return !hosts.some(isUsable) && hosts.some((host) => host.readiness === 'ready' && host.isPreparing)
}

export type DraftHostGate = 'compose' | 'connect'

export function draftHostGate(hosts: readonly GatedHost[], previous: DraftHostGate): DraftHostGate {
  if (hosts.some(isUsable)) return 'compose'
  if (previous === 'connect' || isSettingUpWorkspace(hosts)) return 'connect'
  return hosts.some((host) => isWaitingForHost(host.readiness)) ? 'compose' : 'connect'
}

export interface ConnectHostRow {
  hostId: string
  label: string
  detail: string
  action: HostReadinessAction | null
}

export function connectHostRow(host: GatedHost, now: number): ConnectHostRow {
  const row = { hostId: host.id, label: host.label }
  if (awaitsManagedCompute(host.uplink)) {
    const state = managedHostStateLabel(host.uplink)
    return {
      ...row,
      detail: state ? `Cloud host · ${state.toLowerCase()}` : 'Cloud host',
      action: managedHostNeedsStart(host.uplink?.managedState) ? 'start' : null,
    }
  }
  const copy = hostReadinessCopy(host.state, host.label, now)
  if (isWaitingForHost(host.readiness)) return { ...row, detail: `${copy.label}…`, action: null }
  const lastSeenAt = host.state.lastSeenAt
  const detail = host.state.unreachableReason === 'no-answer' && lastSeenAt !== null
    ? `${copy.label} · last seen ${lastSeenText(lastSeenAt, now)}`
    : copy.label
  return { ...row, detail, action: copy.action }
}

export function connectHostHeadline(hosts: readonly GatedHost[], connectingLabel: string | null): string {
  if (isSettingUpWorkspace(hosts)) return 'Setting up your workspace for the first time'
  if (connectingLabel) return `Connecting to ${connectingLabel}`
  if (hosts.length === 0) return 'Connect a host to start'
  if (hosts.length === 1) return `${hosts[0].label} is offline`
  return 'Your hosts are offline'
}
