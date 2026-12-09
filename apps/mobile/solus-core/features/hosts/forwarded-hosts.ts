import type { HostApi } from '@solus/client-core/host-api'
import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import type { ForwardedHost } from '@solus/contracts/remote-machines'
import { Listeners } from '../../lib/listeners'


export interface ForwardedHostsConnection {
  readonly api: Pick<HostApi, 'hostsListForwarded' | 'hostsRemoveForwarded' | 'hostsUnlockForwarded'>
  readonly events: { subscribe<K extends HostEventName>(type: K, listener: (payload: HostEventMap[K]) => void): () => void }
}

export type ForwardedHostsState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; hosts: readonly ForwardedHost[]; busyIds: readonly string[] }
  | { kind: 'error'; message: string }

const IDLE = { kind: 'idle' } as const

export class ForwardedHosts {
  readonly changes = new Listeners()
  private readonly states = new Map<string, ForwardedHostsState>()
  private readonly watches = new Map<string, { connection: ForwardedHostsConnection; stop: () => void }>()

  constructor(
    private readonly connectionFor: (hostId: string) => ForwardedHostsConnection | null,
  ) {}

  stateOf = (hostId: string): ForwardedHostsState => this.states.get(hostId) ?? IDLE

  async load(hostId: string): Promise<void> {
    const connection = this.connectionFor(hostId)
    if (!connection) {
      this.set(hostId, { kind: 'error', message: 'This host cannot be reached now.' })
      return
    }
    this.watch(hostId, connection)
    const current = this.stateOf(hostId)
    if (current.kind !== 'loaded') this.set(hostId, { kind: 'loading' })
    try {
      const hosts = await connection.api.hostsListForwarded()
      if (this.connectionFor(hostId) !== connection) return
      const latest = this.stateOf(hostId)
      this.set(hostId, { kind: 'loaded', hosts, busyIds: latest.kind === 'loaded' ? latest.busyIds : [] })
    } catch (error) {
      if (this.connectionFor(hostId) !== connection) return
      this.set(hostId, { kind: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  async remove(hostId: string, forwardedHostId: string, stopRemote: boolean): Promise<void> {
    await this.change(hostId, forwardedHostId, async (connection) => {
      await connection.api.hostsRemoveForwarded({ hostId: forwardedHostId, stopRemote })
      const current = this.stateOf(hostId)
      if (current.kind === 'loaded') this.set(hostId, { ...current, hosts: current.hosts.filter((host) => host.hostId !== forwardedHostId) })
    })
  }

  async unlock(hostId: string, forwardedHostId: string, authSecret: string): Promise<void> {
    await this.change(hostId, forwardedHostId, async (connection) => {
      const unlocked = await connection.api.hostsUnlockForwarded({ hostId: forwardedHostId, authSecret })
      const current = this.stateOf(hostId)
      if (current.kind === 'loaded') {
        this.set(hostId, { ...current, hosts: current.hosts.map((host) => host.hostId === forwardedHostId ? unlocked : host) })
      }
    })
  }

  forgetHost(hostId: string): void {
    this.watches.get(hostId)?.stop()
    this.watches.delete(hostId)
    this.states.delete(hostId)
    this.changes.notify()
  }

  private async change(hostId: string, forwardedHostId: string, run: (connection: ForwardedHostsConnection) => Promise<void>): Promise<void> {
    const connection = this.connectionFor(hostId)
    if (!connection) throw new Error('This host cannot be reached now.')
    const before = this.stateOf(hostId)
    if (before.kind === 'loaded' && before.busyIds.includes(forwardedHostId)) return
    if (before.kind === 'loaded') this.set(hostId, { ...before, busyIds: [...before.busyIds, forwardedHostId] })
    try {
      await run(connection)
    } finally {
      const after = this.stateOf(hostId)
      if (after.kind === 'loaded') this.set(hostId, { ...after, busyIds: after.busyIds.filter((id) => id !== forwardedHostId) })
    }
  }

  private watch(hostId: string, connection: ForwardedHostsConnection): void {
    const existing = this.watches.get(hostId)
    if (existing?.connection === connection) return
    existing?.stop()
    const stop = connection.events.subscribe('host.forwardedHostsChanged', ({ hosts }) => {
      const current = this.stateOf(hostId)
      this.set(hostId, { kind: 'loaded', hosts, busyIds: current.kind === 'loaded' ? current.busyIds : [] })
    })
    this.watches.set(hostId, { connection, stop })
  }

  private set(hostId: string, state: ForwardedHostsState): void {
    this.states.set(hostId, state)
    this.changes.notify()
  }
}

export interface ForwardedHostRow {
  readonly status: string
  readonly note: string
  readonly tone: 'default' | 'muted' | 'danger'
  readonly needsPassword: boolean
}

export function forwardedHostRow(host: ForwardedHost, holderLabel: string): ForwardedHostRow {
  const reach = `Reachable only from ${holderLabel}.`
  switch (host.state) {
    case 'open':
      return { status: 'Connected over SSH', note: reach, tone: 'default', needsPassword: false }
    case 'reconnecting':
      return { status: 'Reconnecting', note: `${holderLabel} is opening the SSH forward again. ${reach}`, tone: 'default', needsPassword: false }
    case 'failed':
      return { status: 'Failed', note: `${host.error ?? 'The SSH forward stopped.'} ${reach}`, tone: 'danger', needsPassword: false }
    case 'needs-auth':
      if (host.error) return { status: 'Password refused', note: host.error, tone: 'danger', needsPassword: true }
      return { status: 'Password needed', note: `${holderLabel} keeps the password in memory only, so it asks again after a restart. ${reach}`, tone: 'default', needsPassword: true }
  }
}


export interface ForwardedRemoveChoice {
  title: string
  message: string
  offersStop: boolean
}

export function forwardedRemoveChoice(host: ForwardedHost, holderLabel: string): ForwardedRemoveChoice {
  return {
    title: `Remove ${host.label}?`,
    message: host.startedBySolus
      ? `${holderLabel} closes its SSH forward. Solus started the server on ${host.label}: you can also stop it there.`
      : `${holderLabel} closes its SSH forward. The Solus server on ${host.label} keeps running.`,
    offersStop: host.startedBySolus,
  }
}
