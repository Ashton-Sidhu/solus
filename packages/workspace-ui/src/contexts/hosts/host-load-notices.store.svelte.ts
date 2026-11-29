import {
  hideHostLoad,
  hostLoadNotice,
  nextHostLoadDismissalExpiry,
  readHostLoadDismissals,
  shownHostLoadKinds,
  type HostLoadDismissal,
  type HostLoadHide,
  type HostLoadNotice,
  type ShownHostLoad,
} from '@solus/client-core/host-load-notice'
import { serversStore } from '../connections/servers.store.svelte'
import { hosts } from './hosts.svelte'

/** Dismissals stay on this device (docs/host-load-warnings.md); every window of this origin shares them. */
const STORAGE_KEY = 'solus.hostLoadDismissals'

export interface HostLoadNoticeEntry extends ShownHostLoad, HostLoadNotice {}

function loadDismissals(): HostLoadDismissal[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    return raw ? readHostLoadDismissals(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

/**
 * The machine load notice of each connected host on desktop and web. Only a
 * severe cause earns one: a busy machine is working as intended. A host's load
 * is watched only while its connection is ready, and a drop clears it, so a
 * stale warning never shows.
 */
class HostLoadNoticesStore {
  #dismissals = $state<HostLoadDismissal[]>(loadDismissals())
  /** Moves when a timed hide ends, so its notice shows again on time. */
  #now = $state(Date.now())
  #expiryTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    this.#scheduleExpiry()
    globalThis.addEventListener?.('storage', (event) => {
      if (event.key !== STORAGE_KEY) return
      this.#dismissals = loadDismissals()
      this.#now = Date.now()
      this.#scheduleExpiry()
    })
  }

  readonly notices: HostLoadNoticeEntry[] = $derived.by(() => {
    const servers = serversStore.servers
    return servers.flatMap((server): HostLoadNoticeEntry[] => {
      if (server.readiness !== 'ready') return []
      const fact = hosts.get(server.id).load
      if (fact.state !== 'ready') return []
      const kinds = shownHostLoadKinds(this.#dismissals, server.id, fact.value, this.#now)
      const notice = hostLoadNotice(fact.value, kinds, servers.length > 1 ? server.label : null)
      return notice ? [{ hostId: server.id, load: fact.value, kinds, ...notice }] : []
    })
  })

  /** Hide the causes this host's notice shows now. The press time, so an hour is a full hour. */
  hide(entry: ShownHostLoad, choice: HostLoadHide): void {
    const now = Date.now()
    this.#dismissals = hideHostLoad(this.#dismissals, [entry], choice, now)
    this.#now = now
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(this.#dismissals))
    } catch {}
    this.#scheduleExpiry()
  }

  #scheduleExpiry(): void {
    if (this.#expiryTimer) clearTimeout(this.#expiryTimer)
    this.#expiryTimer = null
    const next = nextHostLoadDismissalExpiry(this.#dismissals, Date.now())
    if (next === null) return
    this.#expiryTimer = setTimeout(() => {
      this.#now = Date.now()
      this.#scheduleExpiry()
    }, Math.max(0, next - Date.now()) + 50)
  }
}

export const hostLoadNoticesStore = new HostLoadNoticesStore()
