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

  byPerson(organizationId: string): Map<string, string[]> {
    const groups = new Map<string, string[]>()
    for (const clientId of this.clientIds()) {
      const principal = this.principalOf(clientId)
      if (!principal || !scopeAdmits(recordScopeOf(principal), organizationId)) continue
      const key = ownerKeyOf(actorFor(principal))
      if (!key) continue
      const group = groups.get(key)
      if (group) group.push(clientId)
      else groups.set(key, [clientId])
    }
    return groups
  }

  of(personKey: string, organizationId?: string): string[] {
    return this.clientIds().filter((clientId) => this.includes(clientId, personKey, organizationId))
  }
}
