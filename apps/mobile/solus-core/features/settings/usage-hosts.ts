import type { HostUsageInput } from '@solus/client-core/usage-limits'
import { Listeners } from '../../lib/listeners'
import type { HostConnection, HostConnections } from '../hosts/host-connections'

export class UsageHosts {
  readonly changes = new Listeners()
  private readonly watched = new Map<string, { connection: HostConnection; release(): void }>()
  private inputs: HostUsageInput[]

  constructor(private readonly connections: HostConnections, private readonly hostIds: readonly string[]) {
    this.inputs = hostIds.map((serverId) => ({
      serverId, label: connections.nameOf(serverId) ?? serverId, connected: true, state: 'loading', snapshots: [],
    }))
  }

  read = (): readonly HostUsageInput[] => this.inputs

  private update = (): void => {
    this.inputs = Array.from(this.watched, ([serverId, { connection }]) => {
      const fact = connection.facts.get('usage')
      return {
        serverId,
        label: this.connections.nameOf(serverId) ?? serverId,
        connected: connection.state.readiness === 'ready',
        state: fact.state,
        snapshots: fact.state === 'ready' ? fact.value : [],
        availableProviders: connection.facts.value('machine')?.agents.filter((agent) => agent.available !== false).map((agent) => agent.id),
      }
    })
    this.changes.notify()
  }

  private sync = (): void => {
    for (const id of this.hostIds) {
      const connection = this.connections.existing(id)
      const previous = this.watched.get(id)
      const allowed = connection?.state.readiness === 'ready' && this.connections.may(id, 'host.usage.read')
      if (previous && allowed && previous.connection === connection) continue
      previous?.release()
      this.watched.delete(id)
      if (!allowed || !connection) continue
      connection.facts.ensure('machine')
      const release = connection.facts.watchUsage()
      const stop = connection.facts.subscribe((key) => {
        if (key === 'usage' || key === 'machine') this.update()
      })
      this.watched.set(id, { connection, release: () => { stop(); release() } })
    }
    this.update()
  }

  watch(): () => void {
    const stop = this.connections.changes.subscribe(this.sync)
    this.sync()
    return () => {
      stop()
      for (const entry of this.watched.values()) entry.release()
      this.watched.clear()
    }
  }

  async refresh(): Promise<void> {
    await Promise.allSettled(Array.from(this.watched.values(), ({ connection }) => connection.facts.refresh('usage', { force: true })))
  }
}
