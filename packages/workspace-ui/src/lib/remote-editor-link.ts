import { AGENT_BIN, type AgentId, type EditorId } from '@solus/contracts/types'
import { isAbsoluteHostPath, isWindowsHostPath } from '@solus/contracts/host-path'

export interface SshTarget { host: string; user?: string; port?: number }
export const REMOTE_EDITOR_IDS = ['vscode', 'cursor', 'zed'] as const satisfies readonly EditorId[]
const WINDOWS_DRIVE_PATH = /^([A-Za-z]):[\\/]/

/** The saved target belongs to the viewer's machine. The editor resolves its alias with local SSH config. */
export function savedEditorSshTarget(target: string): SshTarget | undefined {
  const separator = target.lastIndexOf('@')
  const hostPort = target.slice(separator + 1)
  const portMatch = /:(\d+)$/.exec(hostPort)
  const host = portMatch ? hostPort.slice(0, portMatch.index) : hostPort
  const port = portMatch ? Number(portMatch[1]) : undefined
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) return undefined
  const user = separator < 0 ? undefined : target.slice(0, separator)
  if (!validDestination(host, user)) return undefined
  const parsed: SshTarget = { host }
  if (user) parsed.user = user
  if (port) parsed.port = port
  return parsed
}

function validDestination(host: string, user: string | undefined): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(host) && (user === undefined || /^[A-Za-z0-9._+-]+$/.test(user))
}

function validPort(port: number | undefined): boolean {
  return port === undefined || (Number.isInteger(port) && port >= 1 && port <= 65535)
}

function quotePosixArg(value: string): string {
  return `'${value.replaceAll("'", "'\"'\"'")}'`
}

function quotePowerShellArg(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, "''")}'`
}

function encodeUtf16LeBase64(text: string): string {
  let binary = ''
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    binary += String.fromCharCode(code & 0xff, (code >> 8) & 0xff)
  }
  return btoa(binary)
}

function encodeRemoteUrlPath(absolutePath: string, editorId: EditorId): string | null {
  if (!isAbsoluteHostPath(absolutePath)) return null
  if (isWindowsHostPath(absolutePath)) {
    // VS Code and Cursor accept `/C:/...` on Windows SSH remotes; Zed SSH does not support Windows hosts.
    if (editorId === 'zed') return null
    const drive = WINDOWS_DRIVE_PATH.exec(absolutePath)
    if (!drive) return null
    const rest = absolutePath.slice(drive[0].length).replaceAll('\\', '/')
    const encodedRest = rest ? rest.split('/').map(encodeURIComponent).join('/') : ''
    return `/${drive[1]}:/${encodedRest}`
  }
  return absolutePath.replace(/[^/]+/g, encodeURIComponent)
}

export function remoteEditorLink(editorId: EditorId, target: SshTarget, absolutePath: string, kind?: 'file' | 'folder'): string | null {
  if (!REMOTE_EDITOR_IDS.some((id) => id === editorId)) return null
  if (!validDestination(target.host, target.user) || !validPort(target.port)) return null
  const path = encodeRemoteUrlPath(absolutePath, editorId)
  if (!path) return null
  const portSuffix = target.port ? `:${target.port}` : ''
  const destination = `${target.user ? `${target.user}@` : ''}${target.host}${portSuffix}`
  if (editorId === 'zed') {
    const authority = `${target.user ? `${encodeURIComponent(target.user)}@` : ''}${target.host}${portSuffix}`
    return `zed://ssh/${authority}${path}${kind === 'file' ? ':1:1' : ''}`
  }
  const suffix = kind === 'file' ? ':1:1' : kind === 'folder' ? '?windowId=_blank' : ''
  return `${editorId}://vscode-remote/ssh-remote+${encodeURIComponent(destination)}${path}${suffix}`
}

export type RemoteSshCopyAction =
  | { kind: 'terminal'; cwd: string }
  | { kind: 'agent-session'; cwd: string; agentId: AgentId; agentSessionId: string | null }

function windowsCopyCommand(action: RemoteSshCopyAction): string {
  const cd = `Set-Location -LiteralPath ${quotePowerShellArg(action.cwd)}`
  if (action.kind === 'terminal') {
    return `powershell -NoLogo -NoExit -EncodedCommand ${encodeUtf16LeBase64(cd)}`
  }
  const bin = AGENT_BIN[action.agentId] ?? 'claude'
  const argv = !action.agentSessionId
    ? [bin]
    : action.agentId === 'codex'
      ? [bin, 'resume', action.agentSessionId]
      : [bin, '--resume', action.agentSessionId]
  const script = `${cd}; if ($?) { & ${argv.map(quotePowerShellArg).join(' ')} }`
  return `powershell -NoLogo -EncodedCommand ${encodeUtf16LeBase64(script)}`
}

function posixCopyCommand(action: RemoteSshCopyAction): string {
  if (action.kind === 'terminal') {
    return `cd ${quotePosixArg(action.cwd)} && exec "\${SHELL:-/bin/sh}" -l`
  }
  const bin = AGENT_BIN[action.agentId] ?? 'claude'
  const resume = !action.agentSessionId
    ? bin
    : action.agentId === 'codex'
      ? `${bin} resume ${quotePosixArg(action.agentSessionId)}`
      : `${bin} --resume ${quotePosixArg(action.agentSessionId)}`
  return `cd ${quotePosixArg(action.cwd)} && exec "\${SHELL:-/bin/sh}" -lc ${quotePosixArg(resume)}`
}

/** One copyable SSH command for web clients that cannot launch a local terminal directly. */
export function remoteSshCommandLine(target: SshTarget, action: RemoteSshCopyAction): string | null {
  if (!isAbsoluteHostPath(action.cwd) || !validDestination(target.host, target.user) || !validPort(target.port)) {
    return null
  }
  const destination = target.user ? `${target.user}@${target.host}` : target.host
  const portFlags = target.port ? ['-p', String(target.port)] : []
  const remoteCommand = isWindowsHostPath(action.cwd) ? windowsCopyCommand(action) : posixCopyCommand(action)
  return ['ssh', '-t', ...portFlags, destination, quotePosixArg(remoteCommand)].join(' ')
}
