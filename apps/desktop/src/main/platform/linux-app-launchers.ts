import { existsSync } from 'fs'
import { mkdir, rename, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { appLinkOf, type AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import { appShortcutId, desktopEntryArgument, linuxDesktopEntry, linuxLinkHandlerEntry } from '@solus/desktop-main/app-shortcuts/launcher-files'
import type { AppLaunchers, SolusInstall } from '@solus/desktop-main/app-shortcuts/launchers'

const ICON_SIZE = 256

export const LINUX_LINK_MIME_TYPE = 'x-scheme-handler/solus'

function applicationsDirectory(install: Pick<SolusInstall, 'homeDirectory' | 'env'>): string {
  return join(install.env.XDG_DATA_HOME || join(install.homeDirectory, '.local', 'share'), 'applications')
}

export async function writeLinuxLinkHandler(
  install: Pick<SolusInstall, 'executablePath' | 'launchArguments' | 'homeDirectory' | 'env'>,
): Promise<string> {
  const directory = applicationsDirectory(install)
  const name = 'solus-link-handler.desktop'
  const entry = join(directory, name)
  await mkdir(directory, { recursive: true })
  const staging = `${entry}.staging`
  await writeFile(staging, linuxLinkHandlerEntry([install.env.APPIMAGE || install.executablePath, ...install.launchArguments]), { mode: 0o644 })
  await rename(staging, entry)
  return name
}

export function linuxAppLaunchers(
  install: Pick<SolusInstall, 'isPackaged' | 'executablePath' | 'launchArguments' | 'filesDirectory' | 'homeDirectory' | 'env'>,
): AppLaunchers {
  const directory = applicationsDirectory(install)
  const entryPath = (target: AppShortcutTarget) =>
    join(directory, `${install.isPackaged ? 'solus-app' : 'solus-dev-app'}-${appShortcutId(target)}.desktop`)
  const iconPath = (target: AppShortcutTarget) => join(install.filesDirectory, `${appShortcutId(target)}.png`)

  return {
    async write(launcher) {
      const { target } = launcher
      await mkdir(directory, { recursive: true })
      await mkdir(install.filesDirectory, { recursive: true })
      await writeFile(iconPath(target), launcher.iconPng(ICON_SIZE))
      const entry = entryPath(target)
      const staging = `${entry}.staging`
      await writeFile(staging, linuxDesktopEntry({
        name: launcher.name,
        command: [install.env.APPIMAGE || install.executablePath, ...install.launchArguments, appLinkOf(target)],
        iconPath: iconPath(target),
      }), { mode: 0o644 })
      await rename(staging, entry)
      return entry
    },
    async remove(target, path) {
      if (path !== entryPath(target)) return { launcher: 'removed' }
      await rm(path, { force: true })
      await rm(iconPath(target), { force: true })
      return { launcher: 'removed' }
    },
    async forget(target) {
      await rm(iconPath(target), { force: true })
    },
    windowIdentity: (target) => ({ iconPath: existsSync(iconPath(target)) ? iconPath(target) : null, taskbar: null }),
  }
}

export function linuxAutostartPath(install: Pick<SolusInstall, 'isPackaged' | 'homeDirectory' | 'env'>): string {
  const directory = join(install.env.XDG_CONFIG_HOME || join(install.homeDirectory, '.config'), 'autostart')
  return join(directory, install.isPackaged ? 'solus.desktop' : 'solus-dev.desktop')
}

export function linuxAutostartEntry(install: Pick<SolusInstall, 'executablePath' | 'launchArguments' | 'env'> & { loginArgument: string }): string {
  const command = [install.env.APPIMAGE || install.executablePath, ...install.launchArguments, install.loginArgument]
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Solus',
    `Exec=${command.map(desktopEntryArgument).join(' ')}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}
