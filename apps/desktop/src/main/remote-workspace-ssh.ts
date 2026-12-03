import { posix, win32 } from 'node:path'
import { isAbsoluteHostPath, isWindowsHostPath } from '@solus/contracts/host-path'
import { WSL_TARGET_PREFIX } from '@solus/contracts/remote-machines'
import type { AgentId, EditorId, HostOperatingSystem, RemoteSshFallback } from '@solus/contracts/types'
import { AGENT_BIN } from '@solus/contracts/types'
import { powerShellLiteral, quoteRemoteArg, sshArgs, type SshTarget } from '@solus/server/platform/ssh'
import type { ForwardedHosts } from '@solus/server/remote-machines/forwarded-hosts'

export type ForwardedHostLookup = Pick<ForwardedHosts, 'record'>

export interface ResolvedRemoteSshTarget {
  target: SshTarget
  isWindows: boolean
}

const REMOTE_LOGIN_EXEC_SCRIPT = [
  'cd "$1" && shift && case "${SHELL:-}" in',
  '*/fish) exec "$SHELL" -lc \'exec $argv\' -- "$@" ;;',
  '*/*sh) exec "$SHELL" -lc \'exec "$@"\' _ "$@" ;;',
  '*) exec /bin/sh -lc \'exec "$@"\' _ "$@" ;;',
  'esac',
].join(' ')

const REMOTE_LOGIN_SHELL_SCRIPT = 'cd "$1" && exec "${SHELL:-/bin/sh}" -l'

/** Argv to open or resume a provider CLI inside a terminal. */
export function agentTerminalArgv(agentId: AgentId, sessionId: string | null): string[] {
  const agentBin = AGENT_BIN[agentId] ?? 'claude'
  if (!sessionId) return [agentBin]
  if (agentId === 'codex') return [agentBin, 'resume', sessionId]
  return [agentBin, '--resume', sessionId]
}

/** Single-quoted command string for the local terminal shell. */
export function localShellCommand(argv: readonly string[], platform: NodeJS.Platform = process.platform): string {
  const quote = platform === 'win32' ? powerShellLiteral : quoteRemoteArg
  return argv.map((arg, index) => (index === 0 && /^[A-Za-z0-9._/-]+$/.test(arg) ? arg : quote(arg))).join(' ')
}

/** Remote POSIX command that opens the user's login shell in `cwd`. */
export function remotePosixShellCommand(cwd: string): string {
  return ['sh', '-c', quoteRemoteArg(REMOTE_LOGIN_SHELL_SCRIPT), '_', quoteRemoteArg(cwd)].join(' ')
}

/** Remote POSIX command that loads the user's login PATH, enters `cwd`, and runs `argv`. */
export function remotePosixExecCommand(cwd: string, argv: readonly string[]): string {
  return [
    'sh',
    '-c',
    quoteRemoteArg(REMOTE_LOGIN_EXEC_SCRIPT),
    '_',
    quoteRemoteArg(cwd),
    ...argv.map(quoteRemoteArg),
  ].join(' ')
}

/**
 * Interactive PowerShell command for a remote Windows OpenSSH host. Uses
 * `-EncodedCommand` so cmd.exe and PowerShell default shells parse it identically,
 * without `-NonInteractive` or `-NoProfile` so interactive TUIs and user PATH work.
 */
function interactivePowerShellCommand(script: string, stayOpen: boolean): string {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const flags = stayOpen ? ['-NoLogo', '-NoExit', '-EncodedCommand', encoded] : ['-NoLogo', '-EncodedCommand', encoded]
  return ['powershell', ...flags].join(' ')
}

/** Remote Windows command that opens an interactive PowerShell session in `cwd`. */
export function remoteWindowsShellCommand(cwd: string): string {
  return interactivePowerShellCommand(`Set-Location -LiteralPath ${powerShellLiteral(cwd)}`, true)
}

