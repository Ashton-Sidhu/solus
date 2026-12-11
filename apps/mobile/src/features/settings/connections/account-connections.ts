import type { AccountVaultResult } from '@solus/contracts/host-api'
import type { VaultProvider } from '@solus/contracts/vault'

export type AccountConnectionStatus =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'connected'; label: string | null }
  | { kind: 'needs-sign-in' }
  | { kind: 'not-connected' }

export function providerAccountStatus(result: AccountVaultResult, provider: VaultProvider): AccountConnectionStatus {
  switch (result.kind) {
    case 'signed-out': return { kind: 'failed', message: 'Sign in to Solus Cloud again to see your connections.' }
    case 'offline': return { kind: 'failed', message: 'Solus Cloud did not answer. Check your connection and try again.' }
    case 'error': return { kind: 'failed', message: `Solus Cloud refused: ${result.message ?? result.code}.` }
    case 'ok': {
      const connection = result.connections.find((entry) => entry.ref.kind === 'provider' && entry.ref.provider === provider)
      if (!connection) return { kind: 'not-connected' }
      return connection.status === 'connected' ? { kind: 'connected', label: connection.label } : { kind: 'needs-sign-in' }
    }
  }
}

