import type { HostOwnerIdentity } from '@solus/contracts/uplink'
import type { HostRegistrationRequest } from '@solus/contracts/uplink'
import type { TokenVerdict } from '../admission/access-tokens'
import { createLogger } from '../logger'
import { delegateFromPresentedToken, type Delegations, type DelegationScope } from '../sync/delegations'

const log = createLogger('main', 'local-client')

export interface LocalClient {
  hostId(): string | null
  needsRegistration(): boolean
  register(request: HostRegistrationRequest): Promise<void>
  presentToken(token: string): Promise<void>
  presentIdentity(owner: HostOwnerIdentity | null): void
  signedOut(): void
  onTokenWanted(listener: () => Promise<void> | void): () => void
}

export interface LocalClientDeps {
  hostId: () => string | null
  needsRegistration: () => boolean
  register: (request: HostRegistrationRequest) => Promise<void>
  verify: (token: string) => Promise<TokenVerdict>
  delegations: () => Pick<Delegations, 'establish' | 'has' | 'forgetGrant'> | null
  organizationIds: () => string[]
  onEstablished: () => void
  onOwnerIdentity: (owner: HostOwnerIdentity | null) => void
}

export class LocalClientDoor implements LocalClient {
  private readonly presentedGrants = new Set<string>()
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
    const claims = verdict.claims
    if (claims.act) {
      log.info('local_client_token_rejected', { reason: 'delegated-token' })
      return
    }
    this.presentedGrants.add(claims.grant_id)
    await delegateFromPresentedToken(verdict, token, [undefined, ...this.deps.organizationIds()], (subjectToken, scope) => delegations.establish(subjectToken, scope))
    this.deps.onEstablished()
  }

  presentIdentity(owner: HostOwnerIdentity | null): void {
    this.deps.onOwnerIdentity(owner)
  }

  signedOut(): void {
    const delegations = this.deps.delegations()
    for (const grantId of this.presentedGrants) delegations?.forgetGrant(grantId)
    this.presentedGrants.clear()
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
    const delegations = this.deps.delegations()
    if (!ownerUserId || !delegations) return
    const scopes: DelegationScope[] = ['personal', ...this.deps.organizationIds().map((organizationId) => ({ organizationId }))]
    if (scopes.every((scope) => delegations.has(ownerUserId, scope))) return
    for (const listener of this.wantedListeners) void listener()
  }
}
