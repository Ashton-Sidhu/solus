import {
  Cloud as CloudIcon,
  CloudOff as CloudSlashIcon,
  Earth as GlobeSimpleIcon,
} from '@lucide/svelte'
import type { Component } from 'svelte'
import AppleLogoIcon from '../../components/ui/AppleLogoIcon.svelte'
import LinuxLogoIcon from '../../components/ui/LinuxLogoIcon.svelte'
import WindowsLogoIcon from '../../components/ui/WindowsLogoIcon.svelte'
import type { HostOperatingSystem } from '@solus/contracts/types'
import type { KnownHostUplink } from '@solus/client-core/known-host'
import { hostReadinessCopy, type HostReadiness, type HostReadinessState } from '@solus/client-core/host-readiness'

export interface HostAffinityTarget {
  label: string
  local: boolean
  os?: HostOperatingSystem
  uplink?: Pick<KnownHostUplink, 'kind'>
}

export interface HostAffinityGlyph {
  icon: Component
  className: string
  statusLabel: string
  tooltip: string
}

export function readinessDotClass(readiness: HostReadiness): string {
  if (readiness === 'ready') return 'bg-(--solus-status-complete)'
  if (readiness === 'checking' || readiness === 'reconnecting') return 'animate-pulse bg-(--solus-accent)'
  return 'bg-(--solus-status-error)'
}

export function hostAffinityGlyph(
  host: HostAffinityTarget | null | undefined,
  readiness: HostReadinessState,
): HostAffinityGlyph | null {
  if (!host || host.local) return null
  const statusLabel = hostReadinessCopy(readiness, host.label).label
  const hostIcon = host.uplink?.kind === 'cloud' ? CloudIcon : operatingSystemIcon(host.os)
  return { ...glyphFor(readiness.readiness, hostIcon), statusLabel, tooltip: `Runs on ${host.label} · ${statusLabel}` }
}

function glyphFor(readiness: HostReadiness, hostIcon: Component): Pick<HostAffinityGlyph, 'icon' | 'className'> {
  if (readiness === 'checking' || readiness === 'reconnecting') return { icon: hostIcon, className: 'animate-pulse text-(--solus-accent)' }
  if (readiness === 'ready') return { icon: hostIcon, className: 'text-(--solus-text-tertiary)' }
  return { icon: CloudSlashIcon, className: 'text-(--solus-status-error)' }
}

function operatingSystemIcon(os?: HostOperatingSystem): Component {
  if (os === 'macos') return AppleLogoIcon
  if (os === 'windows') return WindowsLogoIcon
  if (os === 'linux') return LinuxLogoIcon
  return GlobeSimpleIcon
}
