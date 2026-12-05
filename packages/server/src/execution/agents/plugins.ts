import { existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { renameRetrying } from '../../platform/rename-retry'
import { dirname, join } from 'node:path'
import { createLogger } from '../../logger'
import { appVersion, bundledResourcesDir, isPackagedRuntime, solusDir } from '../../platform/paths'
import { memberUsers } from '../../host/member-users'

const log = createLogger('Plugins', 'plugins.ts')

function bundledPluginsDir(): string {
  return join(bundledResourcesDir(), 'plugins')
}

export function pluginsDir(): string {
  const shared = memberUsers()?.layout()?.shared
  return shared ? join(shared, 'plugins') : join(solusDir(), 'plugins')
}

export function solusPluginsDir(): string {
  return join(pluginsDir(), 'solus')
}

const STAMP_NAME = '.solus-plugins-stamp'

function stagingDir(): string {
  return `${pluginsDir()}.incoming`
}

async function symlinkAlreadyCurrent(source: string): Promise<boolean> {
  try {
    const stat = await lstat(pluginsDir())
    if (!stat.isSymbolicLink()) return false
    return (await readlink(pluginsDir())) === source
  } catch {
    return false
  }
}

async function copyAlreadyCurrent(): Promise<boolean> {
  try {
    return (await readFile(join(pluginsDir(), STAMP_NAME), 'utf8')).trim() === appVersion()
  } catch {
    return false
  }
}

async function copyTree(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true })
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    if (entry.isDirectory()) await copyTree(from, to)
    else if (entry.isFile()) await copyFile(from, to)
  }
}

export async function syncBundledPlugins(): Promise<void> {
  const source = bundledPluginsDir()
  if (!existsSync(source)) {
    log.warn('bundled_plugins_source_missing', { source })
    return
  }
  const packaged = isPackagedRuntime()
  try {
    if (packaged ? await copyAlreadyCurrent() : await symlinkAlreadyCurrent(source)) return
    const destination = pluginsDir()
    const staging = stagingDir()
    await mkdir(dirname(destination), { recursive: true })
    if (packaged) {
      await rm(staging, { recursive: true, force: true })
      await copyTree(source, staging)
      await writeFile(join(staging, STAMP_NAME), appVersion(), { mode: 0o644 })
      await rm(destination, { recursive: true, force: true })
      await renameRetrying(staging, destination)
      return
    }
    await rm(destination, { recursive: true, force: true })
    await symlink(source, destination, 'dir')
  } catch (err) {
    log.warn('bundled_plugins_sync_failed', { error: err instanceof Error ? err.message : String(err) })
  }
}
