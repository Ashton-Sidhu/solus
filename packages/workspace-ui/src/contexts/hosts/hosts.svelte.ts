import { serverConnections } from '@solus/client-core/server-connections'
import { ALL_HOST_ROLES, COLLABORATION_ONLY_ROLES, type HostRole } from '@solus/client-core/host-roles'
import { isSolusApiId } from '@solus/contracts/uplink'
import { createSubscriber } from 'svelte/reactivity'
import type { HostFacts } from '@solus/client-core/host-facts'
import { Host } from './host.svelte'

const NO_HOST_ROLES: readonly HostRole[] = []

class Hosts {
  readonly #byId = new Map<string, Host>()
  readonly #placement = createSubscriber((update) => {
    const stops = [
      serverConnections.onConnectionCreated(update),
      serverConnections.onPrimaryChange(update),
      serverConnections.onReadinessChange(update),
    ]
    return () => { for (const stop of stops) stop() }
  })

  constructor() {
    serverConnections.onConnectionCreated((connection) => {
      this.#byId.get(connection.serverId)?.bind(connection.facts)
    })
  }

  get(serverId: string): Host
  get(serverId: string | null | undefined): Host | null
  get(serverId: string | null | undefined): Host | null {
    return serverId ? this.#hostFor(serverConnections.factsFor(serverId)) : null
  }

  get device(): Host | null {
    this.#placement()
    const serverId = serverConnections.localServerId()
    return serverId ? this.get(serverId) : null
  }

  get runOn(): Host | null {
    this.#placement()
    const serverId = serverConnections.runOnHostId()
    return serverId ? this.get(serverId) : null
  }

  get transcription(): Host | null {
    return this.device ?? this.runOn
  }

  rolesFor(serverId: string | null | undefined): readonly HostRole[] {
    if (!serverId) return ALL_HOST_ROLES
    this.#placement()
    const resolvedId = serverConnections.resolveId(serverId)
    const facts = serverConnections.connectionFor(resolvedId)?.facts
    return facts ? this.#hostFor(facts).roles : this.#assumedRoles(resolvedId)
  }

  hasExecution(serverId: string | null | undefined): boolean {
    return this.rolesFor(serverId).includes('execution')
  }

  hasCollaboration(serverId: string | null | undefined): boolean {
    return this.rolesFor(serverId).includes('collaboration')
  }

  #hostFor(facts: HostFacts): Host {
    const serverId = facts.serverId
    const existing = this.#byId.get(serverId)
    if (existing) {
      if (!existing.isBoundTo(facts)) queueMicrotask(() => existing.bind(facts))
      return existing
    }
    const host = new Host(serverId, facts, () => this.#assumedRoles(serverId))
    this.#byId.set(serverId, host)
    return host
  }

  #assumedRoles(serverId: string): readonly HostRole[] {
    if (isSolusApiId(serverId)) return COLLABORATION_ONLY_ROLES
    return serverConnections.presenceOf(serverId) === 'present' ? ALL_HOST_ROLES : NO_HOST_ROLES
  }
}

export const hosts = new Hosts()
export type { Host }
