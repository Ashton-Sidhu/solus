import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { isDeviceRunActive, type DeviceBuild, type DeviceRun, type DeviceRunTarget, type DeviceSummary } from '@solus/contracts/device-types'
import type { InstallResult } from './build-list'


export interface RunAppView {
  projectPath: string | null
  branch: string
  target: DeviceRunTarget
  latest: DeviceRun | undefined
}

export type InstallStatus = { state: 'installing' } | { state: 'installed' } | { state: 'failed'; error: string }

export class RunApp {
  projectPath = $state<string | null>(null)
  branch = $state('')
  target = $state<DeviceRunTarget>('ios-simulator')
  openBuildId = $state<string | null>(null)
  readonly installDeviceIds = new SvelteSet<string>()
  readonly installs = new SvelteMap<string, InstallStatus>()

  toggleBuild(buildId: string): void {
    this.openBuildId = this.openBuildId === buildId ? null : buildId
    this.installDeviceIds.clear()
  }

  installStatus(buildId: string, deviceId: string): InstallStatus | undefined {
    return this.installs.get(`${buildId}\u0000${deviceId}`)
  }

  async install(build: DeviceBuild, devices: readonly DeviceSummary[], installOne: (device: DeviceSummary) => Promise<void>, errorText: (cause: unknown) => string): Promise<InstallResult[]> {
    for (const device of devices) this.installs.set(`${build.buildId}\u0000${device.deviceId}`, { state: 'installing' })
    const settled = await Promise.allSettled(devices.map((device) => installOne(device)))
    return devices.map((device, index) => {
      const outcome = settled[index]!
      const error = outcome.status === 'rejected' ? errorText(outcome.reason) : null
      this.installs.set(`${build.buildId}\u0000${device.deviceId}`, error === null ? { state: 'installed' } : { state: 'failed', error })
      return { deviceName: device.name, error }
    })
  }

  chooseProject(projectPath: string | null): void {
    this.projectPath = projectPath
    this.branch = ''
  }

  view(runs: readonly DeviceRun[], conversationProjectPath: string | null, defaultBranchOf: (projectPath: string) => string): RunAppView {
    const active = runs.find(isDeviceRunActive)
    if (active) {
      return {
        projectPath: active.checkoutPath,
        branch: active.mode === 'device' && active.branch ? active.branch : defaultBranchOf(active.checkoutPath),
        target: active.target ?? this.target,
        latest: active,
      }
    }
    const projectPath = this.projectPath ?? conversationProjectPath
    const branch = this.branch || (projectPath ? defaultBranchOf(projectPath) : '')
    const latest = runs.find((run) => run.checkoutPath === projectPath && run.mode === 'device'
      && run.branch === branch && run.target === this.target)
    return { projectPath, branch, target: this.target, latest }
  }
}

class RunApps {
  private readonly byHost = new Map<string, RunApp>()

  for(serverId: string): RunApp {
    let runApp = this.byHost.get(serverId)
    if (!runApp) {
      runApp = new RunApp()
      this.byHost.set(serverId, runApp)
    }
    return runApp
  }
}

export const runApps = new RunApps()

export function hasActiveRun(runs: readonly DeviceRun[]): boolean {
  return runs.some(isDeviceRunActive)
}
