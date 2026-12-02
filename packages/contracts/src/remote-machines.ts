import type { DiscoveredServer, HostOperatingSystem } from './types'
import type { HostRoute } from './host-routes'

/**
 * Adding a machine over SSH, and the forwards that reach a machine with no
 * account (docs/plans/host-routes.md D6, D7, D9).
 */

/** Every server release attaches both installers, so `latest` always resolves. */
export const INSTALL_SCRIPT_URLS = {
  unix: 'https://github.com/Ashton-Sidhu/solus/releases/latest/download/install.sh',
  windows: 'https://github.com/Ashton-Sidhu/solus/releases/latest/download/install.ps1',
} as const

/**
 * The site's desktop builds (`apps/site/src/lib/download.ts`): one route that streams
 * the latest build for each operating system.
 */
export const DESKTOP_DOWNLOAD_URL = 'https://solus.sh/api/download'

/** The latest desktop build for one operating system. */
export function desktopDownloadUrl(os: HostOperatingSystem): string {
  return os === 'macos' ? DESKTOP_DOWNLOAD_URL : `${DESKTOP_DOWNLOAD_URL}?platform=${os}`
}

/** An SSH target this host suggests for a discovered server: from `~/.ssh/config`, then `~/.ssh/known_hosts`. */
export interface SshTargetCandidate {
  target: string
  label: string
  source: 'ssh-config' | 'known-hosts'
  /** The address SSH resolves the target to (`HostName`), when it differs from the target. */
  hostName?: string
}

/** The account a new host links to: an enrollment ticket and the account plane that issued it. */
export interface SshAddLink {
  ticket: string
  directoryUrl: string
}

export interface SshAddRequest {
  /** An SSH alias or `user@host`, resolved with this host's SSH configuration. Absent with `discovered`: this host suggests one. */
  sshTarget?: string
  /** A private key on the host that runs SSH (`ssh -i`), such as an AWS `.pem`. Absent: SSH's own keys and config. */
  identityFile?: string
  /**
   * The person chose Fix permissions after `key-permissions`: the host first lets only
   * its owner read `identityFile` (chmod 600, a file this user owns), then adds.
   */
  fixIdentityFilePermissions?: boolean
  /** A server found on the network, when the person added it from the nearby list. */
  discovered?: DiscoveredServer
  /** A password or key passphrase, read through askpass. A forward keeps it in the host's memory until the host restarts. */
  authSecret?: string
  /** Present: the new host links to the account. Absent: this host holds a forward to it. */
  link?: SshAddLink
  /** Names this device's session on the new host. */
  deviceLabel?: string
  /** Matches the progress events of this request. */
  requestId: string
}

export type SshAddStep = 'connect' | 'check' | 'install' | 'start' | 'identity' | 'link' | 'forward'

/** One step of an add, on the `hostsSshProgress` topic. */
export interface SshAddProgress {
  requestId: string
  step: SshAddStep
  message: string
  /** How far the install is, 0 to 100; absent while it cannot be told, as with an installer that does not report it. */
  percent?: number
}

export type SshAddResult =
  /** No target was named for a discovered server, and its SSH configuration names none: the person picks one. */
  | { status: 'needs-target'; candidates: SshTargetCandidate[]; defaultTarget: string; message: string }
  /** SSH refused the key or the secret; the person can give a password or passphrase. */
  | { status: 'needs-auth'; sshTarget: string; message: string }
  /**
   * Other users can read the identity file, so SSH refuses it. Nothing was sent. The
   * person can choose Fix permissions: the same add again with `fixIdentityFilePermissions`.
   */
  | { status: 'key-permissions'; identityFile: string; message: string }
  /**
   * A discovered server, reached on the network it was found on: the client dials it
   * there with this session, and no forward is needed.
   */
  | { status: 'session'; installationId: string; label: string; os?: HostOperatingSystem; sessionToken: string; identityKey: string }
  /** The host links to the account; the client finds it in the directory. */
  | { status: 'linked'; installationId: string; label: string; os?: HostOperatingSystem }
  /** This host holds a forward to the new host; the session token is this client's credential there. */
  | { status: 'forwarded'; host: ForwardedHost; sessionToken: string }

/**
 * `needs-auth`: SSH refused this host's keys or the secret it held. The forward does
 * not retry; it waits for `hostsUnlockForwarded` (docs/plans/ssh-forward-password.md).
 */
export type ForwardedHostState = 'open' | 'reconnecting' | 'failed' | 'needs-auth'

/** A host this host reaches through an `ssh -L` forward it holds (D7). */
export interface ForwardedHost {
  installationId: string
  label: string
  sshTarget: string
  os?: HostOperatingSystem
  /** `http://127.0.0.1:<port>` on the holding host, kind `forwarded`. Only that host can dial it. */
  route: HostRoute
  identityKey: string
  state: ForwardedHostState
  /** Why the forward is not open. May include the SSH authentication refusal. */
  error?: string
  /** Solus installed the service there, so removing the host stops it. */
  startedBySolus: boolean
  /** The host is also linked to the account: a failed forward is then not an error while the tunnel works (D9). */
  isLinked: boolean
}

/** A WSL distro on a Windows host (docs/plans/windows.md §13.6). */
export interface WslDistro {
  name: string
  /** The distro `wsl` runs with no `-d`. */
  isDefault: boolean
  isRunning: boolean
  version: 1 | 2
}

/** A distro is named as the target `wsl:<distro>`, so its forward is listed like an SSH one, by `sshTarget`. */
export const WSL_TARGET_PREFIX = 'wsl:'

/** The name a distro's host takes: a distro reports the computer's name, so the distro names it. */
export function wslHostLabel(distro: string): string {
  return `${distro} (WSL)`
}

/** The distros a Windows host can add, or why it can add none. */
export type WslDistroList =
  | { status: 'ready'; distros: WslDistro[] }
  | { status: 'unavailable'; message: string }

/**
 * Adds a WSL distro of the host as a machine: the host installs the Linux
 * release of its own version there, starts it, and holds a forward to it, as for
 * a machine reached over SSH. Progress arrives on `host.sshProgress`.
 */
export interface WslAddRequest {
  distro: string
  /** Names this device's session on the new host. */
  deviceLabel?: string
  /** Matches the progress events of this request. */
  requestId: string
}
