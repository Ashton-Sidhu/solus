import { firstPartyClientById, type FirstPartyClientId } from '../first-party-clients'
import type { Integration, IntegrationConnection, IntegrationProbeResult } from '../integration-types'
import { SetupHandoff, setupNeedOfUndetermined, type IntegrationSetupNeed, type IntegrationSetupTarget } from './setup-handoff'

export type IntegrationSignInSource = Pick<Integration, 'auth' | 'url' | 'usesHostCredentials'>

export class IntegrationSignIn {
  constructor(protected readonly integration: IntegrationSignInSource) {}

  static setupNeedOfProbe(result: IntegrationProbeResult, url: string): IntegrationSetupNeed | null {
    if (result.outcome === 'undetermined') return setupNeedOfUndetermined(result.reason)
    return new IntegrationSignIn({ auth: result.auth, url }).setupNeed
  }

  get needsConnection(): boolean {
    return this.integration.auth.kind !== 'none' && !this.integration.usesHostCredentials
  }

  get valueNames(): readonly string[] {
    const { auth } = this.integration
    return auth.kind === 'env' || auth.kind === 'headers' ? auth.names : []
  }

  get takesUsernameAndPassword(): boolean {
    const { auth } = this.integration
    return auth.kind === 'bearer' && auth.scheme === 'basic'
  }

  get signsInOnHost(): boolean {
    const { auth } = this.integration
    if (auth.kind === 'env' || auth.kind === 'headers' || auth.kind === 'cli') return true
    if (this.firstParty && firstPartyClientById(this.firstParty).signsInThroughAccount) return false
    return auth.kind === 'oauth' && (auth.registration === 'client-required' || !!auth.clientId || !!auth.scopes)
  }

  get takesOAuthClient(): boolean {
    return this.integration.auth.kind === 'oauth'
  }

  get firstParty(): FirstPartyClientId | null {
    const { auth, url } = this.integration
    if (auth.kind !== 'oauth' || auth.clientId || !auth.firstParty) return null
    return firstPartyClientById(auth.firstParty).serves(url) ? auth.firstParty : null
  }

  get usesSolusGithub(): boolean {
    return this.firstParty === 'github'
  }

  get needsOwnerClient(): boolean {
    const { auth } = this.integration
    return auth.kind === 'oauth' && auth.registration === 'client-required' && !auth.clientId && !this.firstParty
  }

  get afterAdd(): 'ready' | 'connect' | 'oauth-client' {
    if (!this.needsConnection) return 'ready'
    return this.needsOwnerClient ? 'oauth-client' : 'connect'
  }

  get setupNeed(): IntegrationSetupNeed | null {
    if (this.integration.auth.kind === 'bearer') return 'api-key'
    return this.needsOwnerClient ? 'oauth-client' : null
  }

  get discoverAddress(): string | undefined {
    const { auth } = this.integration
    if (auth.kind === 'oauth') return auth.discover
    return auth.kind === 'none' ? auth.oauth?.discover : undefined
  }

  setupNeedFor(connection: Pick<IntegrationConnection, 'status'> | null | undefined): IntegrationSetupNeed | null {
    return connection?.status === 'connected' ? null : this.setupNeed
  }

  setupHandoffFor(connection: Pick<IntegrationConnection, 'status'> | null | undefined, target: Omit<IntegrationSetupTarget, 'url'>): SetupHandoff | null {
    const need = this.setupNeedFor(connection)
    if (!need) return null
    const callbackUrl = need === 'oauth-client' ? target.callbackUrl : undefined
    return new SetupHandoff(need, { ...target, url: this.integration.url, callbackUrl })
  }

  canListTools(connection: Pick<IntegrationConnection, 'status'> | null | undefined): boolean {
    return !this.needsConnection || connection?.status === 'connected'
  }
}
