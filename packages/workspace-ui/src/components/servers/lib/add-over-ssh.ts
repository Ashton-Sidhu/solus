import type { ForwardedHost, SshAddRequest, SshAddResult } from '@solus/contracts/remote-machines'
import type { PairingPhase } from './pairing-bridge'


export interface SshAddForm {
  sshTarget: string
  identityFile: string
  fixIdentityFilePermissions?: boolean
  password: string
  deviceLabel: string
  requestId: string
}

export function sshAddRequest(form: SshAddForm): SshAddRequest {
  const request: SshAddRequest = {
    sshTarget: form.sshTarget.trim(),
    deviceLabel: form.deviceLabel,
    requestId: form.requestId,
  }
  const identityFile = form.identityFile.trim()
  if (identityFile) request.identityFile = identityFile
  if (identityFile && form.fixIdentityFilePermissions) request.fixIdentityFilePermissions = true
  if (form.password) request.authSecret = form.password
  return request
}

export function isMissingIdentityFile(message: string): boolean {
  return /\bNo file at /.test(message)
}

export function discoveredAddFailure(result: SshAddResult, serverName: string): string {
  return result.status === 'key-permissions'
    ? result.message
    : `${serverName} could not be added at the address it was found at. Pair it with a code instead.`
}

export interface SshAddContext {
  sshHostIsThisMachine: boolean
  sshHostName: string
}

export type SshAddOutcome =
  | { kind: 'save-forwarded'; message: string }
  | { kind: 'forwarded-elsewhere'; message: string }
  | { kind: 'ask-password'; message: string }
  | { kind: 'key-permissions'; identityFile: string; message: string }
  | { kind: 'failed'; message: string }

export function sshAddOutcome(result: SshAddResult, context: SshAddContext): SshAddOutcome {
  switch (result.status) {
    case 'forwarded':
      return context.sshHostIsThisMachine
        ? { kind: 'save-forwarded', message: `${result.host.label} is added. This computer reaches it over SSH.` }
        : { kind: 'forwarded-elsewhere', message: `${result.host.label} is added. It is reachable only from ${context.sshHostName}, which lists it.` }
    case 'needs-auth':
      return { kind: 'ask-password', message: `${result.message} Enter the password for ${result.sshTarget}.` }
    case 'key-permissions':
      return { kind: 'key-permissions', identityFile: result.identityFile, message: result.message }
    case 'needs-target':
      return { kind: 'failed', message: result.message }
    case 'session':
      return { kind: 'failed', message: 'The host answered for a discovered server. Add it from the Nearby list.' }
  }
}

export function sshBridgePhase(state: { phase: 'form' | 'running' | 'done'; sshTarget: string; error: string }): PairingPhase {
  if (state.phase === 'running') return 'pairing'
  if (state.phase === 'done') return 'paired'
  if (state.error) return 'error'
  return state.sshTarget.trim() ? 'found' : 'empty'
}

export type ForwardedRowTone = 'ok' | 'pending' | 'muted' | 'error'

export interface ForwardedRowStatus {
  text: string
  tone: ForwardedRowTone
}

export function forwardedRowStatus(host: Pick<ForwardedHost, 'state' | 'error'>): ForwardedRowStatus {
  switch (host.state) {
    case 'needs-auth':
      if (host.error) return { text: host.error, tone: 'error' }
      return { text: 'Password needed to reconnect', tone: 'pending' }
    case 'open':
      return { text: 'Open', tone: 'ok' }
    case 'reconnecting':
      return { text: 'Reconnecting…', tone: 'pending' }
    case 'failed':
      return { text: host.error || 'The SSH route failed', tone: 'error' }
  }
}

export function forwardsNewlyWaiting(forwarded: readonly ForwardedHost[], waiting: ReadonlySet<string>): ForwardedHost[] {
  return forwarded.filter((host) => host.state === 'needs-auth' && !waiting.has(host.installationId))
}

export function forwardedReachNote(viewerHoldsForward: boolean, holderName: string): string | null {
  if (viewerHoldsForward) return null
  return `Reachable only from ${holderName}`
}
