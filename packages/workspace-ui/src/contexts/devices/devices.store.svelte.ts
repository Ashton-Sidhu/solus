import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type {
  DeviceAction,
  DeviceBuild,
  DeviceProjectInfo,
  DeviceRun,
  DeviceRunLog,
  DeviceConfigureRequest,
  DeviceControlResult,
  DeviceControlState,
  DeviceDetail,
  DeviceHostTestResult,
  DevicePlatform,
  DevicePreview,
  DeviceScreenshotResult,
  DeviceState,
  DeviceSummary,
  DeviceHostConfig,
} from '@solus/contracts/device-types'
import { parseDeviceError } from '@solus/contracts/device-types'
import { DeviceStreamEnded } from '@solus/client-core/device-hub-stream'
import { buildDownloadName, finishedRuns, installDeviceBuild, startDeviceRun, loadDeviceRunBranches, type DeviceRunBranches } from '@solus/client-core/device-builds'
import type { DeviceRunStartRequest } from '@solus/contracts/device-types'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { toasts } from '../../lib/toasts'
import { runFinishedToast } from '../../components/devices/lib/build-list'
import { serverConnections } from '@solus/client-core/server-connections'


export interface DeviceTargetRef {
  deviceHostId: string
  deviceId: string
}

const deviceKey = (serverId: string, target: DeviceTargetRef) => `${serverId}\u0000${target.deviceHostId}\u0000${target.deviceId}`

export function deviceErrorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)
  const parsed = parseDeviceError(message)
  if (parsed) return parsed.message
  if (/not (registered|found|a function)|unknown method|deviceState/i.test(message)) {
    return 'This host does not support device previews. Update Solus on it.'
  }
  return message
}

export class DevicesStore {
  states = new SvelteMap<string, DeviceState>()
  unavailable = new SvelteMap<string, string>()
  private grants = new SvelteMap<string, number>()
  details = new SvelteMap<string, DeviceDetail>()
  private projects = new SvelteMap<string, DeviceProjectInfo>()
  branches = new SvelteMap<string, DeviceRunBranches>()
  branchErrors = new SvelteMap<string, string>()
  private branchVersions = new Map<string, number>()
  private projectReads = new Set<string>()
  private loadVersions = new Map<string, number>()
  private stoppingFromList = new SvelteSet<string>()
  stopFailures = new SvelteMap<string, string[]>()

  follow(): void {
    subscribeAllHosts('device.stateChanged', (serverId, { state }) => this.adopt(serverId, state, false))
    serverConnections.onReadinessChange((serverId, status) => {
      if (status !== 'ready') return
      void this.load(serverId)
    })
    for (const serverId of serverConnections.serverIds()) {
      if (serverConnections.readinessFor(serverId).readiness === 'ready') void this.load(serverId)
    }
  }

  private adopt(serverId: string, state: DeviceState, authoritative: boolean): void {
    const current = this.states.get(serverId)
    if (!authoritative && current && state.revision <= current.revision) return
    if (current) for (const run of finishedRuns(current.runs, state.runs)) {
      const toast = runFinishedToast(run)
      if (toast) toasts.show(toast)
    }
    this.states.set(serverId, state)
    this.unavailable.delete(serverId)
    for (const [key, generation] of this.grants) {
      if (!key.startsWith(`${serverId}\u0000`)) continue
      const [, deviceHostId, deviceId] = key.split('\u0000')
      const control = state.controls.find((entry) => entry.deviceHostId === deviceHostId && entry.deviceId === deviceId)
      if (control?.lease?.generation !== generation) this.grants.delete(key)
    }
  }

  async load(serverId: string): Promise<void> {
    const version = (this.loadVersions.get(serverId) ?? 0) + 1
    this.loadVersions.set(serverId, version)
    try {
      const state = await serverConnections.apiFor(serverId).deviceState()
      if (this.loadVersions.get(serverId) !== version) return
      this.adopt(serverId, state, true)
    } catch (cause) {
      if (this.loadVersions.get(serverId) !== version) return
      this.unavailable.set(serverId, deviceErrorMessage(cause))
    }
  }

