import { localApi } from '@solus/client-core/local-api'
import { cloudAccount } from '@solus/client-core/cloud-account'
import type { AccountState, SignInEnd } from '@solus/contracts/account-types'
import type { CloudAddressChange, CloudAddressState } from '@solus/contracts/cloud-address'
import { askBeforeDiscardingUnsent } from '../works/work-live-discard'

class AccountStore {
  state = $state<AccountState>({ kind: 'signed-out' })
  hasAnswered = $state(false)
  readonly isAvailable = localApi.accountState !== undefined
  cloudAddress = $state<CloudAddressState | null>(null)
  private hasStarted = false
  private isSigningIn = false

  start(): void {
    if (this.hasStarted) return
    this.hasStarted = true
    if (!this.isAvailable) {
      const session = cloudAccount()?.session
      if (session) {
        this.state = session.state()
        session.onChange((state) => { this.state = state })
      }
      this.hasAnswered = true
      return
    }
    localApi.onAccountStateChange((state) => {
      this.state = state
      this.hasAnswered = true
    })
    void localApi.accountState().then((state) => {
      this.state = state
      this.hasAnswered = true
    })
    localApi.onCloudAddressChange((address) => { this.cloudAddress = address })
    void localApi.cloudAddress().then((address) => { this.cloudAddress = address })
  }

  get isSignedIn(): boolean {
    return this.state.kind === 'signed-in'
  }

  async signIn(): Promise<SignInEnd | null> {
    if (!this.isAvailable || this.isSigningIn) return null
    this.isSigningIn = true
    try {
      return await localApi.accountSignIn()
    } finally {
      this.isSigningIn = false
    }
  }

  cancelSignIn(): void {
    if (this.isAvailable) localApi.accountCancelSignIn()
  }

  async signOut(options: { discardUnsent?: boolean } = {}): Promise<void> {
    if (!options.discardUnsent && askBeforeDiscardingUnsent(undefined, () => void this.signOut({ discardUnsent: true }))) return
    if (this.isAvailable) return localApi.accountSignOut()
    const account = cloudAccount()
    if (!account) return
    await account.signOut()
    location.reload()
  }

  async setCloudAddress(address: string | null): Promise<CloudAddressChange | null> {
    if (!this.isAvailable) return null
    const change = await localApi.setCloudAddress(address)
    if (change.ok) this.cloudAddress = change.address
    return change
  }

  async retryVerify(): Promise<void> {
    if (!this.isAvailable) return
    await localApi.accountRetryVerify()
  }
}

export const accountStore = new AccountStore()
