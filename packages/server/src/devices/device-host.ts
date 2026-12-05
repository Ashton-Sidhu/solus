import type {
  DeviceHostSummary,
  DevicePlatform,
  DevicePlatformAvailability,
  DeviceSummary,
} from '@solus/contracts/device-types'
import type { DeviceCommandRunner } from './device-process'
import type { DeviceToolName } from './device-toolchain'


export interface DeviceHostReady {
  hubOrigin: string
  devices?: {
    list(): Promise<DeviceSummary[]>
    boot(device: DeviceSummary): Promise<string>
    shutdown(deviceId: string): Promise<void>
    screenshot(device: DeviceSummary): Promise<Uint8Array>
    agentEndpoint(deviceId: string): AgentDeviceEndpoint | null
  }
  upstream?: (deviceId: string, route: string) => { url: string; headers: { authorization: string }; protocols?: string[] } | null
  serveSimOnly?: boolean
  nodePath: string
  run: DeviceCommandRunner
  helpers: { serveSimAxSettings: string | null; serveSimCli: string | null }
}

export interface AgentDeviceEndpoint {
  baseUrl: string
  token: string
  deviceId?: string | null
  session?: string
  stateDir?: string
  installDirectory?: string
}

export interface DeviceHostAgentReady extends DeviceHostReady {
  agentDevice: AgentDeviceEndpoint | null
}

export type DeviceHostPhase = 'installing' | 'starting'
export type DeviceHostPhaseListener = (phase: DeviceHostPhase, detail?: string) => void

export class DeviceHostError extends Error {
  constructor(readonly deviceHostId: string, readonly step: string, detail?: string) {
    super(`Device host ${deviceHostId} failed while ${step}${detail ? `: ${detail}` : ''}.`)
  }
}

export interface DeviceHost {
  readonly deviceHostId: string
  readonly kind: 'local' | 'ssh' | 'simlock'
  recover?(): Promise<void>
  summary(): Promise<DeviceHostSummary>
  platformAvailability(platform: DevicePlatform): Promise<DevicePlatformAvailability>
  androidEmulatorsAvailable?(): boolean
  ensureReady(onPhase: DeviceHostPhaseListener): Promise<DeviceHostReady>
  ensureAgentReady(onPhase: DeviceHostPhaseListener): Promise<DeviceHostAgentReady>
  current(): DeviceHostReady | null
  updateTool(tool: DeviceToolName): Promise<void>
  stopAgent(): Promise<void>
  stop(): Promise<void>
}
