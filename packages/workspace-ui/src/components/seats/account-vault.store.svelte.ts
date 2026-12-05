import type { VaultConnection, VaultProvider } from '@solus/contracts/vault'
import type { CloudSignInPort } from '../../contexts/mcp'
import { accountReadFailureText, providerAccountStatus, type AccountConnectionStatus } from './lib/cloud-connections'

export type AccountVaultPort = Pick<CloudSignInPort, 'requests'>

type AccountVaultView =
  | { kind: 'loading' }
  | { kind: 'loaded'; connections: VaultConnection[] }
  | { kind: 'failed'; message: string }

class AccountVaultStore {
  view = $state<AccountVaultView | null>(null)
  private port: AccountVaultPort | null = null
  private revision = 0
  private watchers = 0
  private stopFocus: (() => void) | null = null

  usePort(port: AccountVaultPort | null): void {
    this.port = port
  }

  async load(): Promise<void> {
    const revision = ++this.revision
    const requests = this.port?.requests() ?? null
    if (!requests) {
      this.view = null
      return
    }
    if (this.view?.kind !== 'loaded') this.view = { kind: 'loading' }
    const result = await requests.accountVault().catch((cause: unknown) => ({
      kind: 'error' as const,
      code: 'request_failed',
      message: cause instanceof Error ? cause.message : null,
    }))
    if (revision !== this.revision) return
    this.view = result.kind === 'ok'
      ? { kind: 'loaded', connections: result.connections }
      : { kind: 'failed', message: accountReadFailureText(result) }
  }

  watch(): () => void {
    if (this.watchers++ === 0) {
      const onFocus = () => void this.load()
      window.addEventListener('focus', onFocus)
      this.stopFocus = () => window.removeEventListener('focus', onFocus)
    }
    return () => {
      if (--this.watchers > 0) return
      this.stopFocus?.()
      this.stopFocus = null
    }
  }

  providerStatus(provider: VaultProvider): AccountConnectionStatus | null {
    const view = this.view
    if (!view) return null
    if (view.kind === 'loaded') return providerAccountStatus(view.connections, provider)
    return view
  }
}

export const accountVaultStore = new AccountVaultStore()
