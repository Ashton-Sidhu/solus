import { GONE_HOST, hostReadinessCopy, isHostAvailable, type HostReadiness, type HostReadinessState } from '@solus/client-core/host-readiness'
import type { HostDiagnostics } from '@solus/client-core/host-diagnostics'
import {
  versionSkewNotice,
  type VersionSkewNotice,
} from '@solus/client-core/version-skew'
import { sendOutbox } from '@solus/client-core/send-outbox'
import { sessionListOutbox } from '@solus/client-core/session-list-outbox'
import { sameNameHostAddresses } from '@solus/client-core/host-address'
import { askHostsToDiscover, mergeDiscovered } from '@solus/client-core/discovery-through-hosts'
import { localApi } from '@solus/client-core/local-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { preferredRouteUrl, type LocalConnectionInfoLike, type SolusServerTarget } from '@solus/client-core/server-connection'
import { onWakeSignal } from '@solus/client-core/wake-signals'
import { hostListSourceFor } from '@solus/client-core/host-list-source'
import { uplinkAccountSource } from '@solus/client-core/uplink-account'
import { workspaceTarget, type KnownWorkspace } from '@solus/client-core/workspace-registry'
import { hostCatalog, type AnswerState } from '@solus/client-core/host-catalog'
import { organizationSelection } from './organization-selection.store.svelte'
import { taskCommentDrafts } from '../tasks/comment-drafts'
import { createSubscriber, SvelteMap, SvelteSet } from 'svelte/reactivity'
import {
  LOCAL_SERVER_ID,
  managedHostNeedsStart,
  type KnownHost,
  type KnownHostUplink,
} from '@solus/client-core/known-host'
import type { HostOperatingSystem, ProjectIdentity } from '@solus/contracts/types'
import { isSolusApiId, solusApiId, type HostRules } from '@solus/contracts/uplink'
import type { HostRoute } from '@solus/contracts/host-routes'
import { untrack } from 'svelte'
import { requestInputFocus } from '../../lib/inputFocus'
import { savesSessionsToCloud } from '../../lib/organization-filter'
import { toasts } from '../../lib/toasts'
import { accountStore } from '../account/account.store.svelte'
import { accountDocuments } from '../account/account-sync.store.svelte'
import {
  compareNearbyHosts,
  filterUnsavedDiscoveredServers,
  mergeNearbyHosts,
  type NearbyHost,
} from './discovery'
import { hosts } from '../hosts/hosts.svelte'
import { SOLUS_CLOUD_LABEL } from './host-label'
import { hostAffinityGlyph, type HostAffinityGlyph } from './host-affinity'
import { DIRECTORY_FOCUS_GAP_MS, directoryRefreshDelayMs } from './directory-refresh'
import { askBeforeDiscardingUnsent } from '../works/work-live-discard'
import { prDeviceCache } from '../prs/pr-device-cache'
import { personHistoryStore } from '../person-history/person-history.store.svelte'
import { newHostSettingsStore } from '../app/new-host-settings.store.svelte'

const NEARBY_SHOWN_DISCOVERY_MS = 30_000
const BACKGROUND_DISCOVERY_MS = 5 * 60_000

export type AddHostMode = 'address' | 'ssh' | 'wsl'

export interface ServerItem {
  id: string
  label: string
  url: string
  hostId?: string
  os?: HostOperatingSystem
  local: boolean
  readiness: HostReadiness
  routes: HostRoute[]
  uplink?: KnownHostUplink
}

export interface UnreadHosts {
  answer: 'list' | 'directory'
  state: Exclude<AnswerState, 'ready'>
  text: string
}

export interface UnknownRemoteHost {
  id: string
  label: string
  local: false
  unknown: true
}

export interface OrganizationChoice {
  organizationId: string
  name: string
  hostRules: HostRules
  isActive: boolean
}


