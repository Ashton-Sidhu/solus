import type { DeviceBuild, DeviceSummary } from '@solus/contracts/device-types'
import { devicesStore } from '../../../contexts/devices/devices.store.svelte'
import { deviceViewState } from './device-view-state.svelte'

export async function runDeviceBuild(
  shell: { openDevices(sessionId?: string, serverId?: string): void },
  serverId: string,
  sessionId: string | null | undefined,
  build: DeviceBuild,
  device: DeviceSummary,
): Promise<DeviceSummary> {
  if (device.physical) {
    await devicesStore.installBuild(serverId, device, build)
    return device
  }
  if (!sessionId) {
    if (!device.booted) throw new Error(`Open a conversation to start ${device.name}.`)
    await devicesStore.installBuild(serverId, device, build)
    return device
  }
  const preview = await devicesStore.open(serverId, sessionId, device)
  const target = { deviceHostId: preview.deviceHostId, deviceId: preview.deviceId }
  await devicesStore.installBuild(serverId, target, build)
  deviceViewState.select(serverId, sessionId, preview.devicePreviewId)
  shell.openDevices(sessionId, serverId)
  return devicesStore.device(serverId, target) ?? device
}
