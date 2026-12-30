import { copyHostSettings } from '@solus/client-core/apply-settings'
import { Listeners } from '../../lib/listeners'
import type { HostConnection, HostConnections } from '../hosts/host-connections'
import { hostGuard } from './apply-settings'
import type { PersonalSettingsStore } from './personal-settings'

const CONNECT_LIMIT_MS = 15_000

const SIGN_INS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['agy', 'Google Antigravity']] as const

export interface NewHostNotice {
  readonly hostName: string
  readonly fromName: string
  /** The first provider that is signed in on the source only. */
  readonly signIn: string | null
  readonly error: string | null
}

export interface NewHostSettingsDeps {
  connections: Pick<HostConnections, 'connection' | 'state' | 'nameOf' | 'may' | 'changes'>
  personal: Pick<PersonalSettingsStore, 'isSignedIn' | 'homeHostId'>
}

/** Gives a new host the settings of another one, once. */
export class NewHostSettings {
  readonly changes = new Listeners()
  private shown: NewHostNotice | null = null

  constructor(private readonly deps: NewHostSettingsDeps) {}

  notice = (): NewHostNotice | null => this.shown

  dismiss(): void {
    this.show(null)
  }

  /** The host that the person looks at, or the one that holds their settings. */
  defaultSource(hostId?: string | null): string | null {
    return [hostId, this.deps.personal.homeHostId()].find((candidate) => !!candidate && this.isReady(candidate)) ?? null
  }

  /** Copies in the background and says how it went. */
  hostAdded(hostId: string, fromHostId: string | null): void {
    if (fromHostId && fromHostId !== hostId) void this.copyTo(hostId, fromHostId).catch(() => {})
  }

  async copyTo(hostId: string, fromHostId: string): Promise<void> {
    const { connections, personal } = this.deps
    const fromName = connections.nameOf(fromHostId) ?? fromHostId
    const nameOf = () => connections.nameOf(hostId) ?? hostId
    try {
      const source = connections.connection(fromHostId)
      const added = await this.whenReady(hostId)
      if (!source || !added) throw new Error(source ? 'The new host did not connect in time.' : `${fromName} cannot be reached now.`)
      await Promise.all([added.facts.refresh('serverInfo', { maxAgeMs: CONNECT_LIMIT_MS }), added.facts.refresh('policy', { maxAgeMs: CONNECT_LIMIT_MS })])
      await copyHostSettings(source.api, added.api, { isSignedIn: personal.isSignedIn, guard: hostGuard(connections, hostId) })
      this.show({ hostName: nameOf(), fromName, signIn: await missingSignIn(source, added), error: null })
    } catch (error) {
      this.show({ hostName: nameOf(), fromName, signIn: null, error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  private isReady(hostId: string): boolean {
    return this.deps.connections.state(hostId)?.readiness === 'ready'
  }

  private whenReady(hostId: string): Promise<HostConnection | null> {
    const { connections } = this.deps
    return new Promise((resolve) => {
      const settle = (connection: HostConnection | null) => {
        stop()
        clearTimeout(limit)
        resolve(connection)
      }
      const check = () => {
        const connection = connections.connection(hostId)
        if (connection && this.isReady(hostId)) settle(connection)
      }
      const stop = connections.changes.subscribe(check)
      const limit = setTimeout(() => settle(null), CONNECT_LIMIT_MS)
      check()
    })
  }

  private show(notice: NewHostNotice | null): void {
    this.shown = notice
    this.changes.notify()
  }
}

async function missingSignIn(source: HostConnection, added: HostConnection): Promise<string | null> {
  try {
    const [from, to] = await Promise.all([source, added].map((connection) => connection.api.setupHostReadiness()))
    return SIGN_INS.find(([id]) => from?.agents?.[id]?.signedIn && !to?.agents?.[id]?.signedIn)?.[1] ?? null
  } catch {
    return null
  }
}