class ServersStore {
  private readonly pendingRemovals = new SvelteSet<string>()
  local = $state<LocalConnectionInfoLike | null>(null)
  private localOs = $state<HostOperatingSystem | undefined>(undefined)
  knownHosts = $state<KnownHost[]>([...hostCatalog.hosts()])
  workspaces = $state<KnownWorkspace[]>([...hostCatalog.workspaces()])
  listState = $state<AnswerState>(hostCatalog.listState())
  directoryState = $state<AnswerState>(hostCatalog.directoryState())
  readonly #followPrimary = createSubscriber((update) => serverConnections.onPrimaryChange(update))
  addServerOpen = $state(false)
  addServerUrl = $state('')
  addServerMode = $state<AddHostMode>('address')
  addServerFocusedTab = $state<AddHostMode | null>(null)
  pendingRunOnRequesterId = $state<string | null>(null)
  justPairedServerId = $state<string | null>(null)
  discoveryBusy = $state(false)
  private listSignedIn: boolean | null = null
  private directoryRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private lastDirectoryReadAt = 0
  private readinessVersion = $state(0)
  projectIdentitiesByServer = $state<Record<string, ProjectIdentity[]>>({})
  readonly nearby = new SvelteMap<string, NearbyHost>()

  private initialized = false
  private connectionsTracked = false
  private discoveryTimer: ReturnType<typeof setInterval> | null = null
  private discoveryTimerMs = 0
  private nearbyViews = 0
  private scanInFlight = false
  private lastDiscoveryScanAt = -Infinity

  constructor() {
    hostCatalog.onChange(() => this.followCatalog())
    const followReadiness = () => { this.readinessVersion += 1 }
    serverConnections.onReadinessChange(followReadiness)
    serverConnections.onConnectionCreated(followReadiness)
    serverConnections.onDialOutcome(followReadiness)
  }

  get cloudHostIds(): ReadonlySet<string> {
    void this.knownHosts
    return hostCatalog.cloudHostIds()
  }

  readonly cloudConnections: ServerItem[] = $derived(
    this.workspaces.map((workspace) => {
      const target = workspaceTarget(workspace)
      return {
        id: target.id,
        label: target.label,
        url: target.url,
        local: false,
        readiness: this.readinessFor(target.id).readiness,
        routes: target.routes ?? [],
      }
    }),
  )

  get unreadHosts(): UnreadHosts[] {
    const unread: UnreadHosts[] = []
    if (this.listState !== 'ready') {
      unread.push({ answer: 'list', state: this.listState, text: this.listState === 'loading' ? 'Reading your host list…' : 'Your host list could not be read' })
    }
    if (this.directoryState !== 'ready') {
      unread.push({ answer: 'directory', state: this.directoryState, text: this.directoryState === 'loading' ? `Reading ${SOLUS_CLOUD_LABEL}…` : `${SOLUS_CLOUD_LABEL} could not be read` })
    }
    return unread
  }

  retryHosts(answer: UnreadHosts['answer']): void {
    void (answer === 'list' ? hostCatalog.refreshList() : this.refreshDirectory())
  }

  canRename(serverId: string): boolean {
    void this.knownHosts
    return hostCatalog.canRename(serverId)
  }

  rename(serverId: string, label: string): Promise<void> {
    return hostCatalog.rename(serverId, label)
  }

  readonly servers: ServerItem[] = $derived.by(() => {
    const rows: ServerItem[] = []
    for (const server of this.knownHosts) {
      const row: ServerItem = server.local
        ? {
            id: server.id,
            label: hosts.get(server.id).name ?? server.label,
            url: server.routes[0]?.url ?? '',
            hostId: server.hostId,
            os: this.localOs,
            local: true,
            readiness: this.readinessFor(server.id).readiness,
            routes: server.routes,
          }
        : {
            id: server.id,
            label: hosts.get(server.id).name ?? server.label,
            url: preferredRouteUrl(server),
            hostId: server.hostId,
            os: server.os,
            local: false,
            readiness: this.readinessFor(server.id).readiness,
            routes: server.routes,
          }
      if (server.uplink) row.uplink = server.uplink
      rows.push(row)
    }
    return rows.filter((server) => !this.pendingRemovals.has(server.id))
  })

  readonly executionServers: ServerItem[] = $derived(this.servers.filter((server) => hosts.hasExecution(server.id)))

  readonly connectedRemotes: ServerItem[] = $derived(this.executionServers.filter((server) => !server.local && isHostAvailable(this.readinessFor(server.id))))

  get activeOrganizationId(): string | null {
    return organizationSelection.activeOrganizationId
  }

  get activeCloudServerId(): string | null {
    const organizationId = this.activeOrganizationId
    return organizationId && this.workspaces.some((workspace) => workspace.organizationId === organizationId)
      ? solusApiId(organizationId)
      : null
  }

