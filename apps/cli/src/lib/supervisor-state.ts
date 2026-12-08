import { accessSync, constants, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isManagedVersion } from '@solus/contracts/host-install'
import { readReleaseManifest } from './server-release'
import { ServerUpdate } from './server-update'
import { currentVersionDir, versionsDir } from './version-store'

function lockPath(runtimeDir: string): string {
  return join(runtimeDir, 'supervisor.pid')
}

function checkInstallationAccess(runtimeDir: string): void {
  const current = currentVersionDir(runtimeDir)
  if (!current) throw new Error('No active Solus installation was found. Run the installer first.')
  if (!isManagedVersion(current)) throw new Error('Remote updates require a packaged server installation.')
  readReleaseManifest(current)
  accessSync(versionsDir(runtimeDir), constants.W_OK)
  accessSync(runtimeDir, constants.W_OK)
}

function acquireSupervisorLock(path: string): void {
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, 'utf8'))
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('Invalid supervisor lock. Check this host manually.')
    try { process.kill(pid, 0) }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH') rmSync(path)
      else throw error
    }
  }
  try { writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 }) }
  catch { throw new Error('Another server owns this installation. Stop duplicate servers before starting it again.') }
}

export function prepareSupervisorState(runtimeDir: string, dataDir: string) {
  let supported = true
  let reason: string | null = null
  try {
    checkInstallationAccess(runtimeDir)
  } catch {
    supported = false
    reason = 'Run solus update on this host.'
  }

  const lock = lockPath(runtimeDir)
  let update: ServerUpdate | null = null
  if (supported) {
    acquireSupervisorLock(lock)
    try {
      update = ServerUpdate.recover({ runtimeDir, dataDir })
    } catch (error) {
      rmSync(lock, { force: true })
      throw error
    }
  }

  return {
    update,
    supported,
    reason,
    lockPath: lock,
    ownsLock: supported,
    launchInstallDir: currentVersionDir(runtimeDir) ?? undefined,
  }
}
