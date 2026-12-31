import { createSubscriber } from 'svelte/reactivity'
import type { ApplyGuard, ApplyPage, ApplyPlace, PlaceCopy } from '@solus/client-core/apply-settings'
import { ApplySettingsSession, type ApplyBar, type ApplyTarget, type ApplyWindow, type ApplyWindowView } from '@solus/client-core/apply-settings-session'
import { serverConnections } from '@solus/client-core/server-connections'
import { isSolusApiId } from '@solus/contracts/uplink'
import { serversStore } from '../../contexts'
import { hostSettingsStore } from '../../contexts/app/host-settings.store.svelte'
import type { PersonalSettingsStore } from '../../contexts/app/personal-settings.store.svelte'
import { hostDisplay } from '../../contexts/hosts/host-display.svelte'
import { hosts } from '../../contexts/hosts/hosts.svelte'
import { policiesOn } from '../../contexts/policy/work-policy.svelte'
import { webhooksStore } from '../../contexts/webhooks/webhooks.store.svelte'
import { hostPlace, projectCheckouts } from './lib/setting-places'
import { providerInstancesStore } from './provider-instances.store.svelte'

const sameHost = (left: string, right: string): boolean => serverConnections.resolveId(left) === serverConnections.resolveId(right)

function otherHosts(source: string): ApplyTarget[] {
  const ready = serversStore.executionServers.filter((server) =>
    server.readiness === 'ready' && !isSolusApiId(server.id) && !sameHost(server.id, source))
  return hostDisplay.rows(ready, (server) => server.id, true)
    .map((server) => ({ hostId: server.id, name: server.label, detail: serversStore.sameNameAddress(server.id) }))
}

function otherCheckouts(serverId: string, path: string): ApplyTarget[] {
  return projectCheckouts(serverId, path).slice(1)
    .map((checkout) => ({ hostId: checkout.serverId, path: checkout.path, name: checkout.place, detail: checkout.path }))
}

function guardFor(hostId: string): ApplyGuard {
  return { mayWriteHostConfig: hosts.get(hostId).me.may('host.admin'), policies: policiesOn(hostId) }
}

/** Carries what a person changes on the settings page to their other hosts and checkouts. */
class ApplySettingsStore {
  private personal: PersonalSettingsStore | null = null
  private readonly session = new ApplySettingsSession({
    targets: (place) => place.path ? otherCheckouts(place.hostId, place.path) : otherHosts(place.hostId),
    nameOf: (place) => hostPlace(place.hostId),
    api: (hostId) => serverConnections.apiFor(hostId),
    guard: guardFor,
    isSignedIn: () => this.personal?.isSignedIn ?? false,
  })
  private readonly track = createSubscriber((update) => this.session.subscribe(update))

  /** Follows changes while the settings page shows. */
  watch(personal: PersonalSettingsStore): () => void {
    this.personal = personal
    let known = personal.storedDocument
    const stops = [
      this.session.open(),
      hostSettingsStore.onSaved((hostId, before, after) => this.record({ hostId }, { config: before }, { config: after })),
      personal.onChange((_change, origin) => {
        const before = known
        known = personal.storedDocument
        if (origin === 'local' && !personal.isSignedIn && personal.homeHostId) {
          this.record({ hostId: personal.homeHostId }, { personal: before }, { personal: known })
        }
      }),
    ]
    return () => { for (const stop of stops) stop() }
  }

  /** Provider choices of the host, and of the project when the page shows one. */
  watchProviders(hostId: string, path: string | null): () => void {
    const client = providerInstancesStore.client(hostId)
    let saved = client.current().snapshot
    let wasSaving = client.current().saving
    return client.subscribe(() => {
      const { snapshot, saving } = client.current()
      if (saving) {
        wasSaving = true
        return
      }
      if (wasSaving && saved && snapshot && saved !== snapshot) {
        this.record({ hostId }, { providers: saved }, { providers: snapshot })
        if (path) this.record({ hostId, path }, { providers: saved }, { providers: snapshot })
      }
      wasSaving = false
      saved = snapshot
    })
  }

  record(place: ApplyPlace, before: PlaceCopy, after: PlaceCopy): void {
    this.session.record({ ...place, hostId: serverConnections.resolveId(place.hostId) }, before, after)
  }

  hasTargets(place: ApplyPlace): boolean {
    return this.session.hasTargets(place)
  }

  barFor(place: ApplyPlace): ApplyBar | null {
    this.track()
    return this.session.barFor(place)
  }

  get isUndoing(): boolean {
    this.track()
    return this.session.isUndoing
  }

  get window(): ApplyWindow | null {
    this.track()
    return this.session.window
  }

  /** The window changes in place, so the page draws a copy of what it shows. */
  get windowView(): ApplyWindowView | null {
    this.track()
    return this.session.window?.view() ?? null
  }

  openWindow(place: ApplyPlace, page: ApplyPage | null): void {
    this.session.openWindow(place, page)
  }

  closeWindow(): void {
    this.session.closeWindow()
  }

  apply(): Promise<void> {
    return this.session.apply()
  }

  dismiss(place: ApplyPlace): void {
    this.session.dismiss(place)
  }

  async undo(place: ApplyPlace): Promise<void> {
    try {
      await this.session.undo(place)
    } finally {
      if (webhooksStore.hostSettings.has(place.hostId)) void webhooksStore.load(place.hostId)
    }
  }
}

export const applySettingsStore = new ApplySettingsStore()
