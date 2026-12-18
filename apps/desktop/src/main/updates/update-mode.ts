import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

interface LinuxInstall {
  executable: string
  uid?: number
  arch: string
  env: NodeJS.ProcessEnv
}

export function desktopUpdateMode(
  platform: string,
  packaged: boolean,
  appImage?: string,
  install: LinuxInstall = { executable: process.execPath, uid: process.getuid?.(), arch: process.arch, env: process.env },
): 'automatic' | 'manual' | 'extracted' | 'development' {
  if (!packaged) return 'development'
  if (platform !== 'linux') return 'automatic'
  const { executable, env } = install
  const root = dirname(executable)
  if (env.SNAP || env.SNAP_NAME || env.FLATPAK_ID || existsSync('/.flatpak-info') || existsSync(join(root, 'resources/package-type'))) return 'manual'
  if (appImage) return 'automatic'
  return isExtractedAppImage(install) ? 'extracted' : 'manual'
}

function isExtractedAppImage({ executable, uid, arch }: LinuxInstall): boolean {
  const root = dirname(executable)
  if (!uid || arch !== 'x64' || executable !== join(root, 'solus')) return false

  try {
    if (lstatSync(root).uid !== uid) return false
    const desktop = join(root, 'com.solus.app.desktop')
    for (const file of [executable, join(root, 'AppRun'), desktop, join(root, 'resources/app-update.yml')]) {
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.uid !== uid) return false
      if (file === desktop && stat.size > 64 * 1024) return false
    }
    const entry = readFileSync(desktop, 'utf8')
    return /^Exec=AppRun(?:\s|$)/m.test(entry) && /^X-AppImage-Version=\S+/m.test(entry)
  } catch {}
  return false
}
