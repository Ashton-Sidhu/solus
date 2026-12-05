import { readFileSync } from 'fs'
import { chmod, mkdir, rename, rm, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { appLinkOf, type AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import { ICNS_SIZES, icnsFile } from '@solus/desktop-main/app-shortcuts/icon-files'
import {
  appShortcutId,
  appShortcutIdentifier,
  bundleIdentifierOf,
  macLauncherInfoPlist,
  macLauncherScript,
} from '@solus/desktop-main/app-shortcuts/launcher-files'
import {
  freeLauncherPath,
  isDirectChild,
  launcherFolderName,
  trashLauncher,
  type AppLaunchers,
  type SolusInstall,
  type TrashShell,
} from '@solus/desktop-main/app-shortcuts/launchers'

const RELEASE_BUNDLE_ID = 'com.solus.app'

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf-8')
  } catch {
    return null
  }
}

export function solusBundleIdentifier(executablePath: string): string {
  const infoPlist = readText(resolve(executablePath, '../../Info.plist'))
  return (infoPlist && bundleIdentifierOf(infoPlist)) ?? RELEASE_BUNDLE_ID
}

export function macAppLaunchers(install: Pick<SolusInstall, 'isPackaged' | 'executablePath' | 'homeDirectory'>, shell: TrashShell): AppLaunchers {
  const directory = join(install.homeDirectory, 'Applications', launcherFolderName(install))
  const isOwned = (target: AppShortcutTarget, bundle: string) => {
    if (!isDirectChild(directory, bundle)) return false
    const infoPlist = readText(join(bundle, 'Contents', 'Info.plist'))
    return infoPlist !== null && bundleIdentifierOf(infoPlist) === appShortcutIdentifier(target)
  }

  return {
    async write(launcher) {
      const { target } = launcher
      await mkdir(directory, { recursive: true })
      const bundle = freeLauncherPath(directory, launcher, '.app', (path) => isOwned(target, path))
      if (!bundle) throw new Error('Other files hold every name this shortcut can have.')
      const staging = join(directory, `.${appShortcutId(target)}.staging.app`)
      await rm(staging, { recursive: true, force: true })
      await mkdir(join(staging, 'Contents', 'MacOS'), { recursive: true })
      await mkdir(join(staging, 'Contents', 'Resources'), { recursive: true })
      const program = join(staging, 'Contents', 'MacOS', 'launcher')
      await writeFile(program, macLauncherScript(appLinkOf(target), solusBundleIdentifier(install.executablePath)))
      await chmod(program, 0o755)
      await writeFile(
        join(staging, 'Contents', 'Resources', 'icon.icns'),
        icnsFile(ICNS_SIZES.map((size) => ({ size, png: launcher.iconPng(size) }))),
      )
      await writeFile(join(staging, 'Contents', 'Info.plist'), macLauncherInfoPlist(launcher.name, target))
      const { previousPath } = launcher
      if (previousPath && previousPath !== bundle && isOwned(target, previousPath)) await rm(previousPath, { recursive: true, force: true })
      await rm(bundle, { recursive: true, force: true })
      await rename(staging, bundle)
      return bundle
    },
    async remove(target, path) {
      return isOwned(target, path) ? trashLauncher(shell, target, path) : { launcher: 'removed' }
    },
    async forget() {},
    windowIdentity: () => ({ iconPath: null, taskbar: null }),
  }
}
