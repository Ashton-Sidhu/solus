import type { OnePasswordApp, VaultOnePasswordConnectRequest, VaultOnePasswordState } from '@solus/contracts/vault-items'
import { errorText, vaultStore } from '../../../contexts/vault/vault.store.svelte'

export type OnePasswordConnectMethod = 'install' | 'app' | 'token'

export function oneClickRequest(state: VaultOnePasswordState, app: OnePasswordApp | null): VaultOnePasswordConnectRequest | null {
  if (app?.installed && state.status === 'unreachable' && state.mode === 'desktop' && state.account) return { mode: 'desktop', account: state.account }
  if (state.status === 'not-connected' && app?.installed && app.accounts.length === 1) return { mode: 'desktop', account: app.accounts[0].id }
  return null
}

export function connectButtonText(state: VaultOnePasswordState, app: OnePasswordApp | null): string {
  if (state.status === 'unreachable') return 'Connect again'
  return app?.installed ? 'Connect with 1Password' : 'Connect'
}

export function startMethod(state: VaultOnePasswordState, app: OnePasswordApp | null): OnePasswordConnectMethod {
  if (!app || (state.status === 'unreachable' && state.mode === 'service-account')) return 'token'
  return app.installed ? 'app' : 'install'
}

export function shownMethod(method: OnePasswordConnectMethod, app: OnePasswordApp | null): OnePasswordConnectMethod {
  return method === 'install' && app?.installed ? 'app' : method
}

export class OnePasswordConnectFlow {
  isOpen = $state(false)
  method = $state<OnePasswordConnectMethod>('token')
  isConnecting = $state(false)
  error = $state<string | null>(null)

  constructor(private readonly serverId: () => string) {}

  start(state: VaultOnePasswordState, app: OnePasswordApp | null): void {
    this.error = null
    const request = oneClickRequest(state, app)
    if (request) {
      void this.connect(request)
      return
    }
    this.method = startMethod(state, app)
    this.isOpen = true
  }

  shownMethod(app: OnePasswordApp | null): OnePasswordConnectMethod {
    return shownMethod(this.method, app)
  }

  async checkAgain(): Promise<void> {
    this.error = null
    await vaultStore.load(this.serverId(), { force: true })
  }

  use(method: OnePasswordConnectMethod): void {
    this.method = method
    this.error = null
  }

  close(): void {
    this.isOpen = false
    this.error = null
  }

  async connect(request: VaultOnePasswordConnectRequest): Promise<boolean> {
    if (this.isConnecting) return false
    this.isConnecting = true
    this.error = null
    try {
      await vaultStore.connectOnePassword(this.serverId(), request)
      this.isOpen = false
      return true
    } catch (cause) {
      this.error = errorText(cause)
      if (request.mode === 'desktop') this.method = 'app'
      this.isOpen = true
      return false
    } finally {
      this.isConnecting = false
    }
  }
}