  async refresh(serverId: string): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceList(), true)
  }

  async inspect(serverId: string): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceToolInspect(), true)
  }

  state(serverId: string): DeviceState | undefined {
    return this.states.get(serverId)
  }

  devices(serverId: string): DeviceSummary[] {
    return this.states.get(serverId)?.devices ?? []
  }

  previewsFor(serverId: string, sessionId: string | null | undefined): DevicePreview[] {
    if (!sessionId) return []
    return (this.states.get(serverId)?.previews ?? []).filter((preview) => preview.sessionId === sessionId)
  }

  otherSessionsUsing(serverId: string, sessionId: string, target: DeviceTargetRef): number {
    return (this.states.get(serverId)?.previews ?? []).filter((preview) => preview.sessionId !== sessionId
      && preview.deviceHostId === target.deviceHostId && preview.deviceId === target.deviceId).length
  }

  device(serverId: string, target: DeviceTargetRef): DeviceSummary | undefined {
    return this.devices(serverId).find((device) => device.deviceHostId === target.deviceHostId && device.deviceId === target.deviceId)
  }

  isBooting(serverId: string, target: DeviceTargetRef): boolean {
    return (this.states.get(serverId)?.booting ?? []).some((entry) => entry.deviceHostId === target.deviceHostId && entry.deviceId === target.deviceId)
  }

  control(serverId: string, target: DeviceTargetRef): DeviceControlState {
    return this.states.get(serverId)?.controls.find((entry) => entry.deviceHostId === target.deviceHostId && entry.deviceId === target.deviceId)
      ?? { ...target, lease: null, agentPaused: false }
  }

  holdsControl(serverId: string, target: DeviceTargetRef): boolean {
    const generation = this.grants.get(deviceKey(serverId, target))
    return generation !== undefined && this.control(serverId, target).lease?.generation === generation
  }


  async configure(serverId: string, request: DeviceConfigureRequest): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceConfigure(request), true)
  }

  async saveHost(serverId: string, config: DeviceHostConfig): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceHostSave(config), true)
  }

  async removeHost(serverId: string, deviceHostId: string): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceHostRemove(deviceHostId), true)
  }

  testHost(serverId: string, config: DeviceHostConfig): Promise<DeviceHostTestResult> {
    return serverConnections.apiFor(serverId).deviceHostTest(config)
  }

  async updateTool(serverId: string, deviceHostId: string, tool: 'hub' | 'agent'): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceToolUpdate({ deviceHostId, tool }), true)
  }

  async pair(serverId: string, target: DeviceTargetRef): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).devicePair({ deviceHostId: target.deviceHostId, deviceId: target.deviceId }), true)
  }

  async retryHost(serverId: string, deviceHostId: string): Promise<void> {
    this.adopt(serverId, await serverConnections.apiFor(serverId).deviceHostRetry(deviceHostId), true)
  }


  open(serverId: string, sessionId: string, device: { deviceHostId: string; deviceId: string; platform: DevicePlatform }): Promise<DevicePreview> {
    return serverConnections.apiFor(serverId).deviceOpen({ sessionId, ...device })
  }

  close(serverId: string, sessionId: string, target: DeviceTargetRef): Promise<void> {
    return serverConnections.apiFor(serverId).deviceClose({ sessionId, ...target })
  }

  async shutdown(serverId: string, target: DeviceTargetRef & { platform: DevicePlatform }): Promise<void> {
    await this.ensureControl(serverId, target)
    await serverConnections.apiFor(serverId).deviceShutdown(target)
  }

  runningVirtualDevices(serverId: string): DeviceSummary[] {
    return this.devices(serverId).filter((device) => device.booted && !device.physical)
  }

  isStoppingFromList(serverId: string): boolean {
    return this.stoppingFromList.has(serverId)
  }

  async stopFromList(serverId: string, targets: readonly DeviceTargetRef[]): Promise<void> {
    if (this.isStoppingFromList(serverId)) return
    this.stoppingFromList.add(serverId)
    this.stopFailures.delete(serverId)
    const failures: string[] = []
    try {
      for (const target of targets) {
        const device = this.device(serverId, target)
        if (!device?.booted || device.physical) continue
        const { deviceHostId, deviceId, platform } = device
        try {
          await this.shutdown(serverId, { deviceHostId, deviceId, platform })
        } catch (cause) {
          failures.push(`${device.name}: ${deviceErrorMessage(cause)}`)
        }
      }
    } finally {
      if (failures.length) this.stopFailures.set(serverId, failures)
      this.stoppingFromList.delete(serverId)
    }
  }

  async screenshot(serverId: string, target: DeviceTargetRef): Promise<DeviceScreenshotResult> {
    return serverConnections.apiFor(serverId).deviceScreenshot(target)
  }


  async takeControl(serverId: string, target: DeviceTargetRef, sessionId?: string): Promise<DeviceControlResult> {
    const result = await serverConnections.apiFor(serverId).deviceControlAcquire({ ...target, sessionId })
    this.grants.set(deviceKey(serverId, target), result.lease.generation)
    return result
  }

  async ensureControl(serverId: string, target: DeviceTargetRef): Promise<void> {
    if (this.holdsControl(serverId, target)) return
    const current = this.control(serverId, target)
    if (current.lease && current.lease.holder.kind === 'agent' && !current.agentPaused) {
      throw new Error(`${current.lease.holder.label} is controlling this device. Take control first.`)
    }
    await this.takeControl(serverId, target)
  }

  async releaseControl(serverId: string, target: DeviceTargetRef): Promise<void> {
    this.grants.delete(deviceKey(serverId, target))
    await serverConnections.apiFor(serverId).deviceControlRelease(target)
  }

  async resumeAgent(serverId: string, target: DeviceTargetRef): Promise<void> {
    this.grants.delete(deviceKey(serverId, target))
    await serverConnections.apiFor(serverId).deviceControlResume(target)
  }

  async action(serverId: string, target: DeviceTargetRef, action: DeviceAction): Promise<DeviceDetail> {
    await this.ensureControl(serverId, target)
    const detail = await serverConnections.apiFor(serverId).deviceAction({ ...target, action })
    this.details.set(deviceKey(serverId, target), detail)
    return detail
  }

  async loadDetail(serverId: string, target: DeviceTargetRef): Promise<DeviceDetail> {
    const detail = await serverConnections.apiFor(serverId).deviceDetail(target)
    this.details.set(deviceKey(serverId, target), detail)
    return detail
  }

  detail(serverId: string, target: DeviceTargetRef): DeviceDetail | undefined {
    return this.details.get(deviceKey(serverId, target))
  }


  project(serverId: string, projectRoot: string): DeviceProjectInfo | undefined {
    const key = `${serverId}\u0000${projectRoot}`
    const known = this.projects.get(key)
    if (!known && !this.projectReads.has(key)) {
      this.projectReads.add(key)
      void serverConnections.apiFor(serverId).deviceProjectDetect(projectRoot).then(
        (info) => this.projects.set(key, info),
        () => this.projects.set(key, { isMobileApp: false, platforms: [], markers: [] }),
      )
    }
    return known
  }


  async loadBranches(serverId: string, projectPath: string): Promise<void> {
    const key = `${serverId}\u0000${projectPath}`
    const version = (this.branchVersions.get(key) ?? 0) + 1
    this.branchVersions.set(key, version)
    this.branches.delete(key)
    this.branchErrors.delete(key)
    try {
      const branches = await loadDeviceRunBranches(serverConnections.apiFor(serverId), projectPath)
      if (this.branchVersions.get(key) === version) this.branches.set(key, branches)
    } catch (cause) {
      if (this.branchVersions.get(key) === version) this.branchErrors.set(key, deviceErrorMessage(cause))
    }
  }

  runs(serverId: string): DeviceRun[] {
    return this.states.get(serverId)?.runs ?? []
  }

  startRun(serverId: string, request: DeviceRunStartRequest, confirm: (question: string) => boolean): Promise<DeviceRun | null> {
    return startDeviceRun(serverConnections.apiFor(serverId), request, confirm)
  }

  cancelRun(serverId: string, runId: string): Promise<void> {
    return serverConnections.apiFor(serverId).deviceRunCancel(runId)
  }

  runLog(serverId: string, runId: string): Promise<DeviceRunLog> {
    return serverConnections.apiFor(serverId).deviceRunLog(runId)
  }


  async installBuild(serverId: string, target: DeviceTargetRef, build: DeviceBuild): Promise<void> {
    await installDeviceBuild(serverConnections.apiFor(serverId), target, build, this.control(serverId, target), this.holdsControl(serverId, target))
  }

  removeBuild(serverId: string, buildId: string): Promise<void> {
    return serverConnections.apiFor(serverId).deviceBuildRemove(buildId)
  }

  async buildDownloadUrl(serverId: string, build: DeviceBuild): Promise<string> {
    if (!build.assetId) throw new Error('Only Android builds can be downloaded.')
    const signed = await serverConnections.apiFor(serverId).assetCreateUrl(undefined, { assetId: build.assetId, name: buildDownloadName(build) })
    return new URL(signed.relativeUrl, serverConnections.httpOriginFor(serverId)).toString()
  }


  async streamUrl(serverId: string, target: DeviceTargetRef): Promise<string> {
    try {
      const { path } = await serverConnections.apiFor(serverId).deviceStreamUrl(target)
      return new URL(path, serverConnections.httpOriginFor(serverId)).toString()
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : String(cause)
      const message = deviceErrorMessage(cause)
      if (message !== raw) throw new DeviceStreamEnded(message)
      throw cause
    }
  }
}

export const devicesStore = new DevicesStore()
devicesStore.follow()

