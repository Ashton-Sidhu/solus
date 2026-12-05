import type { DiscoveredServer, HostOperatingSystem } from './types'
import type { HostRoute } from './host-routes'


export const INSTALL_SCRIPT_URLS = {
  unix: 'https://github.com/Ashton-Sidhu/solus/releases/latest/download/install.sh',
  windows: 'https://github.com/Ashton-Sidhu/solus/releases/latest/download/install.ps1',
} as const

export const DESKTOP_DOWNLOAD_URL = 'https://solus.sh/api/download'

export function desktopDownloadUrl(os: HostOperatingSystem): string {
  return os === 'macos' ? DESKTOP_DOWNLOAD_URL : `${DESKTOP_DOWNLOAD_URL}?platform=${os}`
}

export interface SshTargetCandidate {
  target: string
  label: string
  source: 'ssh-config' | 'known-hosts'
  hostName?: string
}

export interface SshAddRequest {
  sshTarget?: string
  identityFile?: string
  fixIdentityFilePermissions?: boolean
  discovered?: DiscoveredServer
  authSecret?: string
  deviceLabel?: string
  requestId: string
}

export type SshAddStep = 'connect' | 'check' | 'install' | 'start' | 'identity' | 'forward'

export interface SshAddProgress {
  requestId: string
  step: SshAddStep
  message: string
  percent?: number
}

export type SshAddResult =
  | { status: 'needs-target'; candidates: SshTargetCandidate[]; defaultTarget: string; message: string }
  | { status: 'needs-auth'; sshTarget: string; message: string }
  | { status: 'key-permissions'; identityFile: string; message: string }
  | { status: 'session'; installationId: string; label: string; os?: HostOperatingSystem; sessionToken: string; identityKey: string }
  | { status: 'forwarded'; host: ForwardedHost; sessionToken: string }

export type ForwardedHostState = 'open' | 'reconnecting' | 'failed' | 'needs-auth'

export interface ForwardedHost {
  installationId: string
  label: string
  sshTarget: string
  os?: HostOperatingSystem
  route: HostRoute
  identityKey: string
  state: ForwardedHostState
  error?: string
  startedBySolus: boolean
}

export interface WslDistro {
  name: string
  isDefault: boolean
  isRunning: boolean
  version: 1 | 2
}

export const WSL_TARGET_PREFIX = 'wsl:'

export function wslHostLabel(distro: string): string {
  return `${distro} (WSL)`
}

export type WslDistroList =
  | { status: 'ready'; distros: WslDistro[] }
  | { status: 'unavailable'; message: string }

export interface WslAddRequest {
  distro: string
  deviceLabel?: string
  requestId: string
}