  readonly organizations: OrganizationChoice[] = $derived(
    this.workspaces.map((workspace) => ({
      organizationId: workspace.organizationId,
      name: workspace.label,
      hostRules: workspace.hostRules,
      isActive: workspace.organizationId === this.activeOrganizationId,
    })),
  )

  savesSessionsToCloud(organizationId: string): boolean {
    void this.workspaces
    return savesSessionsToCloud(organizationId)
  }

  get activeOrganizationName(): string | null {
    return this.workspaces.find((workspace) => workspace.organizationId === this.activeOrganizationId)?.label ?? null
  }

  selectOrganization(organizationId: string): void {
    if (organizationSelection.select(organizationId, this.workspaces)) requestInputFocus()
  }

  cloudHomeLabel(serverId: string | null | undefined): string | null {
    return isSolusApiId(serverId) ? SOLUS_CLOUD_LABEL : null
  }

  get activeServerId(): string | null {
    this.#followPrimary()
    return serverConnections.defaultServerId()
  }

  get activeReadiness(): HostReadinessState {
    const serverId = this.activeServerId
    return serverId ? this.readinessFor(serverId) : GONE_HOST
  }

  private get isWebClient(): boolean {
    return localApi.getPlatform?.() === 'web'
  }

  get windowHostId(): string | null {
    return this.isWebClient ? this.activeServerId : null
  }

  get activeServer(): ServerItem | null {
    return this.servers.find((server) => server.id === this.activeServerId) ?? null
  }

  get activeTarget(): SolusServerTarget | null {
    const serverId = this.activeServerId
    return serverId ? serverConnections.connectionFor(serverId)?.target ?? null : null
  }

  readonly nearbyHosts: NearbyHost[] = $derived.by(() => {
    const registeredHostIds = new Set(
      this.servers.flatMap((server) => server.hostId ? [server.hostId] : []),
    )
    return [...this.nearby.values()]
      .filter((host) => !registeredHostIds.has(host.server.hostId))
      .sort(compareNearbyHosts)
  })

  trackConnections(onActiveChange?: () => void): void {
    if (this.connectionsTracked) return
    this.connectionsTracked = true

    serverConnections.onPrimaryChange(() => onActiveChange?.())
    onActiveChange?.()

    serverConnections.onReadinessChange((serverId) => {
      if (serverId === serverConnections.defaultServerId()) onActiveChange?.()
    })
  }


  init(): void {
    if (this.initialized) return
    this.initialized = true

    const updateAutoDiscovery = () => this.updateAutoDiscovery()
    window.addEventListener('focus', updateAutoDiscovery)
    window.addEventListener('blur', updateAutoDiscovery)
    document.addEventListener('visibilitychange', updateAutoDiscovery)
    updateAutoDiscovery()

    const nativeApi = window.solusNative
    if (nativeApi) {
      void nativeApi.getLocalConnection().then((local) => {
        this.local = local
        this.updateAutoDiscovery()
        if (!local) return
        void serverConnections.probeHealth(LOCAL_SERVER_ID).then((health) => {
          if (health) this.localOs = health.os
        })
      })
    }

    this.trackConnections(updateAutoDiscovery)

    hostCatalog.onForgotten((server) => {
      sendOutbox.forgetHost(server.id)
      sessionListOutbox.forgetHost(server.id)
      taskCommentDrafts.forgetHost(server.id)
      void prDeviceCache.forgetHost(server.id)
    })

    accountStore.start()
    if (hostCatalog.directoryState() === 'ready') {
      this.lastDirectoryReadAt = Date.now()
      this.scheduleDirectoryRefresh()
    } else {
      void this.refreshDirectory()
    }
    this.followAccountForHostList()
    onWakeSignal(() => {
      void this.refreshDirectory()
      void hostCatalog.refreshList()
    })
    localApi.onAccountStateChange?.((state) => {
      if (state.kind === 'signed-in') serverConnections.dialHostsBlockedOnSignIn()
      void this.refreshDirectory()
    })
    window.addEventListener('focus', () => {
      if (Date.now() - this.lastDirectoryReadAt >= DIRECTORY_FOCUS_GAP_MS) {
        void this.refreshDirectory()
        void hostCatalog.refreshList()
      }
    })
  }

