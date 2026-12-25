import { localApi } from '@solus/client-core/local-api'
import { cloudAccount } from '@solus/client-core/cloud-account'
import { accountUser, type AccountPerson } from '@solus/client-core/account-user'
import type { AccountState, SignInEnd } from '@solus/contracts/account-types'
import type { CloudAddressChange, CloudAddressState } from '@solus/contracts/cloud-address'
import { createSubscriber } from 'svelte/reactivity'
import { askBeforeDiscardingUnsent } from '../works/work-live-discard'

class AccountStore {
  // Read on each use: this module can load before the desktop bridge is installed.
  get isAvailable(): boolean {
    return localApi.accountState !== undefined
  }
  cloudAddress = $state<CloudAddressState | null>(null)
  private hasStarted = false
  private isSigningIn = false
  private readonly subscribe = createSubscriber((update) => accountUser.subscribe(update))

  get state(): AccountState {
    this.subscribe()
    return accountUser.state
  }

  get hasAnswered(): boolean {
    this.subscribe()
    return accountUser.hasAnswered
  }

  get person(): AccountPerson | null {
    this.subscribe()
    return accountUser.person
  }

  start(): void {
    if (this.hasStarted) return
    this.hasStarted = true
    if (!this.isAvailable) {
      const session = cloudAccount()?.session
      accountUser.follow(session ? session.state() : { kind: 'signed-out' })
      session?.onChange((state) => accountUser.follow(state))
      return
    }
    let hasChanged = false
    localApi.onAccountStateChange((state) => {
      hasChanged = true
      accountUser.follow(state)
    })
    void localApi.accountState().then((state) => {
      if (!hasChanged) accountUser.follow(state)
    })
    localApi.onCloudAddressChange((address) => { this.cloudAddress = address })
    void localApi.cloudAddress().then((address) => { this.cloudAddress = address })
  }

  get isSignedIn(): boolean {
    this.subscribe()
    return accountUser.isSignedIn
  }

  get canSignIn(): boolean {
    return this.isAvailable || cloudAccount() !== null
  }

  async signInAgain(): Promise<SignInEnd | null> {
    if (this.isAvailable) return this.signIn()
    const account = cloudAccount()
    if (account) location.assign(`${account.consoleUrl}/sign-in?next=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`)
    return null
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
