import type { DeviceHostStatus, DeviceToolVersion } from '@solus/contracts/device-types'

export function shownToolVersion(tool: DeviceToolVersion): string | null {
  if (tool.runningVersion) return tool.runningVersion
  if (tool.installedVersions.includes(tool.requiredVersion)) return tool.requiredVersion
  return tool.installedVersions.toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) ?? null
}

export function hostProgressLabel(status: DeviceHostStatus | undefined): string | null {
  if (status === 'installing') return 'Installing device support…'
  if (status === 'starting') return 'Connecting…'
  return null
}
