import { existsSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { renameRetrying } from './rename-retry'

export function versionsDir(runtimeDir: string): string {
  return join(runtimeDir, 'versions')
}

export function versionDir(runtimeDir: string, version: string): string {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version.')
  return join(versionsDir(runtimeDir), version)
}

export function currentLink(runtimeDir: string): string {
  return join(runtimeDir, 'current')
}

export function currentVersionDir(runtimeDir: string): string | null {
  const link = currentLink(runtimeDir)
  if (!existsSync(link)) return null
  return realpathSync(link)
}

export function currentVersionName(runtimeDir: string): string | null {
  const link = currentLink(runtimeDir)
  if (!existsSync(link)) return null
  try {
    return basename(readlinkSync(link))
  } catch {
    return null
  }
}

export function activateVersion(runtimeDir: string, version: string, platform: NodeJS.Platform = process.platform): void {
  const target = versionDir(runtimeDir, version)
  if (!existsSync(target)) throw new Error(`Version ${version} is not installed at ${target}`)
  const link = currentLink(runtimeDir)
  if (platform === 'win32') {
    try { unlinkSync(link) } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
    symlinkSync(target, link, 'junction')
    return
  }
  const staged = `${link}.next-${process.pid}`
  rmSync(staged, { force: true })
  symlinkSync(target, staged)
  renameSync(staged, link)
}

export function removeVersion(runtimeDir: string, version: string): void {
  rmSync(versionDir(runtimeDir, version), { recursive: true, force: true })
}

export function finalizeStagedVersion(stagedDir: string, runtimeDir: string, version: string): void {
  renameRetrying(stagedDir, versionDir(runtimeDir, version))
  rmSync(dirname(stagedDir), { recursive: true, force: true })
}

export function pruneStaleDownloads(runtimeDir: string): void {
  const dir = versionsDir(runtimeDir)
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.download-')) rmSync(join(dir, entry), { recursive: true, force: true })
  }
}
