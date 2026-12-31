import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { UplinkStatus } from '@solus/contracts/uplink'
import { updateCheckError, type HostUpdateStatus, type UpdateCheckState } from '@solus/contracts/host-update-types'
import { describeReach, readCloudMachineRecord } from './cloud-machine'
import { readReleaseManifest } from './server-release'
import { withLocalRpc } from './local-rpc'
import { isProcessAlive, localConnectHost, readLockFile, type RuntimePaths } from './runtime'
import { serviceEnvFor } from './setup'
import { isServicePlatform, serviceStatus } from './service'
import { hostForUrl } from '@solus/contracts/entrypoint'

export async function reportStatus(paths: RuntimePaths, log: (line: string) => void): Promise<void> {
  const manifestPath = join(paths.installDir, 'server-release.json')
  const version = existsSync(manifestPath) ? readReleaseManifest(paths.installDir).version : null
  log(`Installed version: ${version ?? 'unknown'} (${paths.installDir})`)

  const lock = readLockFile(paths.lockFile)
  const running = !!lock && isProcessAlive(lock.pid)
  log(`Server: ${running ? `running (pid ${lock!.pid}, http://${hostForUrl(localConnectHost(lock!.host))}:${lock!.port})` : 'not running'}`)

  reportService(paths, log)

  if (!running) return
  const cloudMachine = readCloudMachineRecord(paths.dataDir)
  if (cloudMachine) {
    log(`Solus Cloud: cloud host of organization ${cloudMachine.registration.organizationId}`)
    log(`  ${cloudMachine.tunnel ? describeReach(cloudMachine.tunnel, cloudMachine.reach, cloudMachine.registration.hasManagedCompute === true) : 'Not linked yet'}`)
    log('  See the machine in the Solus console for live status.')
    return
  }
  try {
    const serverUrl = `http://${hostForUrl(localConnectHost(lock!.host))}:${lock!.port}`
    const status = await withLocalRpc<HostUpdateStatus>(serverUrl, (call) => call('hostUpdateStatus'))
    log(`Running version: ${status.currentVersion}${checkNote(status.check)}`)
    const operation = status.serverUpdate?.operation
    if (operation) log(`Update: ${operation.phase} (${operation.version})${operation.message ? ` — ${operation.message}` : ''}`)
    const uplink = await withLocalRpc<UplinkStatus>(serverUrl, (call) => call('uplinkStatus'))
    log(`Solus account: ${uplink.registration.registered ? 'registered' : 'not registered'}`)
    for (const provider of status.providers) {
      log(`  ${provider.agent}: ${provider.installedVersion ?? 'not installed'}${checkNote(provider.check)}`)
    }
  } catch (error) {
    log(`  Could not read live status: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function checkNote(check: UpdateCheckState): string {
  const error = updateCheckError(check)
  const notes = [check.kind === 'available' && `${check.latestVersion} available`, error && `update check failed: ${error}`].filter(Boolean)
  return notes.length ? ` (${notes.join('; ')})` : ''
}

function reportService(paths: RuntimePaths, log: (line: string) => void): void {
  if (!isServicePlatform(process.platform)) return
  const svc = serviceStatus(serviceEnvFor(paths))
  if (!svc.installed) {
    log('Service: not installed — run `solus setup` to run Solus in the background.')
    return
  }
  log(`Service: ${svc.active ? 'active' : svc.enabled ? 'enabled, not running' : 'installed, disabled'}`)
  if (!svc.active) log('  Start or repair with `solus setup`; inspect `solus logs` if startup fails.')
  if (svc.detail) log(`  ${svc.detail}`)
}
