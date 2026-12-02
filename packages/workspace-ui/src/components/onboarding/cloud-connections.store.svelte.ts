import { SvelteMap } from 'svelte/reactivity'
import { cloudAccount } from '@solus/client-core/cloud-account'
import { localApi } from '@solus/client-core/local-api'
import { vaultSignInMessageSchema, type VaultConnection, type VaultOAuthProvider } from '@solus/contracts/vault'

/**
 * The account's connections as cloud onboarding connects them on its own page
 * (docs/plans/one-page-onboarding.md decision 5): GitHub, Google, and Atlassian
 * sign in through a small window, whose last page tells this one how it went
 * (`VAULT_SIGN_IN_MESSAGE_TYPE`) and closes. The row changes the moment that
 * message arrives; a window the person closed ends its sign-in.
 */

/** One connection's sign-in on this page: its window is open, or why it did not go through. */
export type CloudConnectionSignIn = { step: 'open'; window: Window | null } | { step: 'failed'; message: string }

/** How often an open window is checked for being closed by the person. Only while one is open. */
const CLOSED_CHECK_MS = 1_000

class CloudConnectionsStore {
  connections = $state<VaultConnection[] | null>(null)
  readonly signIns = new SvelteMap<VaultOAuthProvider, CloudConnectionSignIn>()
  /** Runs after a sign-in ends well, with its provider: GitHub reads the account again. */
  private readonly connectedHandlers = new Set<(provider: VaultOAuthProvider) => void>()
  private closedCheck: ReturnType<typeof setInterval> | null = null
  private revision = 0

  /** Null while unread, and when the read failed: the rows then offer to connect. */
  connected(provider: VaultOAuthProvider): boolean | null {
    if (!this.connections) return null
    return this.connections.some((connection) => connection.ref.kind === 'provider' && connection.ref.provider === provider && connection.status === 'connected')
  }

  async load(): Promise<void> {
    const revision = ++this.revision
    const connections = await cloudAccount()?.readConnections()
    if (revision === this.revision && connections) this.connections = connections
  }

  /** Listens for the sign-in windows' messages while a surface shows the rows. */
  watch(onConnected?: (provider: VaultOAuthProvider) => void): () => void {
    void this.load()
    if (onConnected) this.connectedHandlers.add(onConnected)
    const onMessage = (event: MessageEvent) => this.receive(event)
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      if (onConnected) this.connectedHandlers.delete(onConnected)
    }
  }

  /**
   * Starts one connection's sign-in in `popup`, which the click opened before the
   * address was known. With no window (the browser blocked it), the sign-in opens
   * in a new tab, and the row still ends when its page reports back.
   */
  async connect(provider: VaultOAuthProvider, popup: Window | null): Promise<void> {
    const account = cloudAccount()
    if (!account) {
      popup?.close()
      return
    }
    this.signIns.set(provider, { step: 'open', window: popup })
    const started = await account.startConnection(provider)
    if (this.signIns.get(provider)?.step !== 'open') return
    if (started?.kind !== 'browser') {
      popup?.close()
      this.signIns.set(provider, { step: 'failed', message: 'The sign-in did not start. Try again.' })
      return
    }
    if (popup && !popup.closed) popup.location.href = started.url
    else void localApi.openExternal(started.url)
    this.checkClosedWindows()
  }

  cancel(provider: VaultOAuthProvider): void {
    const signIn = this.signIns.get(provider)
    if (signIn?.step === 'open') signIn.window?.close()
    this.signIns.delete(provider)
  }

  private receive(event: MessageEvent): void {
    if (event.origin !== window.location.origin) return
    const message = vaultSignInMessageSchema.safeParse(event.data)
    if (!message.success) return
    // The window that sent it names the connection; a sign-in in a tab is the one still open.
    const provider = [...this.signIns].find(([, signIn]) => signIn.step === 'open' && signIn.window === event.source)?.[0]
      ?? [...this.signIns].find(([, signIn]) => signIn.step === 'open')?.[0]
    if (!provider) return
    if (message.data.result === 'connected') {
      this.signIns.delete(provider)
      void this.load()
      for (const handler of this.connectedHandlers) handler(provider)
      return
    }
    if (message.data.result === 'cancelled') this.signIns.delete(provider)
    else this.signIns.set(provider, { step: 'failed', message: SIGN_IN_FAILURES[message.data.result] })
  }

  /** A window the person closed ends its sign-in: the row offers Connect again. */
  private checkClosedWindows(): void {
    if (this.closedCheck) return
    this.closedCheck = setInterval(() => {
      let isAnyOpen = false
      for (const [provider, signIn] of this.signIns) {
        if (signIn.step !== 'open' || !signIn.window) continue
        if (signIn.window.closed) this.signIns.delete(provider)
        else isAnyOpen = true
      }
      if (!isAnyOpen && this.closedCheck) {
        clearInterval(this.closedCheck)
        this.closedCheck = null
      }
    }, CLOSED_CHECK_MS)
  }
}

const SIGN_IN_FAILURES = {
  expired: 'The sign-in expired. Connect again.',
  'other-account': 'That browser is signed in to another Solus account.',
  failed: 'The sign-in did not go through. Connect again.',
} as const

export const cloudConnectionsStore = new CloudConnectionsStore()
