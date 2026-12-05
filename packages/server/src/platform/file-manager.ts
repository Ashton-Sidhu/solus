import { execFile, spawn } from 'child_process'
import { stat } from 'fs/promises'
import type { FileManagerKind } from '@solus/contracts/types'
import { findOnPath, hostCliEnv } from '../cli-env'
import { createLogger } from '../logger'


const log = createLogger('main', 'file-manager')

export interface FileManagerHost {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  path: string
  hasDirectoryHandler: () => Promise<boolean>
}

const LINUX_DIRECTORY_HANDLER_PROBE_MS = 2000

function usesWindowsHostFromWsl({ platform, env }: FileManagerHost): boolean {
  return platform === 'linux'
    && (env.WSL_DISTRO_NAME !== undefined || env.WSL_INTEROP !== undefined)
    && env.SSH_CONNECTION === undefined
    && env.SSH_TTY === undefined
    && env.container === undefined
}

function hasGraphicalLinuxSession(env: NodeJS.ProcessEnv): boolean {
  return [env.DISPLAY, env.WAYLAND_DISPLAY].some((value) => !!value?.trim())
}

function preferredCommand(host: FileManagerHost): string | undefined {
  switch (host.platform) {
    case 'darwin': return 'open'
    case 'win32': return 'explorer'
    default:
      if (usesWindowsHostFromWsl(host)) return host.env.WSL_DISTRO_NAME?.trim() ? 'explorer.exe' : undefined
      return hasGraphicalLinuxSession(host.env) ? 'xdg-open' : undefined
  }
}

function hasLinuxDirectoryHandler(env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!findOnPath('xdg-mime', env.PATH ?? '')) return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile('xdg-mime', ['query', 'default', 'inode/directory'], {
      encoding: 'utf8',
      env,
      timeout: LINUX_DIRECTORY_HANDLER_PROBE_MS,
    }, (error, stdout) => resolve(!error && stdout.trim().length > 0))
  })
}

async function isUsableCommand(command: string, host: FileManagerHost): Promise<boolean> {
  if (host.platform === 'win32') return true
  if (!findOnPath(command, host.path)) return false
  return command !== 'xdg-open' || await host.hasDirectoryHandler()
}

export async function resolveFileManagerCommand(host: FileManagerHost): Promise<string | undefined> {
  const command = preferredCommand(host)
  if (command && await isUsableCommand(command, host)) return command
  if (usesWindowsHostFromWsl(host) && hasGraphicalLinuxSession(host.env) && await isUsableCommand('xdg-open', host)) {
    return 'xdg-open'
  }
  return undefined
}

export function fileManagerKindOf(command: string): FileManagerKind {
  if (command === 'open') return 'finder'
  if (command === 'explorer' || command === 'explorer.exe') return 'file-explorer'
  return 'files'
}

function wslExplorerPath(target: string, distroName: string): string {
  const relativePath = target.replace(/^\/+/, '').replaceAll('/', '\\')
  return `\\\\wsl.localhost\\${distroName}${relativePath ? `\\${relativePath}` : ''}`
}

export function fileManagerArgs(target: string, command: string, env: NodeJS.ProcessEnv): string[] {
  return command === 'explorer.exe' && env.WSL_DISTRO_NAME !== undefined
    ? [wslExplorerPath(target, env.WSL_DISTRO_NAME)]
    : [target]
}

function thisHost(): FileManagerHost {
  const env = hostCliEnv()
  return {
    platform: process.platform,
    env,
    path: env.PATH ?? '',
    hasDirectoryHandler: () => hasLinuxDirectoryHandler(env),
  }
}


let hostCommand: Promise<string | undefined> | null = null
function hostFileManagerCommand(): Promise<string | undefined> {
  hostCommand ??= resolveFileManagerCommand(thisHost()).catch(() => undefined)
  return hostCommand
}

export async function hostFileManager(): Promise<FileManagerKind | undefined> {
  const command = await hostFileManagerCommand()
  return command ? fileManagerKindOf(command) : undefined
}

export async function openInFileManager(target: string): Promise<boolean> {
  const isDirectory = await stat(target).then((entry) => entry.isDirectory(), () => false)
  if (!isDirectory) return false
  const command = await hostFileManagerCommand()
  if (!command) return false
  const host = thisHost()
  return new Promise((resolve) => {
    const child = spawn(command, fileManagerArgs(target, command, host.env), {
      detached: true,
      stdio: 'ignore',
      env: host.env,
    })
    child.on('error', (error) => {
      log.warn('open_in_file_manager_failed', { command, error: error.message })
      resolve(false)
    })
    child.on('spawn', () => {
      child.unref()
      resolve(true)
    })
  })
}