/** Remote Windows command that enters `cwd` and runs `argv` interactively in PowerShell. */
export function remoteWindowsExecCommand(cwd: string, argv: readonly string[]): string {
  const call = `& ${argv.map(powerShellLiteral).join(' ')}`
  return interactivePowerShellCommand(`Set-Location -LiteralPath ${powerShellLiteral(cwd)}; if ($?) { ${call} }`, false)
}

export function remoteShellCommand(cwd: string, isWindows: boolean): string {
  return isWindows ? remoteWindowsShellCommand(cwd) : remotePosixShellCommand(cwd)
}

export function remoteExecCommand(cwd: string, argv: readonly string[], isWindows: boolean): string {
  return isWindows ? remoteWindowsExecCommand(cwd, argv) : remotePosixExecCommand(cwd, argv)
}

export function remoteDirName(filePath: string, isWindows: boolean): string {
  return isWindows ? win32.dirname(filePath) : posix.dirname(filePath)
}

export function isValidRemotePath(path: string, isWindows: boolean): boolean {
  return isAbsoluteHostPath(path) && isWindowsHostPath(path) === isWindows
}

/** A remote path as a URL path: a Windows drive path becomes `/C:/...`. */
function remoteUrlPath(path: string, isWindows: boolean): string {
  return isWindows ? `/${path.replaceAll('\\', '/')}` : path
}

/**
 * The arguments that make a GUI editor's own command open folders on an SSH
 * host in one window. A link names one folder; the command takes each of them.
 * VS Code and Cursor read a path whose name has an extension as a file, so each
 * folder ends with `/`. Null for an editor with no SSH form.
 */
export function remoteEditorFolderArgs(
  editorId: EditorId,
  target: SshTarget,
  folders: readonly string[],
  isWindows: boolean,
): string[] | null {
  const authority = target.port ? `${target.destination}:${target.port}` : target.destination
  const paths = folders.map((folder) => remoteUrlPath(folder, isWindows))
  if (editorId === 'zed') {
    const encode = (path: string) => path.split('/').map((part) => (/^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join('/')
    return paths.map((path) => `ssh://${authority}${encode(path)}`)
  }
  if (editorId === 'vscode' || editorId === 'cursor') {
    return ['--remote', `ssh-remote+${authority}`, ...paths.map((path) => (path.endsWith('/') ? path : `${path}/`))]
  }
  return null
}

/** Local terminal command that runs `remoteCommand` on `target` with an interactive TTY. */
export function sshTerminalCommand(
  target: SshTarget,
  remoteCommand: string,
  localPlatform: NodeJS.Platform = process.platform,
): string {
  const argv = ['ssh', ...sshArgs(target, { batchMode: false, extra: ['-t'] }), remoteCommand]
  return localShellCommand(argv, localPlatform)
}

function validFallbackTarget(fallback: RemoteSshFallback): SshTarget | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fallback.host)) return null
  if (fallback.user !== undefined && !/^[A-Za-z0-9._+-]+$/.test(fallback.user)) return null
  if (fallback.port !== undefined && (!Number.isInteger(fallback.port) || fallback.port < 1 || fallback.port > 65535)) return null
  const target: SshTarget = {
    destination: fallback.user ? `${fallback.user}@${fallback.host}` : fallback.host,
  }
  if (fallback.port) target.port = fallback.port
  return target
}

/** Resolves the SSH target from saved forwards first (keeping port and identityFile), else from fallback. */
export function resolveRemoteSshTarget(
  installationId: string,
  os: HostOperatingSystem | undefined,
  fallbackSshTarget: RemoteSshFallback | undefined,
  forwardedHosts: ForwardedHostLookup | undefined,
): ResolvedRemoteSshTarget | null {
  const record = forwardedHosts?.record(installationId)
  if (record) {
    if (record.target.destination.startsWith(WSL_TARGET_PREFIX)) return null
    return { target: record.target, isWindows: record.os === 'windows' || os === 'windows' }
  }
  const target = fallbackSshTarget ? validFallbackTarget(fallbackSshTarget) : null
  return target ? { target, isWindows: os === 'windows' } : null
}
