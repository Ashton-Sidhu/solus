import { hostReadinessCopy, isWaitingForHost, type HostReadiness } from '@solus/client-core/host-readiness'
import { keepEqual, sameItems } from '@solus/client-core/keep-equal'
import type { MachineKind } from '@solus/contracts/uplink'
import type { HostConnections } from '../hosts/host-connections'
import type { HostRegistry } from '../hosts/host-registry'
import { Listeners } from '../../lib/listeners'

export interface HostRow {
  readonly hostId: string
  readonly label: string
  readonly kind: MachineKind
  readonly address: string
  readonly readiness: HostReadiness
  readonly isAway: boolean
  readonly problem: string | null
  readonly hasListControls: boolean
}

export interface HostRowsDeps {
  registry: Pick<HostRegistry, 'hosts' | 'changes'>
  connections: Pick<HostConnections, 'readiness' | 'nameOf' | 'readyConnections' | 'changes'>
}

export class HostRows {
  readonly changes = new Listeners()
  private shown: readonly HostRow[] = []
  private byId = new Map<string, HostRow>()

  constructor(private readonly deps: HostRowsDeps) {
    deps.registry.changes.subscribe(() => this.follow())
    deps.connections.changes.subscribe(() => this.follow())
    this.follow()
  }

  rows = (): readonly HostRow[] => this.shown

  row = (hostId: string): HostRow | undefined => this.byId.get(hostId)

  private follow(): void {
    const { registry, connections } = this.deps
    const withCapabilities = new Set<string>()
    for (const connection of connections.readyConnections()) {
      if (connection.facts.value('capabilities') !== undefined) withCapabilities.add(connection.hostId)
    }
    const next = registry.hosts().map((host) => {
      const state = connections.readiness(host.id)
      const label = connections.nameOf(host.id) ?? host.label
      const row: HostRow = {
        hostId: host.id,
        label,
        kind: host.uplink?.kind ?? 'personal',
        address: host.routes[0]?.url ?? '',
        readiness: state.readiness,
        isAway: state.away,
        problem: isWaitingForHost(state.readiness) ? null : hostReadinessCopy(state, label).detail,
        hasListControls: withCapabilities.has(host.id),
      }
      const held = this.byId.get(host.id)
      return held ? keepEqual(row, held) : row
    })
    if (sameItems(next, this.shown)) return
    this.shown = next
    this.byId = new Map(next.map((row) => [row.hostId, row]))
    this.changes.notify()
  }
}
