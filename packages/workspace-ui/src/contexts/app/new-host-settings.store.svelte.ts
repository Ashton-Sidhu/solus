import { copyHostSettings, type ApplyGuard } from '@solus/client-core/apply-settings'
import { serverConnections } from '@solus/client-core/server-connections'

export interface NewHostSettingsPorts {
  /** An account already gives its personal settings to every host. */
  isSignedIn(): boolean
  /** The host that a new one follows when the person sees no other host. */
  defaultHostId(): string | null
  guard(hostId: string): ApplyGuard
}

/** The host whose settings a new host starts with. The copy happens once. */
class NewHostSettingsStore {
  /** The host that the settings page shows. */
  settingsHostId: string | null = null
  private ports: NewHostSettingsPorts | null = null
  sourceId = $state<string | null>(null)

  start(ports: NewHostSettingsPorts): () => void {
    this.ports = ports
    return () => { this.ports = null }
  }

  startAdd(fromHostId?: string): void {
    this.sourceId = this.defaultSource(fromHostId)
  }

  defaultSource(fromHostId?: string): string | null {
    const candidates = [fromHostId, this.settingsHostId, this.ports?.defaultHostId()]
    return candidates.find((hostId) => !!hostId && isReady(hostId)) ?? null
  }

  /** False when there is nothing to copy. */
  async copyTo(hostId: string, fromHostId: string, connect: (hostId: string) => Promise<boolean>): Promise<boolean> {
    const ports = this.ports
    if (!ports || serverConnections.resolveId(hostId) === serverConnections.resolveId(fromHostId)) return false
    if (!await connect(hostId)) throw new Error('The new host did not connect in time.')
    await copyHostSettings(serverConnections.apiFor(fromHostId), serverConnections.apiFor(hostId), { isSignedIn: ports.isSignedIn(), guard: ports.guard(hostId) })
    return true
  }
}

function isReady(hostId: string): boolean {
  return serverConnections.readinessFor(hostId).readiness === 'ready'
}

export const newHostSettingsStore = new NewHostSettingsStore()
