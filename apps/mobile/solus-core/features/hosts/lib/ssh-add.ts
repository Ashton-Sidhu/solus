import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import type { ForwardedHost, SshAddProgress, SshAddResult, SshTargetCandidate, SshAddRequest } from '@solus/contracts/remote-machines'
import type { HostApi } from '@solus/client-core/host-api'
import { unencryptedPasswordMessage } from '@solus/client-core/ssh-password'
import { isEncryptedRouteUrl, type HostRoute } from '@solus/contracts/host-routes'


export interface SshAddConnection {
  readonly api: Pick<HostApi, 'hostsAddOverSsh'>
  readonly events: { subscribe<K extends HostEventName>(type: K, listener: (payload: HostEventMap[K]) => void): () => void }
}

export interface SshRunner {
  readonly hostId: string
  readonly label: string
  readonly lastConnected: number
}

export function sshRunnerChoices(
  hosts: readonly SshRunner[],
  canRun: (hostId: string) => boolean,
  preferredHostId?: string,
): SshRunner[] {
  const choices = hosts.filter((host) => canRun(host.hostId)).sort((a, b) => b.lastConnected - a.lastConnected)
  const preferred = choices.findIndex((host) => host.hostId === preferredHostId)
  if (preferred > 0) choices.unshift(...choices.splice(preferred, 1))
  return choices
}

export interface SshAddForm {
  readonly runnerHostId: string | null
  readonly sshTarget: string
  readonly identityFile: string
  readonly authSecret: string
}

export function sshPasswordIssue(connection: { readonly transport: { readonly serverUrl: string } } | null, hostLabel: string, routes: readonly HostRoute[] = []): string | null {
  if (!connection) return unencryptedPasswordMessage(hostLabel)
  const url = connection.transport.serverUrl
  return isEncryptedRouteUrl(url, routes.find((route) => route.url === url)?.kind) ? null : unencryptedPasswordMessage(hostLabel)
}

export function sshAddFormIssue(form: SshAddForm): string | null {
  if (!form.runnerHostId) return 'Connect a computer running Solus first. It runs SSH for this phone.'
  if (!form.sshTarget.trim()) return 'Enter an SSH target, such as user@machine or an alias from ~/.ssh/config.'
  return null
}

export function sshAddRequest(form: SshAddForm, requestId: string, deviceLabel: string, fixIdentityFilePermissions = false): SshAddRequest {
  const request: SshAddRequest = { sshTarget: form.sshTarget.trim(), requestId, deviceLabel }
  const identityFile = form.identityFile.trim()
  if (identityFile) request.identityFile = identityFile
  if (identityFile && fixIdentityFilePermissions) request.fixIdentityFilePermissions = true
  if (form.authSecret) request.authSecret = form.authSecret
  return request
}

export async function runSshAdd(
  connection: SshAddConnection,
  form: SshAddForm,
  options: {
    readonly requestId: string
    readonly deviceLabel: string
    readonly onProgress: (progress: SshAddProgress) => void
    readonly fixIdentityFilePermissions?: boolean
  },
): Promise<SshAddResult> {
  const stop = connection.events.subscribe('host.sshProgress', (progress) => {
    if (progress.requestId === options.requestId) options.onProgress(progress)
  })
  try {
    return await connection.api.hostsAddOverSsh(sshAddRequest(form, options.requestId, options.deviceLabel, options.fixIdentityFilePermissions))
  } finally {
    stop()
  }
}

export function fixKeyAndRunSshAdd(
  connection: SshAddConnection,
  form: SshAddForm,
  options: Parameters<typeof runSshAdd>[2],
): Promise<SshAddResult> {
  return runSshAdd(connection, form, { ...options, fixIdentityFilePermissions: true })
}

export function isMissingIdentityFile(message: string): boolean {
  return message.includes('No file at ')
}

export type SshAddOutcome =
  | { kind: 'ask-auth'; sshTarget: string; message: string }
  | { kind: 'fix-key'; identityFile: string; message: string }
  | { kind: 'ask-target'; candidates: SshTargetCandidate[]; defaultTarget: string; message: string }
  | { kind: 'forwarded'; host: ForwardedHost; note: string }
  | { kind: 'reached'; label: string; note: string }

export function sshAddOutcome(result: SshAddResult, runnerLabel: string): SshAddOutcome {
  switch (result.status) {
    case 'needs-auth':
      return { kind: 'ask-auth', sshTarget: result.sshTarget, message: `${result.message} Enter the password or key passphrase for ${result.sshTarget}.` }
    case 'key-permissions':
      return { kind: 'fix-key', identityFile: result.identityFile, message: result.message }
    case 'needs-target':
      return { kind: 'ask-target', candidates: result.candidates, defaultTarget: result.defaultTarget, message: result.message }
    case 'forwarded':
      return { kind: 'forwarded', host: result.host, note: forwardedReachNote(result.host.label, runnerLabel) }
    case 'session':
      return { kind: 'reached', label: result.label, note: `${runnerLabel} reached ${result.label} on its network. Pair this phone with ${result.label} to use it here.` }
  }
}

export function forwardedReachNote(label: string, runnerLabel: string): string {
  return `${label} is reachable only from ${runnerLabel}.`
}
