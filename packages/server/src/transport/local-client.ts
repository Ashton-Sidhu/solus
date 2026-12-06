import type { HostRegistrationRequest } from '@solus/contracts/uplink'
import type { TokenVerdict } from '../admission/access-tokens'
import { SOLUS_CLIENT_IDS } from '@solus/contracts/auth/clients'
import { createLogger } from '../logger'
import type { Delegations } from '../sync/delegations'
import { account } from '../host/account'

const log = createLogger('main', 'local-client')

export interface LocalClient {
  hostId(): string | null
  needsRegistration(): boolean
  register(request: HostRegistrationRequest): Promise<void>
  presentToken(token: string): Promise<void>
  signedOut(): void
  onTokenWanted(listener: () => Promise<void> | void): () => void
}

export interface LocalClientDeps {
  hostId: () => string | null
  needsRegistration: () => boolean
  register: (request: HostRegistrationRequest) => Promise<void>
  verify: (token: string) => Promise<TokenVerdict>
  delegations: () => Pick<Delegations, 'present'> | null
}

export class LocalClientDoor implements LocalClient {
  private readonly wantedListeners = new Set<() => Promise<void> | void>()
  private renewing: Promise<void> | null = null

  constructor(private readonly deps: LocalClientDeps) {}

  hostId(): string | null {
    return this.deps.hostId()
  }

  needsRegistration(): boolean {
    return this.deps.needsRegistration()
  }

  register(request: HostRegistrationRequest): Promise<void> {
    return this.deps.register(request)
  }

  async presentToken(token: string): Promise<void> {
    const delegations = this.deps.delegations()
    if (!delegations) return
    const verdict = await this.deps.verify(token)
    if (!verdict.ok) {
      log.info('local_client_token_rejected', { reason: verdict.reason })
      return
    }
    if (verdict.claims.act) {
      log.info('local_client_token_rejected', { reason: 'delegated-token' })
      return
    }
    await delegations.present(verdict, token)
  }

  signedOut(): void {
    const ownerId = account.accountId()
    const clientId = ownerId ? account.person(ownerId)?.clientId : undefined
    if (ownerId && (clientId === null || clientId === SOLUS_CLIENT_IDS.desktop)) account.remove(ownerId)
  }


  onTokenWanted(listener: () => Promise<void> | void): () => void {
    this.wantedListeners.add(listener)
    return () => { this.wantedListeners.delete(listener) }
  }

  registrationChanged(): void {
    for (const listener of this.wantedListeners) void listener()
  }

  renew(): Promise<void> {
    if (this.renewing) return this.renewing
    const renewing: Promise<void> = Promise.allSettled([...this.wantedListeners].map(async (listener) => listener()))
      .then((outcomes) => {
        for (const outcome of outcomes) if (outcome.status === 'rejected') log.warn('local_client_renew_failed', { error: String(outcome.reason) })
      })
      .finally(() => { if (this.renewing === renewing) this.renewing = null })
    this.renewing = renewing
    return renewing
  }

  standingChanged(ownerUserId: string | null): void {
    if (!ownerUserId || !this.deps.delegations()) return
    if (account.person(ownerUserId)) return
    for (const listener of this.wantedListeners) void listener()
  }
}