  private followAccountForHostList(): void {
    $effect.root(() => {
      $effect(() => {
        if (!accountStore.hasAnswered) return
        const signedIn = accountStore.isSignedIn
        untrack(() => this.chooseHostList(signedIn))
      })
      $effect(() => {
        if (!accountStore.hasAnswered) return
        const choice = { signedIn: accountStore.isSignedIn, solusApiId: this.activeCloudServerId }
        untrack(() => personHistoryStore.follow(choice))
      })
    })
    serverConnections.onPrimaryChange(() => {
      if (accountStore.hasAnswered) personHistoryStore.follow({ signedIn: accountStore.isSignedIn, solusApiId: this.activeCloudServerId })
    })
  }

  private chooseHostList(signedIn: boolean): void {
    if (this.listSignedIn === signedIn) return
    this.listSignedIn = signedIn
    const deviceHostId = serverConnections.deviceHostId()
    const source = hostListSourceFor({
      accountDocuments: signedIn ? accountDocuments() : null,
      deviceHost: deviceHostId
        ? { id: deviceHostId, api: serverConnections.apiFor(deviceHostId), events: serverConnections.eventsFor(deviceHostId) }
        : null,
      deviceStorage: globalThis.localStorage ?? null,
    })
    if (source && source.key === hostCatalog.listSourceKey()) return
    void hostCatalog.useListSource(source)
  }

  private followCatalog(): void {
    this.knownHosts = [...hostCatalog.hosts()]
    this.workspaces = [...hostCatalog.workspaces()]
    this.listState = hostCatalog.listState()
    this.directoryState = hostCatalog.directoryState()
    organizationSelection.reconcile(this.workspaces)
  }

  private scheduleDirectoryRefresh(): void {
    if (!this.initialized) return
    if (this.directoryRefreshTimer) clearTimeout(this.directoryRefreshTimer)
    this.directoryRefreshTimer = setTimeout(() => {
      this.directoryRefreshTimer = null
      if (!document.hidden && document.hasFocus()) void this.refreshDirectory()
      else this.scheduleDirectoryRefresh()
    }, directoryRefreshDelayMs(this.knownHosts))
  }

  async refreshDirectory(): Promise<void> {
    try {
      await hostCatalog.refreshDirectory()
    } finally {
      this.lastDirectoryReadAt = Date.now()
      this.scheduleDirectoryRefresh()
    }
  }

