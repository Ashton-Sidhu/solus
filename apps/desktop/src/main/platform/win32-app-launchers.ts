import { existsSync } from 'fs'
import { mkdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import type { AppDetailsOptions, ShortcutDetails } from 'electron'
import { appLinkOf, type AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import { ICO_SIZES, icoFile } from '@solus/desktop-main/app-shortcuts/icon-files'
import { appShortcutId, appShortcutIdentifier, windowsShortcutArguments } from '@solus/desktop-main/app-shortcuts/launcher-files'
import {
  freeLauncherPath,
  isDirectChild,
  launcherFolderName,
  trashLauncher,
  type AppLaunchers,
  type SolusInstall,
  type TrashShell,
} from '@solus/desktop-main/app-shortcuts/launchers'

function windowsShortcutIconPath(install: Pick<SolusInstall, 'filesDirectory'>, target: AppShortcutTarget): string {
  return join(install.filesDirectory, `${appShortcutId(target)}.ico`)
}

export interface ShortcutShell extends TrashShell {
  readShortcutLink(shortcutPath: string): Pick<ShortcutDetails, 'appUserModelId'>
  writeShortcutLink(shortcutPath: string, operation: 'create', options: ShortcutDetails): boolean
}

export function windowsAppLaunchers(
  install: Pick<SolusInstall, 'isPackaged' | 'executablePath' | 'launchArguments' | 'filesDirectory' | 'appDataDirectory'>,
  shell: ShortcutShell,
): AppLaunchers {
  const directory = join(install.appDataDirectory, 'Microsoft', 'Windows', 'Start Menu', 'Programs', launcherFolderName(install))
  const isOwned = (target: AppShortcutTarget, shortcut: string) => {
    if (!isDirectChild(directory, shortcut)) return false
    try {
      return shell.readShortcutLink(shortcut).appUserModelId === appShortcutIdentifier(target)
    } catch {
      return false
    }
  }

  return {
    async write(launcher) {
      const { target } = launcher
      await mkdir(directory, { recursive: true })
      await mkdir(install.filesDirectory, { recursive: true })
      const icon = windowsShortcutIconPath(install, target)
      await writeFile(icon, icoFile(ICO_SIZES.map((size) => ({ size, png: launcher.iconPng(size) }))))
      const shortcut = freeLauncherPath(directory, launcher, '.lnk', (path) => isOwned(target, path))
      if (!shortcut) throw new Error('Other files hold every name this shortcut can have.')
      const written = shell.writeShortcutLink(shortcut, 'create', {
        target: install.executablePath,
        args: windowsShortcutArguments([...install.launchArguments, appLinkOf(target)]),
        description: launcher.name,
        icon,
        iconIndex: 0,
        appUserModelId: appShortcutIdentifier(target),
      })
      if (!written) throw new Error('Windows did not write the shortcut.')
      const { previousPath } = launcher
      if (previousPath && previousPath !== shortcut && isOwned(target, previousPath)) await rm(previousPath, { force: true })
      return shortcut
    },
    async remove(target, path) {
      const removal = isOwned(target, path) ? await trashLauncher(shell, target, path) : { launcher: 'removed' as const }
      if (removal.launcher === 'removed') await rm(windowsShortcutIconPath(install, target), { force: true })
      return removal
    },
    async forget(target) {
      await rm(windowsShortcutIconPath(install, target), { force: true })
    },
    windowIdentity(target, name) {
      const icon = windowsShortcutIconPath(install, target)
      const iconPath = existsSync(icon) ? icon : null
      const taskbar: AppDetailsOptions = {
        appId: appShortcutIdentifier(target),
        relaunchCommand: windowsShortcutArguments([install.executablePath, ...install.launchArguments, appLinkOf(target)]),
        relaunchDisplayName: name || 'Solus',
      }
      if (iconPath) {
        taskbar.appIconPath = iconPath
        taskbar.appIconIndex = 0
      }
      return { iconPath, taskbar }
    },
  }
}
