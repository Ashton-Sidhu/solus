import { subscribeAllHosts } from '@solus/client-core/host-events'
import { hosts } from '../hosts/hosts.svelte'
import { afterPaint } from '../../lib/after-paint'
import { sessionListStore } from '../workspace/session-list.store.svelte'
import { notificationHubStore } from '../notifications/notification-hub.store.svelte'
import { TransportDisconnectedError } from '@solus/client-core/ws-transport'
import type { HostReadiness } from '@solus/client-core/host-readiness'
import type { SessionSidebarStore } from '../workspace/session-sidebar.store.svelte'
import type { WorkspaceContext } from '../workspace/workspace.context.svelte'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { reconcileMachineReferences, knownHostsAreAuthoritative } from '../workspace/machine-references'
import { foldersStore } from '../projects/folders.store.svelte'
import { hasSessionStarted } from '../../lib/sessionUtils'
import type { RunLocation } from '@solus/contracts/types'
import { openFolder, runHost } from '../workspace/run-location'
import { sendOutbox } from '@solus/client-core/send-outbox'
import { PersonalSettingsHosts, personalSettingsHomeId } from '@solus/client-core/host-personal-settings'
import { newHostSettingsStore } from './new-host-settings.store.svelte'
import { policiesOn } from '../policy/work-policy.svelte'
import { agentProfileHomeHost } from '@solus/client-core/agent-profile-sync'
import { agentProfileLocalStore } from '../seats/agent-profile-local.store.svelte'
import { accountSyncStore } from '../account/account-sync.store.svelte'
import { startActivityLeaseHeartbeat } from '@solus/client-core/activity-lease'
import { startHostStallToasts } from '../connections/host-stall-toasts'
import { startHostAvailabilityPrompts } from '../connections/host-availability-prompts'
import { pairApprovalsStore } from '../connections/pair-approvals.store.svelte'
import { sharingAccessRoute } from '../../components/connections/lib/sharing-access'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import { isSolusApiId } from '@solus/contracts/uplink'
import { listedSessionTarget, sessionRecordTarget } from '../workspace/session-loader'

export function logConnectionReadError(operation: string, error: Parameters<typeof String>[0]): void {
  if (error instanceof TransportDisconnectedError) return
  console.error(`${operation} failed`, error)
}

export function refreshTheme(setSystemTheme: (isDark: boolean) => void): void {
  setSystemTheme(window.matchMedia('(prefers-color-scheme: dark)').matches)
}

export function refreshRuntime(
  session: WorkspaceContext,
  sidebarStore: SessionSidebarStore,
): void {
  void afterPaint().then(() => session.lifecycle.readRunOnAgents())
    .catch((error) => logConnectionReadError('agent list initialization', error))

  session.bootstrap.materializeTabs()
  void sidebarStore.loadPinnedSessions({ unreadOnly: true })
  void sessionListStore.load()
  void session.bootstrap.bootstrapRuntimeTabs()
    .catch((error) => logConnectionReadError('session runtime initialization', error))

}

function reconcileGoneMachines(session: WorkspaceContext): void {
  if (!knownHostsAreAuthoritative()) return
  reconcileMachineReferences(
    {
      settings: session.settings,
      unstartedRuns: () => session.unstartedSourceIds().flatMap((sourceId) => {
        const run = session.runFor(sourceId)
        return run ? [{ run, moveTo: (next: RunLocation) => session.moveRun(sourceId, next) }] : []
      }),
      startedTabs: () => session.tabOrder.flatMap((tabId) => {
        const tabSession = session.sessionFor(tabId)
        if (!tabSession || !hasSessionStarted(tabSession)) return []
        return [{
          run: tabSession.run,
          close: () => session.closeTab(tabId),
          copyHostIds: sessionListStore.hostTurnsFor(tabSession.id).entries.filter((turn) => turn.syncedTurn > 0).map((turn) => turn.serverId),
          runOn: (serverId: string) => session.runHosts.change(tabId, openFolder(tabSession.run.location, { serverId, path: '~' })),
        }]
      }),
      get defaultRunConfig() { return session.defaultRunConfig },
      projects: foldersStore,
    },
    (serverId) => serverConnections.presenceOf(serverId),
    () => serverConnections.runOnHostId() !== null,
    (serverId) => serverConnections.isLocalHostOff(serverId),
  )
}