  private waitForReadyOrDelay(serverId: string, delayMs: number, refreshDirectory = false): Promise<boolean> {
    if (this.readinessFor(serverId).readiness === 'ready') return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      let settled = false
      const done = (ready: boolean) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        unsubscribe()
        resolve(ready)
      }
      const unsubscribe = serverConnections.onReadinessChange((changedId, readiness) => {
        if (readiness === 'ready' && (changedId === serverId || this.readinessFor(serverId).readiness === 'ready')) {
          done(true)
        }
      })
      const check = () => done(this.readinessFor(serverId).readiness === 'ready')
      const timer = setTimeout(check, Math.max(0, delayMs))
      if (refreshDirectory) void this.refreshDirectory().then(check, check)
    })
  }

  private managedStateOf(serverId: string) {
    return this.knownHosts.find((server) => server.id === serverId)?.uplink?.managedState
  }

  private tryDialManagedHost(serverId: string, state = this.managedStateOf(serverId)): boolean {
    if (state !== 'ready' && state !== 'provisioning' && state !== 'starting') return false
    if (!this.knownHosts.find((server) => server.id === serverId)?.routes.length) return false
    serverConnections.dialNow(serverId)
    return true
  }

  async startManagedHost(serverId: string, opts: { timeoutMs?: number; pollMs?: number } = {}): Promise<boolean> {
    if (this.readinessFor(serverId).readiness === 'ready') return true
    const hostId = this.knownHosts.find((server) => server.id === serverId)?.uplink?.hostId
    const source = uplinkAccountSource()
    if (!hostId || !source) return false

    const timeoutMs = opts.timeoutMs ?? 180_000
    let dialed = this.tryDialManagedHost(serverId)
    const state = this.managedStateOf(serverId)
    if (!state || (!managedHostNeedsStart(state) && Date.now() - this.lastDirectoryReadAt >= 500)) {
      if (await this.waitForReadyOrDelay(serverId, timeoutMs, true)) return true
    }
    if (managedHostNeedsStart(this.managedStateOf(serverId))) {
      void source.accessToken({ kind: 'host', hostId }).catch(() => null)
      const lifecycle = await source.startManagedHost(hostId)
      if (this.readinessFor(serverId).readiness === 'ready') return true
      if (!lifecycle || lifecycle === 'failed' || lifecycle === 'deleting') return false
      dialed = this.tryDialManagedHost(serverId, lifecycle)
      if (await this.waitForReadyOrDelay(serverId, timeoutMs, true)) return true
    }
    return this.pollUntilManagedHostReady(serverId, dialed, timeoutMs, opts.pollMs)
  }

  private async pollUntilManagedHostReady(
    serverId: string,
    dialed: boolean,
    timeoutMs: number,
    pollMs?: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    const pollSchedule = [150, 250, 400, 500, 1_000, 1_000, 2_000]
    for (let attempt = 0; Date.now() < deadline; attempt += 1) {
      if (this.readinessFor(serverId).readiness === 'ready') break
      if (attempt > 0 && await this.waitForReadyOrDelay(serverId, deadline - Date.now(), true)) break
      const state = this.managedStateOf(serverId)
      if (state === 'failed' || state === 'deleting') return false
      dialed ||= this.tryDialManagedHost(serverId, state)
      const stepMs = pollMs ?? pollSchedule[Math.min(attempt, pollSchedule.length - 1)]
      const remaining = deadline - Date.now()
      if (remaining <= 0 || await this.waitForReadyOrDelay(serverId, Math.min(stepMs, remaining))) break
    }
    const ready = this.readinessFor(serverId).readiness === 'ready'
    if (ready && this.managedStateOf(serverId) !== 'ready') void this.refreshDirectory()
    return ready
  }

  async connectNow(serverId: string, opts: { timeoutMs?: number; pollMs?: number } = {}): Promise<boolean> {
    if (this.readinessFor(serverId).readiness === 'ready') return true
    serverConnections.dialNow(serverId)
    const deadline = Date.now() + (opts.timeoutMs ?? 30_000)
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      if (await this.waitForReadyOrDelay(serverId, Math.min(opts.pollMs ?? 500, remaining))) return true
    }
    return false
  }

  async pairAgain(serverId: string, prefillUrl: string): Promise<boolean> {
    if (await serverConnections.pairAgain(serverId)) return this.connectNow(serverId)
    this.openAddServer(prefillUrl)
    return false
  }

  versionSkewNoticeFor(serverId: string): VersionSkewNotice | null {
    const capabilities = serverConnections.cachedCapabilitiesFor(serverId)
    const host = this.hostFor(serverId)
    return versionSkewNotice(host?.label ?? serverId, capabilities?.version, capabilities)
  }

  async savePairedServer(server: KnownHost, options: { copiesSettings?: boolean } = {}): Promise<KnownHost> {
    if (server.hostId) this.nearby.delete(server.hostId)
    const isKnown = !!hostCatalog.find(serverConnections.resolveId(server.hostId ?? server.id))
    const { host, listError } = await hostCatalog.pair(server)
    if (!isKnown && options.copiesSettings !== false) void this.copySettingsTo(host)
    this.justPairedServerId = host.id
    if (listError) toasts.error(`${host.label} is paired here but not yet on your host list`)
    return host
  }

  /** The host stays added when the copy fails. */
  async copySettingsTo(host: { id: string; label: string }): Promise<void> {
    const sourceId = newHostSettingsStore.sourceId
    if (!sourceId) return
    try {
      if (!await newHostSettingsStore.copyTo(host.id, sourceId, (hostId) => this.connectNow(hostId))) return
      await this.noticeCopiedSettings(host, sourceId)
    } catch (error) {
      toasts.error(`Could not copy settings to ${host.label}`, { description: error instanceof Error ? error.message : String(error) })
    }
  }

  async noticeCopiedSettings(host: { id: string; label: string }, sourceId: string): Promise<void> {
    const { noticeCopiedSettings } = await import('../../components/servers/lib/new-host-notice')
    await noticeCopiedSettings(host, sourceId, this.hostFor(sourceId)?.label ?? sourceId)
  }

  pairForRunOn(requesterId: string): void {
    this.pendingRunOnRequesterId = requesterId
  }

  consumeJustPaired(requesterId: string): string | null {
    if (!this.justPairedServerId || this.pendingRunOnRequesterId !== requesterId) return null
    const serverId = this.justPairedServerId
    this.justPairedServerId = null
    this.pendingRunOnRequesterId = null
    return serverId
  }

  openAddServer(prefillUrl = '', tab?: AddHostMode, settingsFromId?: string): void {
    this.addServerUrl = prefillUrl
    this.addServerMode = tab ?? 'address'
    this.addServerFocusedTab = tab ?? (prefillUrl ? 'address' : null)
    this.addServerOpen = true
    newHostSettingsStore.startAdd(settingsFromId)
  }

  closeAddServer(): void {
    this.addServerOpen = false
    this.addServerUrl = ''
    this.addServerMode = 'address'
    this.addServerFocusedTab = null
    requestInputFocus()
  }

  showNearby(): () => void {
    this.nearbyViews++
    this.updateAutoDiscovery()
    let released = false
    return () => {
      if (released) return
      released = true
      this.nearbyViews--
      this.updateAutoDiscovery()
    }
  }

  private get discoveryIntervalMs(): number {
    return this.nearbyViews > 0 ? NEARBY_SHOWN_DISCOVERY_MS : BACKGROUND_DISCOVERY_MS
  }

  async scanForServers(opts: { onlyIfStale?: boolean } = {}): Promise<{ newServers: number } | { error: string } | null> {
    if (this.scanInFlight || (opts.onlyIfStale && Date.now() - this.lastDiscoveryScanAt < this.discoveryIntervalMs)) return null
    this.scanInFlight = true
    this.discoveryBusy = true
    try {
      if (this.isWebClient && !serverConnections.defaultServerId()) return { newServers: 0 }
      const discoveryServerId = this.local ? LOCAL_SERVER_ID : serverConnections.defaultServerId()
      if (!discoveryServerId) return { newServers: 0 }
      const otherHostIds = this.local ? [] : serverConnections.serverIds()
        .filter((serverId) => serverId !== discoveryServerId && !this.cloudHostIds.has(serverId))
      const [own, fromHosts] = await Promise.all([
        serverConnections.apiFor(discoveryServerId).discoverServers(),
        askHostsToDiscover(otherHostIds.map((serverId) => () => serverConnections.apiFor(serverId).discoverServers())),
      ])
      const discovered = mergeDiscovered(own, fromHosts)
      hostCatalog.applyDiscovered(discovered)
      const filtered = filterUnsavedDiscoveredServers({
        discovered,
        knownHosts: this.knownHosts,
        selfHostId: this.local?.hostId
          ?? this.activeServer?.hostId,
      })
      const merged = mergeNearbyHosts(this.nearby, filtered, Date.now())
      const mergedHostIds = new Set<string>()
      for (const nearbyHost of merged) {
        const hostId = nearbyHost.server.hostId
        mergedHostIds.add(hostId)
        this.nearby.set(hostId, nearbyHost)
      }
      for (const hostId of this.nearby.keys()) {
        if (!mergedHostIds.has(hostId)) this.nearby.delete(hostId)
      }
      this.lastDiscoveryScanAt = Date.now()
      return { newServers: merged.length }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    } finally {
      this.discoveryBusy = false
      this.scanInFlight = false
    }
  }

  switchTo(serverId: string): void {
    serverConnections.choosePrimary(serverId)
    if (serverId !== LOCAL_SERVER_ID) hostCatalog.touchLastConnected(serverId)
    requestInputFocus()
  }

  private async forgetHostConnections(serverId: string): Promise<boolean> {
    const server = this.knownHosts.find((candidate) => candidate.id === serverId)
    try {
      await serverConnections.forgetHost(server?.hostId ?? serverId, server?.routes ?? [])
      return true
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : String(error))
      requestInputFocus()
      return false
    }
  }

  removeWithUndo(serverId: string): void {
    const server = this.servers.find((candidate) => candidate.id === serverId)
    if (!server || server.local || this.pendingRemovals.has(serverId)) return
    this.pendingRemovals.add(serverId)
    toasts.undo(`${server.label} removed`, () => this.pendingRemovals.delete(serverId), {
      onDismiss: () => {
        void this.remove(serverId)
          .catch((error) => toasts.error(error instanceof Error ? error.message : String(error)))
          .finally(() => this.pendingRemovals.delete(serverId))
      },
    })
    requestInputFocus()
  }

  async remove(serverId: string, options: { discardUnsent?: boolean } = {}): Promise<void> {
    if (serverId === LOCAL_SERVER_ID) return
    if (!options.discardUnsent && askBeforeDiscardingUnsent(serverId, () => void this.remove(serverId, { discardUnsent: true }))) return
    const server = this.knownHosts.find((candidate) => candidate.id === serverId)
    const fallbackId = serverId !== this.activeServerId
      ? null
      : this.local ? LOCAL_SERVER_ID : this.knownHosts.find((candidate) => candidate.id !== serverId)?.id
    if (serverId === this.activeServerId && !fallbackId) {
      toasts.error(`Pair another host before forgetting ${server?.label ?? 'this host'}`)
      requestInputFocus()
      return
    }
    if (!await this.forgetHostConnections(serverId)) return
    if (server?.uplink && !(await uplinkAccountSource()?.removeHost(server.uplink.hostId))) {
      toasts.error(`Could not remove ${server.label} from your account`)
      requestInputFocus()
      return
    }
    if (fallbackId && serverId === this.activeServerId) this.switchTo(fallbackId)
    await hostCatalog.forget(serverId)
    await this.refreshDirectory()
    serverConnections.unretain(serverId)
    serverConnections.release(serverId)
    requestInputFocus()
    void import('../apps/app-shortcut-commands').then(({ offerToRemoveHostAppShortcuts }) => offerToRemoveHostAppShortcuts(serverId, server))
    void this.scanForServers()
  }

  retry(serverId: string): void {
    serverConnections.dialNow(serverId)
    requestInputFocus()
  }

  async loadProjectIdentities(serverId: string): Promise<void> {
    if (!serverConnections.localServerId() && serverId === LOCAL_SERVER_ID) {
      this.projectIdentitiesByServer[serverId] = []
      return
    }
    try {
      this.projectIdentitiesByServer[serverId] = await serverConnections.withTemporaryConnection(
        serverId,
        () => serverConnections.projectIdentities(serverId),
      )
    } catch {
      this.projectIdentitiesByServer[serverId] = []
    }
  }

  projectIdentitiesFor(serverId: string): ProjectIdentity[] {
    return this.projectIdentitiesByServer[serverId] ?? []
  }

  hasProbedIdentities(serverId: string): boolean {
    return this.projectIdentitiesByServer[serverId] !== undefined
  }

  affinityFor(serverId: string | null | undefined): HostAffinityGlyph | null {
    if (isSolusApiId(serverId)) return null
    const host = this.hostFor(serverId)
    if (!host || host.local) return null
    return hostAffinityGlyph(host, this.readinessFor(host.id))
  }

  sameNameAddress(serverId: string): string | null {
    return sameNameHostAddresses(this.servers).get(serverId) ?? null
  }

  hostFor(serverId: string | null | undefined): ServerItem | UnknownRemoteHost | null {
    if (!serverId) return null
    const host = isSolusApiId(serverId)
      ? this.cloudConnections.find((connection) => connection.id === serverId)
      : this.servers.find((server) => server.id === serverId)
    if (host) return host
    if (serverId === LOCAL_SERVER_ID) return null
    return { id: serverId, label: 'Removed host', local: false, unknown: true }
  }

  readinessFor(serverId: string): HostReadinessState {
    void this.readinessVersion
    void this.knownHosts
    void this.workspaces
    return serverConnections.readinessFor(serverId)
  }
  diagnosticsFor(serverId: string): HostDiagnostics {
    void this.readinessVersion
    void this.knownHosts
    return serverConnections.diagnosticsFor(serverId)
  }

  checkConnection(serverId: string): void {
    void serverConnections.checkConnection(serverId)
  }

  readinessLabelFor(serverId: string): string {
    return hostReadinessCopy(this.readinessFor(serverId), '').label
  }


  private updateAutoDiscovery(): void {
    if (!this.shouldAutoDiscover()) {
      if (this.discoveryTimer) clearInterval(this.discoveryTimer)
      this.discoveryTimer = null
      return
    }
    const intervalMs = this.discoveryIntervalMs
    if (this.discoveryTimer && this.discoveryTimerMs === intervalMs) return
    if (this.discoveryTimer) clearInterval(this.discoveryTimer)
    void this.scanForServers({ onlyIfStale: true })
    this.discoveryTimerMs = intervalMs
    this.discoveryTimer = setInterval(() => {
      if (!this.shouldAutoDiscover()) {
        this.updateAutoDiscovery()
        return
      }
      void this.scanForServers({ onlyIfStale: true })
    }, intervalMs)
  }

  private shouldAutoDiscover(): boolean {
    return !document.hidden && document.hasFocus()
  }
}

export const serversStore: ServersStore = import.meta.hot
  ? (import.meta.hot.data.serversStore ??= new ServersStore())
  : new ServersStore()
