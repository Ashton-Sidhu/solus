import type { SettingsRequestFailure } from '@solus/contracts/host-api'
import type { VaultConnection, VaultProvider } from '@solus/contracts/vault'
import type { HostIdentity } from '../../../contexts/sharing/shares.store.svelte'

export interface ConnectionsHomeInput {
  identity: HostIdentity | undefined
  directoryUrl: string | undefined
}

export function cloudConnectionsPointerUrl({ identity, directoryUrl }: ConnectionsHomeInput): string | null {
  if (identity?.accountConnectionsUrl) return identity.accountConnectionsUrl
  if (!directoryUrl || identity?.principal !== 'org-member') return null
  return new URL('/connections', directoryUrl).toString()
}

export type AccountConnectionStatus =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'connected'; label: string | null }
  | { kind: 'needs-sign-in' }
  | { kind: 'not-connected' }

export function providerAccountStatus(connections: readonly VaultConnection[], provider: VaultProvider): AccountConnectionStatus {
  const connection = connections.find((entry) => entry.ref.kind === 'provider' && entry.ref.provider === provider)
  if (!connection) return { kind: 'not-connected' }
  return connection.status === 'connected' ? { kind: 'connected', label: connection.label } : { kind: 'needs-sign-in' }
}

export function accountConnectionText(status: AccountConnectionStatus | null): string {
  if (!status) return 'Connect it on your Solus account.'
  switch (status.kind) {
    case 'loading': return 'Reading your Solus account…'
    case 'failed': return status.message
    case 'connected': return status.label ? `Connected in your Solus account as ${status.label}` : 'Connected in your Solus account'
    case 'needs-sign-in': return 'Needs sign-in on your Solus account'
    case 'not-connected': return 'Not connected'
  }
}

export function accountConnectionDescription(status: AccountConnectionStatus | null, purpose: string | undefined): string {
  const text = accountConnectionText(status)
  if (!purpose || (status && status.kind !== 'not-connected')) return text
  return status ? `${text}. ${purpose}` : `${purpose} ${text}`
}

export function accountConnectionAction(status: AccountConnectionStatus | null): string {
  switch (status?.kind) {
    case 'connected': return 'Manage'
    case 'needs-sign-in': return 'Sign in again'
    case 'not-connected': return 'Connect'
    default: return 'Open account'
  }
}

export function accountReadFailureText(result: SettingsRequestFailure): string {
  switch (result.kind) {
    case 'signed-out': return 'Sign in to Solus again to see your connections.'
    case 'offline': return 'Solus could not reach your account. Try again when you reconnect.'
    case 'error': return result.message ?? `Solus could not read your account (${result.code}).`
  }
}
