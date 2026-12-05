import { actorFor, ownerKeyOf } from '../../admission/actor'
import { recordScopeOf, scopeAdmits, type Principal } from '../../admission/principal'

export class PersonConnections {
  constructor(
    private readonly clientIds: () => readonly string[],
    private readonly principalOf: (clientId: string) => Principal | null | undefined,
  ) {}

  includes(clientId: string, personKey: string, organizationId?: string): boolean {
    const principal = this.principalOf(clientId)
    if (!principal || principal.kind === 'runner' || principal.kind === 'system') return false
    if (ownerKeyOf(actorFor(principal)) !== personKey) return false
    return organizationId === undefined || scopeAdmits(recordScopeOf(principal), organizationId)
  }

  of(personKey: string, organizationId?: string): string[] {
    return this.clientIds().filter((clientId) => this.includes(clientId, personKey, organizationId))
  }
}
