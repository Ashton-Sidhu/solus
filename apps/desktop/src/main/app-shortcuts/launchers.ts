import { existsSync } from 'fs'
import { isAbsolute, join, relative, resolve, sep } from 'path'
import type { AppDetailsOptions } from 'electron'
import type { AppShortcutRemoval, AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import { createLogger } from '@solus/server/logger'
import { launcherNameCandidates } from './launcher-files'

const log = createLogger('main', 'app-launchers')

export interface AppLauncher {
  target: AppShortcutTarget
  name: string
  iconPng(size: number): Uint8Array
  previousPath: string | null
}

export interface AppWindowIdentity {
  iconPath: string | null
  taskbar: AppDetailsOptions | null
}

export interface AppLaunchers {
  write(launcher: AppLauncher): Promise<string>
  remove(target: AppShortcutTarget, path: string): Promise<AppShortcutRemoval>
  forget(target: AppShortcutTarget): Promise<void>
  windowIdentity(target: AppShortcutTarget, name: string): AppWindowIdentity
}

export interface TrashShell {
  trashItem(path: string): Promise<void>
}

export async function trashLauncher(shell: TrashShell, target: AppShortcutTarget, path: string): Promise<AppShortcutRemoval> {
  try {
    await shell.trashItem(path)
    return { launcher: 'trashed' }
  } catch (error) {
    log.warn('app_launcher_trash_failed', { appId: target.appId, host: target.host, error: error instanceof Error ? error.message : String(error) })
    return { launcher: 'kept', launcherPath: path }
  }
}

export interface SolusInstall {
  isPackaged: boolean
  executablePath: string
  launchArguments: readonly string[]
  filesDirectory: string
  homeDirectory: string
  appDataDirectory: string
  env: NodeJS.ProcessEnv
}

export function launcherFolderName(install: Pick<SolusInstall, 'isPackaged'>): string {
  return install.isPackaged ? 'Solus Apps' : 'Solus Apps (Dev)'
}

export function isDirectChild(directory: string, path: string): boolean {
  const fromDirectory = relative(directory, resolve(path))
  return fromDirectory !== '' && !isAbsolute(fromDirectory) && !fromDirectory.startsWith('..') && !fromDirectory.includes(sep)
}

export function freeLauncherPath(
  directory: string,
  launcher: Pick<AppLauncher, 'name' | 'target'>,
  extension: string,
  isOwned: (path: string) => boolean,
): string | null {
  for (const name of launcherNameCandidates(launcher.name, launcher.target)) {
    const candidate = join(directory, `${name}${extension}`)
    if (!existsSync(candidate) || isOwned(candidate)) return candidate
  }
  return null
}
