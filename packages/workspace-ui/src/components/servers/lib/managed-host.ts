import { awaitsManagedCompute, type KnownHostUplink } from '@solus/client-core/known-host'
import type { ManagedHostLifecycle } from '@solus/contracts/uplink'


const LIFECYCLE_LABELS = {
  provisioning: 'Provisioning',
  starting: 'Starting',
  ready: 'Ready',
  stopping: 'Stopping',
  stopped: 'Stopped',
  failed: 'Failed',
  deleting: 'Deleting',
} satisfies Record<ManagedHostLifecycle, string>

export function managedHostLifecycleLabel(state: ManagedHostLifecycle): string {
  return LIFECYCLE_LABELS[state]
}

export function isCloudHost(uplink: KnownHostUplink | undefined): boolean {
  return uplink?.kind === 'cloud'
}

export function hostIsCloud(host: { uplink?: KnownHostUplink } | { unknown: true } | null | undefined): boolean {
  return !!host && 'uplink' in host && isCloudHost(host.uplink)
}

export function hostHasManagedCompute(host: { uplink?: KnownHostUplink } | { unknown: true } | null | undefined): boolean {
  return !!host && 'uplink' in host && host.uplink?.hasManagedCompute === true
}

export function managedHostStateLabel(uplink: KnownHostUplink | undefined): string | null {
  const state = uplink?.managedState
  return awaitsManagedCompute(uplink) && state ? managedHostLifecycleLabel(state) : null
}

export function canRunOnHost(uplink: KnownHostUplink | undefined): boolean {
  return !awaitsManagedCompute(uplink)
}
