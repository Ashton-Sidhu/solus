import { join } from 'node:path'
import type { DeviceConfigureRequest, DeviceState, SshDeviceHostConfig } from '@solus/contracts/device-types'
import { writeAssetBytes } from '../data/assets/assets'
import { dataDir } from '../platform/paths'
import { DeviceAgentBridge } from './device-agent-bridge'
import { DeviceBuildStore } from './device-builds'
import { DeviceRuns } from './device-run'
import { DeviceHubProxy } from './device-hub-proxy'
import { spawnHelper } from './device-helpers'
import type { DeviceHost } from './device-host'
import { DeviceManager } from './device-manager'
import { runDeviceCommand } from './device-process'
import { DeviceSettingsStore } from './device-settings-store'
import { DeviceToolchain } from './device-toolchain'
import { SimlockDeviceHost } from './simlock-device-host'
import { LocalDeviceHost, processCommandLine } from './local-device-host'


export interface DeviceDomain {
  manager: DeviceManager
  hubProxy: DeviceHubProxy
  agentConfigDir: string
  toolchain: DeviceToolchain
  bridge: DeviceAgentBridge
  runs: DeviceRuns
  dropClient: (clientId: string) => void
}

export interface DeviceDomainOptions {
  publish: (state: DeviceState) => void
  surfaceRequested: (payload: { sessionId: string; devicePreviewId: string; openedBy: 'user' | 'agent' }) => void
  makeSshHost?: (config: SshDeviceHostConfig, deps: { toolchain: DeviceToolchain; stateDir: string }) => DeviceHost
  isLocalSshTarget?: (config: SshDeviceHostConfig) => Promise<boolean>
  root?: string
}

let current: DeviceDomain | null = null

export function initDeviceDomain(options: DeviceDomainOptions): DeviceDomain {
  const root = options.root ?? join(dataDir(), 'devices')
  const toolchain = new DeviceToolchain(join(root, 'tools'), runDeviceCommand)
  const stateDir = join(root, 'state')
  const localHost = new LocalDeviceHost({
    stateDir: join(stateDir, 'local'),
    toolchain,
    run: runDeviceCommand,
    spawn: spawnHelper,
    processCommandLine: (pid) => processCommandLine(pid, runDeviceCommand),
  })
  const makeSshHost = options.makeSshHost
  let manager: DeviceManager | null = null
  let runs: DeviceRuns | null = null
  const bridge = new DeviceAgentBridge({
    endpoint: (deviceHostId, deviceId) => manager?.agentEndpoint(deviceHostId, deviceId) ?? null,
    acquire: (binding, holder) => { manager!.control.acquireForAgent(binding, holder) },
  })
  manager = new DeviceManager({
    settings: new DeviceSettingsStore(join(root, 'settings.json')),
    localHost,
    makeSshHost: makeSshHost ? (config) => makeSshHost(config, { toolchain, stateDir: join(stateDir, 'ssh', config.id) }) : undefined,
    isLocalSshTarget: options.isLocalSshTarget,
    makeCloudHost: (config) => new SimlockDeviceHost(config, join(stateDir, 'simlock', config.id), toolchain, runDeviceCommand),
    publish: options.publish,
    surfaceRequested: options.surfaceRequested,
    storeImage: async (bytes) => ({ assetId: (await writeAssetBytes(bytes, 'png')).id }),
    builds: new DeviceBuildStore({ path: join(root, 'builds.json'), run: runDeviceCommand }),
    runs: () => runs?.list() ?? [],
    revokeAgentBindings: (predicate) => bridge.revoke(predicate),
  })
  const runner = new DeviceRuns({ manager, approvalsPath: join(root, 'run-approvals.json'), changed: () => manager?.changed() })
  runs = runner
  const hubProxy = new DeviceHubProxy({
    hubOrigin: async (target) => (await manager!.resolveDevice(target.deviceHostId, target.deviceId)).ready.hubOrigin,
    upstream: async (target, route) => {
      const { ready } = await manager!.resolveDevice(target.deviceHostId, target.deviceId)
      return ready.upstream ? ready.upstream(target.deviceId, route) : undefined
    },
    serveSimOnly: (target) => manager?.currentReadiness(target.deviceHostId)?.serveSimOnly ?? false,
    holdsControl: (target, clientId) => {
      const holder = manager!.control.state(target).lease?.holder
      return holder?.kind === 'user' && holder.clientId === clientId
    },
  })
  const dropClient = (clientId: string) => {
    hubProxy.dropClient(clientId)
    manager!.control.dropClient(clientId)
  }
  current = { manager, hubProxy, agentConfigDir: join(stateDir, 'agent-config'), toolchain, bridge, runs: runner, dropClient }
  return current
}


export function configureDevices(domain: DeviceDomain, request: DeviceConfigureRequest): Promise<DeviceState> {
  if (request.enabled === false) domain.runs.dispose()
  return domain.manager.configure(request)
}

export function deviceDomain(): DeviceDomain | null {
  return current
}