export function initializeRuntime(
  session: WorkspaceContext,
  sidebarStore: SessionSidebarStore,
): () => void {
  const cloudTargetsFor = (apiServerId: string) => sessionListStore.cloud.listedRows()
    .filter((row) => row.homeServerId === apiServerId)
    .flatMap((row) => {
      const target = listedSessionTarget(row)
      return target ? [target] : []
    })
  const warmCloudForApi = (apiServerId: string) => {
    const targets = cloudTargetsFor(apiServerId)
    if (!targets.length) return
    void session.sessionLoader.hydrateMemory(targets, 16)
    void session.sessionLoader.warm(targets)
  }
  const stopOpenSessions = sessionListStore.followOpenSessions((serverId) => session.tabOrder.flatMap((tabId) => {
    const tabSession = session.sessionFor(tabId)
    return tabSession && hasSessionStarted(tabSession) && serverConnections.resolveId(runHost(tabSession.run) ?? '') === serverId ? [tabSession.id] : []
  }))
  for (const cached of sessionListStore.cachedHosts()) {
    if (isSolusApiId(cached.serverId)) warmCloudForApi(cached.serverId)
    else void session.sessionLoader.hydrateMemory(cached.records.map((record) => sessionRecordTarget(cached.serverId, record)))
  }
  const stopHistoryWarm = sessionListStore.onRecordsRead((serverId, records) => {
    if (isSolusApiId(serverId)) {
      warmCloudForApi(serverId)
      return
    }
    const targets = records.map((record) => sessionRecordTarget(serverId, record))
    void session.sessionLoader.hydrateMemory(targets)
    void session.sessionLoader.warm(targets)
  })
  refreshRuntime(session, sidebarStore)
  reconcileGoneMachines(session)
  let knownHostsKey = ''
  const stopCatalog = hostCatalog.onChange(() => {
    sessionListStore.readChangedSources()
    if (!knownHostsAreAuthoritative()) return
    const key = hostCatalog.hosts().map((host) => host.id).join('\n')
    if (key === knownHostsKey) return
    knownHostsKey = key
    reconcileGoneMachines(session)
    if (session.activeTabId) session.bootstrap.prioritizeTabHydration(session.activeTabId)
  })
  const stopProviderInstances = subscribeAllHosts('provider-instances.changed', (serverId) => {
    session.lifecycle.forgetPluginCommands(serverId)
    if (hosts.runOn?.id === serverId) void session.lifecycle.refreshAgentAvailability().catch((error) => logConnectionReadError('provider settings refresh', error))
  })
  const stopSeats = subscribeAllHosts('host.seatChanged', (serverId) => {
    if (hosts.runOn?.id === serverId) void session.lifecycle.refreshAgentAvailability().catch((error) => logConnectionReadError('seat refresh', error))
  })
  const stopConnections = serverConnections.onConnectionCreated((connection) => {
    if (connection.presence === 'gone') {
      session.sessionLoader.cancel(connection.serverId)
      sessionHistoryCache.forgetHost(connection.serverId)
      sessionListStore.forgetHost(connection.serverId)
      reconcileGoneMachines(session)
      return
    }
    void sidebarStore.loadPinnedSessions({ serverIds: [connection.serverId], unreadOnly: true })
    void sessionListStore.loadConnected(connection.serverId)
  })

  const personal = session.settings.personal
  hostCatalog.setFoundHostAnswers({ ...personal.values.foundHostAnswers })
  const stopFoundHostAnswers = personal.onChange(() => hostCatalog.setFoundHostAnswers({ ...personal.values.foundHostAnswers }))
  const homeHostId = () => personalSettingsHomeId({ deviceHostId: serverConnections.deviceHostId(), defaultServerId: serverConnections.defaultServerId() })
  const shownHostId = () => personal.settingsHostId ?? homeHostId()
  const personalHosts = new PersonalSettingsHosts({
    readyHosts: () => serverConnections.serverIds()
      .filter((serverId) => serverConnections.readinessFor(serverId).readiness === 'ready')
      .map((serverId) => ({ hostId: serverId, api: serverConnections.apiFor(serverId) })),
    homeHostId: shownHostId,
    isSignedIn: () => personal.isSignedIn,
    document: () => personal.storedDocument,
    adoptHostCopy: (settings) => personal.adoptHostCopy(settings),
    storage: localStorage,
  })
  const profile = agentProfileLocalStore
  const isReady = (serverId: string) => serverConnections.readinessFor(serverId).readiness === 'ready'
  const profileHome = agentProfileHomeHost({
    homeHostId: () => profile.isSignedIn ? null : homeHostId(),
    apiFor: (serverId) => isReady(serverId) ? serverConnections.apiFor(serverId) : null,
    document: () => profile.storedEntries,
    adopt: (entries) => profile.adoptHostCopy(entries),
    storage: localStorage,
  })
  const stopProfileChanges = profile.onLocalChange((change) => { if (!profile.isSignedIn) profileHome.recordLocalChange(change) })
  const refreshPersonalHosts = () => {
    personalHosts.refresh()
    profileHome.refresh()
    personal.homeHostId = personalHosts.homeHostId
  }
  const stopPersonalHosts = serverConnections.onReadinessChange(refreshPersonalHosts)
  const stopPersonalPrimary = serverConnections.onPrimaryChange(refreshPersonalHosts)
  const stopSettingsHost = personal.onSettingsHostChange(refreshPersonalHosts)
  const stopNewHostSettings = newHostSettingsStore.start({
    isSignedIn: () => personal.isSignedIn,
    defaultHostId: homeHostId,
    guard: (hostId) => ({ mayWriteHostConfig: hosts.get(hostId).me.may('host.admin'), policies: policiesOn(hostId) }),
  })
  const stopPersonalChanges = personal.onChange((change, origin) => {
    if (origin !== 'local' || personal.isSignedIn) return
    personalHosts.recordLocalChange(change)
  })
  const stopPersonalAccount = accountSyncStore.onSettingsCopyChanged(() => {
    session.sessionLoader.stop()
    sessionHistoryCache.clearMemory()
    sessionListStore.clearCache()
    sidebarStore.clearCachedPins()
    personalHosts.accountChanged()
    profileHome.forget()
    profileHome.refresh()
    personal.homeHostId = personalHosts.homeHostId
  })
  const stopPersonalHostEvents = subscribeAllHosts('personalDocument.changed', (serverId, payload) => {
    if (payload.kind === 'settings') personalHosts.hostChanged(serverId)
    else if (payload.kind === 'agent-profile') profileHome.hostChanged(serverId)
  })
  refreshPersonalHosts()

  const stopReadiness = serverConnections.onReadinessChange((serverId, readiness) => {
    if (readiness !== 'ready') return
    void sendOutbox.drain(serverId, (record) => session.dispatch.redeliverOutboxPrompt(serverId, record))
    void sessionListStore.sendQueued(serverId)
    void session.lifecycle.readRunOnAgents()
      .catch((error) => logConnectionReadError('agent list initialization', error))
    session.drafts.rereadStartTargets(serverId)
    reconcileGoneMachines(session)
    session.loadShownConversations()
    session.runHosts.hostReady(serverId)
    if (isSolusApiId(serverId)) {
      warmCloudForApi(serverId)
    } else {
      const knownRecords = sessionListStore.recordsForHost(serverId)
      if (knownRecords.length > 0) {
        void session.sessionLoader.warm(knownRecords.map((record) => sessionRecordTarget(serverId, record)))
      }
    }
  })

  const stopUnreadRose = notificationHubStore.onUnreadRose((serverId) => { void sessionListStore.loadConnected(serverId) })

  const stopStallToasts = startHostStallToasts()
  const stopAvailabilityPrompts = startHostAvailabilityPrompts({
    answer: (hostId, answer) => { session.settings.setPersonal('foundHostAnswers', { ...personal.values.foundHostAnswers, [hostId]: answer }) },
  })

  const stopPairApprovals = pairApprovalsStore.start({
    openReview: (serverId) => session.router.navigate(sharingAccessRoute(serverId), { replace: false }),
    alertChannels: () => session.settings.notifications.channels,
  })

  startActivityLeaseHeartbeat()
  return () => {
    session.sessionLoader.stop()
    stopHistoryWarm()
    stopOpenSessions()
    stopCatalog()
    stopProviderInstances()
    stopSeats()
    stopConnections()
    stopPersonalHosts()
    stopPersonalPrimary()
    stopSettingsHost()
    stopNewHostSettings()
    stopPersonalChanges()
    stopFoundHostAnswers()
    stopPersonalAccount()
    stopPersonalHostEvents()
    stopProfileChanges()
    stopReadiness()
    stopUnreadRose()
    stopStallToasts()
    stopAvailabilityPrompts()
    stopPairApprovals()
  }
}

export function createReconnectDetector(
  initialReadiness: HostReadiness,
): (readiness: HostReadiness) => boolean {
  let previousReadiness = initialReadiness
  let hasObservedReady = initialReadiness === 'ready'

  return (readiness) => {
    const reconnected =
      readiness === 'ready' && previousReadiness !== 'ready' && hasObservedReady
    previousReadiness = readiness
    if (readiness === 'ready') hasObservedReady = true
    return reconnected
  }
}
