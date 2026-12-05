import { hostReadinessCopy, type HostReadinessState } from '@solus/client-core/host-readiness'
import { mergeHostConfig, type HostConfig, type HostConfigPatch } from '@solus/contracts/host-config'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'


export type HostSettingsState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; settings: HostConfig; worktreeCleanupUnavailable?: true }
  | { kind: 'error'; message: string }

const IDLE = { kind: 'idle' } as const

export function hostSettingsErrorText(message: string, readiness: HostReadinessState, hostLabel: string): string {
  return readiness.readiness === 'ready' ? `Settings could not be read: ${message}` : hostReadinessCopy(readiness, hostLabel).headline
}

export class HostSettings {
  readonly changes = new Listeners()
  private readonly states = new Map<string, HostSettingsState>()
  private readonly watches = new Map<string, { connection: HostConnection; stop: () => void }>()

  constructor(
    private readonly connectionFor: (hostId: string) => HostConnection | null,
    private readonly onWritten: (hostId: string, patch: HostConfigPatch) => void = () => {},
  ) {}

  stateOf = (hostId: string): HostSettingsState => this.states.get(hostId) ?? IDLE

  async load(hostId: string): Promise<void> {
    const connection = this.connectionFor(hostId)
    if (!connection) {
      this.set(hostId, { kind: 'error', message: 'This host cannot be reached now.' })
      return
    }
    this.watch(hostId, connection)
    if (this.stateOf(hostId).kind !== 'loaded') this.set(hostId, { kind: 'loading' })
    try {
      const snapshot = await connection.api.configGet()
      if (this.connectionFor(hostId) !== connection) return
      this.set(hostId, { kind: 'loaded', settings: snapshot.config, worktreeCleanupUnavailable: snapshot.worktreeCleanupUnavailable })
    } catch (error) {
      if (this.connectionFor(hostId) !== connection) return
      this.set(hostId, { kind: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  async update(hostId: string, patch: HostConfigPatch): Promise<void> {
    const connection = this.connectionFor(hostId)
    const current = this.stateOf(hostId)
    if (!connection || current.kind !== 'loaded') throw new Error('This host cannot be reached now.')
    this.set(hostId, { ...current, settings: mergeHostConfig(current.settings, patch) })
    try {
      const snapshot = await connection.api.configUpdate(patch)
      if (this.connectionFor(hostId) !== connection) return
      this.set(hostId, { kind: 'loaded', settings: snapshot.config, worktreeCleanupUnavailable: snapshot.worktreeCleanupUnavailable })
      this.onWritten(hostId, patch)
    } catch (error) {
      await this.load(hostId)
      throw error
    }
  }

  forgetHost(hostId: string): void {
    this.watches.get(hostId)?.stop()
    this.watches.delete(hostId)
    this.states.delete(hostId)
    this.changes.notify()
  }

  private watch(hostId: string, connection: HostConnection): void {
    const existing = this.watches.get(hostId)
    if (existing?.connection === connection) return
    existing?.stop()
    const stop = connection.events.subscribe('config.changed', (snapshot) => {
      this.set(hostId, { kind: 'loaded', settings: snapshot.config, worktreeCleanupUnavailable: snapshot.worktreeCleanupUnavailable })
    })
    this.watches.set(hostId, { connection, stop })
  }

  private set(hostId: string, state: HostSettingsState): void {
    this.states.set(hostId, state)
    this.changes.notify()
  }
}
