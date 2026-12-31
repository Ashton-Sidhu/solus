import { hasPageSettings, type ApplyGuard, type ApplyListing, type ApplyPlace } from '@solus/client-core/apply-settings'
import { ApplySettingsSession, type ApplyBar, type ApplyTarget, type ApplyWindowView } from '@solus/client-core/apply-settings-session'
import { displayHosts, defaultHostDisplay } from '@solus/client-core/host-display'
import type { HostApi } from '@solus/client-core/host-api'
import type { HostConfig } from '@solus/contracts/host-config'
import { HostPolicies } from '@solus/contracts/host-policies'
import type { PersonalSettingsDocument } from '@solus/contracts/settings'
import { Listeners } from '../../lib/listeners'
import type { HostConnections } from '../hosts/host-connections'
import type { HostRegistry } from '../hosts/host-registry'
import type { DevicePreferences } from '../preferences/device-preferences'
import { hostDisplayPreference } from '../preferences/device-preference-fields'
import type { PersonalSettingsStore } from './personal-settings'

export interface ApplySettingsDeps {
  registry: Pick<HostRegistry, 'hosts'>
  connections: Pick<HostConnections, 'connection' | 'state' | 'nameOf' | 'may' | 'changes'>
  personal: PersonalSettingsStore
  devicePreferences: Pick<DevicePreferences, 'get'>
}

export function hostGuard(connections: Pick<HostConnections, 'connection' | 'may'>, hostId: string): ApplyGuard {
  const facts = connections.connection(hostId)?.facts
  facts?.ensure('policy')
  return {
    mayWriteHostConfig: connections.may(hostId, 'host.admin'),
    policies: facts?.value('policy') ?? HostPolicies.none,
  }
}

/** Carries what a person changes on a settings page to their other hosts. */
export class ApplySettings {
  readonly changes = new Listeners()
  private readonly session: ApplySettingsSession
  private shownWindow: ApplyWindowView | null = null
  private openPages = 0
  private closeSession = () => {}

  constructor(private readonly deps: ApplySettingsDeps) {
    this.session = new ApplySettingsSession({
      targets: (place) => this.otherHosts(place.hostId),
      nameOf: (place) => this.nameOf(place.hostId),
      api: (hostId) => this.apiFor(hostId),
      guard: (hostId) => hostGuard(deps.connections, hostId),
      isSignedIn: () => deps.personal.isSignedIn,
    })
    this.session.subscribe(() => {
      this.shownWindow = this.session.window?.view() ?? null
      this.changes.notify()
    })
    deps.connections.changes.subscribe(() => this.changes.notify())
  }

  /** Changes count while a page that can apply its settings is open. */
  openPage(): () => void {
    if (this.openPages++ === 0) this.closeSession = this.session.open()
    let isClosed = false
    return () => {
      if (isClosed) return
      isClosed = true
      if (--this.openPages === 0) this.closeSession()
    }
  }

  nameOf(hostId: string): string {
    return this.deps.connections.nameOf(hostId) ?? hostId
  }

  canApply(place: ApplyPlace, listing: ApplyListing): boolean {
    return hasPageSettings({ place, isSignedIn: this.deps.personal.isSignedIn }, listing)
      && this.isReady(place.hostId) && this.session.hasTargets(place)
  }

  barFor(place: ApplyPlace): ApplyBar | null {
    return this.session.barFor(place)
  }

  get isUndoing(): boolean {
    return this.session.isUndoing
  }

  windowView = (): ApplyWindowView | null => this.shownWindow

  recordHost(hostId: string, before: HostConfig, after: HostConfig): void {
    this.session.record({ hostId }, { config: before }, { config: after })
  }

  recordPersonal(hostId: string | null, before: PersonalSettingsDocument): void {
    if (hostId && !this.deps.personal.isSignedIn) this.session.record({ hostId }, { personal: before }, { personal: this.deps.personal.document() })
  }

  openWindow(place: ApplyPlace, listing: ApplyListing): void {
    this.session.openWindow(place, listing)
  }

  closeWindow(): void {
    this.session.closeWindow()
  }

  retry(): void {
    void this.session.window?.load()
  }

  search(query: string): void {
    this.session.window?.search(query)
  }

  toggleSetting(id: string): void {
    this.session.window?.toggleSetting(id)
  }

  toggleHost(key: string): void {
    this.session.window?.toggleTarget(key)
  }

  toggleAll(): void {
    this.session.window?.toggleAll()
  }

  apply(): Promise<void> {
    return this.session.apply()
  }

  undo(place: ApplyPlace): Promise<void> {
    return this.session.undo(place)
  }

  dismiss(place: ApplyPlace): void {
    this.session.dismiss(place)
  }

  private isReady(hostId: string): boolean {
    return this.deps.connections.state(hostId)?.readiness === 'ready'
  }

  private apiFor(hostId: string): HostApi {
    const connection = this.deps.connections.connection(hostId)
    if (!connection) throw new Error('This host cannot be reached now.')
    return connection.api
  }

  private otherHosts(sourceId: string): ApplyTarget[] {
    const ready = this.deps.registry.hosts().filter((host) => this.isReady(host.id))
    const names = ready.map((host) => this.nameOf(host.id))
    const display = this.deps.devicePreferences.get(hostDisplayPreference) ?? defaultHostDisplay
    return displayHosts(display, ready, (host) => host.id, true)
      .filter((host) => host.id !== sourceId)
      .map((host) => {
        const name = this.nameOf(host.id)
        const isShared = names.filter((other) => other === name).length > 1
        return { hostId: host.id, name, detail: isShared ? host.routes[0]?.url ?? null : null }
      })
  }
}
