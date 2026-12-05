import { isChat } from '@solus/contracts/chat'
import type {
  DeviceControlState,
  DeviceHostStatusEntry,
  DevicePreview,
  DeviceState,
  DeviceSummary,
} from '@solus/contracts/device-types'


export type DeviceLiveState = 'live' | 'booting' | 'stopped' | 'offline'

export function deviceLiveState(device: DeviceSummary | undefined, booting: boolean, hostStatus: DeviceHostStatusEntry | undefined): DeviceLiveState {
  if (!device || hostStatus?.status === 'failed' || hostStatus?.status === 'disabled') return 'offline'
  if (booting) return 'booting'
  return device.booted ? 'live' : 'stopped'
}

export function liveStateLabel(state: DeviceLiveState): string {
  return { live: 'Live', booting: 'Booting…', stopped: 'Stopped', offline: 'Offline' }[state]
}

export function selectedPreview(previews: DevicePreview[], remembered: string | null): DevicePreview | null {
  return previews.find((preview) => preview.devicePreviewId === remembered) ?? previews.at(-1) ?? null
}

export function previewGroups(state: DeviceState | undefined, previews: DevicePreview[]): { deviceHostId: string; label: string; previews: DevicePreview[] }[] {
  const groups = new Map<string, { deviceHostId: string; label: string; previews: DevicePreview[] }>()
  for (const preview of previews) {
    let group = groups.get(preview.deviceHostId)
    if (!group) {
      const label = state?.hosts.find((host) => host.deviceHostId === preview.deviceHostId)?.label ?? preview.deviceHostId
      group = { deviceHostId: preview.deviceHostId, label, previews: [] }
      groups.set(preview.deviceHostId, group)
    }
    group.previews.push(preview)
  }
  return [...groups.values()]
}

export function controlLabel(control: DeviceControlState, holdsControl: boolean): string {
  if (holdsControl) return 'You have control'
  if (control.lease) return `${control.lease.holder.label} has control`
  if (control.agentPaused) return 'Agent actions paused'
  return 'Nobody has control'
}

export interface PickerDevice {
  device: DeviceSummary
  devicePreviewId: string | null
}

export function pickerDevices(state: DeviceState | undefined, sessionId: string): { deviceHostId: string; label: string; devices: PickerDevice[] }[] {
  if (!state) return []
  const open = new Map(state.previews.filter((preview) => preview.sessionId === sessionId).map((preview) => [`${preview.deviceHostId}\u0000${preview.deviceId}`, preview.devicePreviewId]))
  return state.hosts.map((host) => ({
    deviceHostId: host.deviceHostId,
    label: host.label,
    devices: state.devices
      .filter((device) => device.deviceHostId === host.deviceHostId && !device.physical)
      .sort((a, b) => Number(b.booted) - Number(a.booted) || a.platform.localeCompare(b.platform) || a.name.localeCompare(b.name))
      .map((device) => ({ device, devicePreviewId: open.get(`${device.deviceHostId}\u0000${device.deviceId}`) ?? null })),
  })).filter((group) => group.devices.length > 0)
}

export function unavailablePlatforms(state: DeviceState | undefined): { platform: string; reason: string }[] {
  if (!state) return []
  const unavailable: { platform: string; reason: string }[] = []
  for (const platform of ['ios', 'android'] as const) {
    const entries = state.hosts.flatMap((host) => host.platforms.filter((entry) => entry.platform === platform))
    if (entries.length > 0 && entries.every((entry) => !entry.available)) {
      unavailable.push({ platform: platform === 'ios' ? 'iOS' : 'Android', reason: entries[0]?.reason ?? 'unavailable' })
    }
  }
  return unavailable
}

export function screenshotFileName(device: DeviceSummary, capturedAt: number): string {
  const stamp = new Date(capturedAt).toISOString().replace(/[:.]/g, '-').slice(0, 19)
  return `${device.name.replace(/[^a-zA-Z0-9-]+/g, '-')}-${stamp}.png`
}

export type DevicesPaneView = 'status' | 'runApp' | 'picker' | 'device'

export function devicesPaneView(pane: { isReady: boolean; hasSession: boolean; showRunApp: boolean; adding: boolean; hasPreview: boolean }): DevicesPaneView {
  if (!pane.isReady) return 'status'
  if (pane.showRunApp) return 'runApp'
  if (!pane.hasSession) return 'status'
  return pane.adding || !pane.hasPreview ? 'picker' : 'device'
}

export function conversationCheckout(run: { workingDirectory: string; gitContext?: { worktreePath?: string | null } | null } | undefined): string | null {
  const path = run ? (run.gitContext?.worktreePath ?? run.workingDirectory) || null : null
  return path && path !== '~' && !isChat(path) ? path : null
}
