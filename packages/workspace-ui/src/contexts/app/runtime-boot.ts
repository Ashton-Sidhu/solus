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
import { projectsStore } from '../projects/projects.store.svelte'
import { hasSessionStarted } from '../../lib/sessionUtils'
import type { RunLocation } from '@solus/contracts/types'
import { openFolder } from '../workspace/run-location'
import { sendOutbox } from '@solus/client-core/send-outbox'
import { PersonalSettingsHosts, personalSettingsHomeId } from '@solus/client-core/host-personal-settings'
import { settingsSyncStore } from './settings-sync.store.svelte'
import { agentProfileHomeHost } from '@solus/client-core/agent-profile-sync'
import { agentProfileLocalStore } from '../seats/agent-profile-local.store.svelte'
import { cloudAgentSeatsStore, usesCloudAgentSeats } from '../seats/cloud-agent-seats.store.svelte'
import { cloudSeatsAhead } from '../seats/seat-need'
import { accountSyncStore } from '../account/account-sync.store.svelte'
import { startActivityLeaseHeartbeat } from '@solus/client-core/activity-lease'
import { startHostStallToasts } from '../connections/host-stall-toasts'
import { pairApprovalsStore } from '../connections/pair-approvals.store.svelte'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import { byRecentActivity, createSessionHistoryWarmer } from '../workspace/session-history-warming'

/** Ignore expected connection gaps while still surfacing unrelated read failures. */
export function logConnectionReadError(operation: string, error: Parameters<typeof String>[0]): void {
  if (error instanceof TransportDisconnectedError) return
  console.error(`${operation} failed`, error)
}

/** Refresh theme from the client device. Theme is client state, not host state. */
export function refreshTheme(setSystemTheme: (isDark: boolean) => void): void {
  setSystemTheme(window.matchMedia('(prefers-color-scheme: dark)').matches)
}

/** Refresh host metadata and persisted conversations independently. Transcript
 * restore must not wait for the broader start() payload: a slow or failed host
 * metadata read must not leave a materialized session looking empty. */
export function refreshRuntime(
  session: WorkspaceContext,
  sidebarStore: SessionSidebarStore,
): void {
  void afterPaint().then(() => session.lifecycle.readRunOnAgents())
    .catch((error) => logConnectionReadError('agent list initialization', error))

  void session.bootstrap.bootstrapRuntimeTabs()
    .then(() => {
      // A host whose connection came up during the restore read its pins already.
      void sidebarStore.loadPinnedSessions({ unreadOnly: true })
      void sessionListStore.load()
    })
    .catch((error) => logConnectionReadError('session runtime initialization', error))

}

/**
 * Clear references to machines that are gone (`reconcileMachineReferences`),
 * only once the known hosts are authoritative: the host list and the directory
 * both answered.
 */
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
          // The host's checkout is not known here; the run host names it once it is current.
          runOn: (serverId: string) => session.runHosts.change(tabId, openFolder(tabSession.run.location, { serverId, path: '~' })),
        }]
      }),
      get defaultRunConfig() { return session.defaultRunConfig },
      projects: projectsStore,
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
  const historyWarmer = createSessionHistoryWarmer(session)
  const stopHistoryWarm = sessionListStore.onRecordsRead((serverId, records) => {
    void historyWarmer.warm(serverId, byRecentActivity(records))
  })
  refreshRuntime(session, sidebarStore)
  // Restored tabs and drafts may name a machine a previous load saw deleted.
  reconcileGoneMachines(session)
  // The known hosts changed: a host the list or the directory named now, or dropped.
  let knownHostsKey = ''
  const stopCatalog = hostCatalog.onChange(() => {
    // The directory can change whether an organization saves its sessions in Solus Cloud: its rows then move to their new source.
    sessionListStore.readChangedSources()
    if (!knownHostsAreAuthoritative()) return
    const key = hostCatalog.hosts().map((host) => host.id).join('\n')
    if (key === knownHostsKey) return
    knownHostsKey = key
    reconcileGoneMachines(session)
    // A tab on a host that was missing before the list and the directory answered
    // waited; the open one restores now, the rest when they are selected.
    if (session.activeTabId) session.bootstrap.prioritizeTabHydration(session.activeTabId)
  })
  // Pins federate across hosts, so a host that connects after boot has to
  // contribute its own rows too — not only the hosts present at bootstrap.
  const stopProviderInstances = subscribeAllHosts('provider-instances.changed', (serverId) => {
    if (hosts.runOn?.id === serverId) void session.lifecycle.refreshAgentAvailability().catch((error) => logConnectionReadError('provider settings refresh', error))
  })
  // On a host with seats, an agent is available once this person connects it: the
  // default agent and the composers that have begun nothing follow.
  const stopSeats = subscribeAllHosts('host.seatChanged', (serverId) => {
    if (hosts.runOn?.id === serverId) void session.lifecycle.refreshAgentAvailability().catch((error) => logConnectionReadError('seat refresh', error))
  })
  // A cloud machine's seats are the account's: one connected on the account's
  // Connections page reaches the machine by a sync, so the machine is asked again.
  const stopCloudSeats = cloudAgentSeatsStore.onRead((seats) => {
    const host = hosts.runOn
    const agents = host?.machineInfo?.agents
    if (!host || !agents || !usesCloudAgentSeats(host.id) || !cloudSeatsAhead(agents, seats)) return
    void session.lifecycle.refreshAgentAvailability().catch((error) => logConnectionReadError('seat refresh', error))
  })
  const stopConnections = serverConnections.onConnectionCreated((connection) => {
    // A forgotten host is released to a gone connection: its tabs and rows leave with it.
    if (connection.presence === 'gone') {
      historyWarmer.cancel(connection.serverId)
      sessionHistoryCache.forgetHost(connection.serverId)
      sessionListStore.forgetHost(connection.serverId)
      reconcileGoneMachines(session)
      return
    }
    void sidebarStore.loadPinnedSessions({ serverIds: [connection.serverId], unreadOnly: true })
    void sessionListStore.loadConnected(connection.serverId)
  })

  // A person's settings on their hosts (docs/plans/personal-settings-source.md): signed out, the
  // home host is their source; signed in, every host takes the account's copy.
  const personal = session.settings.personal
  const homeHostId = () => personalSettingsHomeId({ deviceHostId: serverConnections.deviceHostId(), defaultServerId: serverConnections.defaultServerId() })
  // While Settings is open, the copy on screen is the settings host's (docs/plans/settings-sync-hosts.md decision 7).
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
  // The agent profile list follows the same rule (ADR 0007 decision 6); signed in, its hosts pull it (`agentProfileStore`).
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
  // Signed out, a change on a synced host goes to the person's other synced hosts (docs/plans/settings-sync-hosts.md).
  const stopSettingsSync = settingsSyncStore.start({ isSignedIn: () => personal.isSignedIn, homeHostId, mayWriteHostConfig: (hostId) => hosts.get(hostId).me.may('host.admin') })
  const stopPersonalChanges = personal.onChange((change, origin) => {
    // Signed in, the person's own change goes to the account (`accountSyncStore`), and the hosts follow it.
    if (origin !== 'local' || personal.isSignedIn) return
    personalHosts.recordLocalChange(change)
    settingsSyncStore.personalChanged(personalHosts.homeHostId, change)
  })
  const stopPersonalAccount = accountSyncStore.onSettingsCopyChanged(() => {
    historyWarmer.stop()
    sessionHistoryCache.clearMemory()
    personalHosts.accountChanged()
    profileHome.forget()
    profileHome.refresh()
    personal.homeHostId = personalHosts.homeHostId
    settingsSyncStore.refresh()
  })
  const stopPersonalHostEvents = subscribeAllHosts('personalDocument.changed', (serverId, payload) => {
    // The Sync settings switch is `settingsSyncStore`'s.
    if (payload.kind === 'settings') personalHosts.hostChanged(serverId)
    else if (payload.kind === 'agent-profile') profileHome.hostChanged(serverId)
  })
  refreshPersonalHosts()

  // The durable send outbox drains when a host's supervisor reports live:
  // queued work survives a dead host and delivers on the next session.
  const stopReadiness = serverConnections.onReadinessChange((serverId, readiness) => {
    if (readiness !== 'ready') return
    void sendOutbox.drain(serverId, (record) => session.dispatch.redeliverOutboxPrompt(serverId, record))
    // A window that booted with no machine (the account origin) reads the
    // agents once one connects; a no-op while the Run on host is unchanged.
    void session.lifecycle.readRunOnAgents()
      .catch((error) => logConnectionReadError('agent list initialization', error))
    // A draft's checkout read while this host was away could not answer.
    session.drafts.rereadStartTargets(serverId)
    // Work left on a gone machine while there was nowhere to move it moves now.
    reconcileGoneMachines(session)
    // A shown conversation whose transcript read failed while its host was away
    // reads again now (docs/plans/host-readiness.md); a loaded one is left as it is.
    session.loadShownConversations()
    // A session opened from the cloud on this host shows its conversation once this host has it.
    session.runHosts.hostReady(serverId)
  })

  // A new notice can be a session shared with the reader: the list reads again,
  // and its new share brings the row and the toast (docs/plans/shared-with-you.md §5).
  const stopUnreadRose = notificationHubStore.onUnreadRose(() => { void sessionListStore.load() })

  // A host that dropped because it froze says so when it comes back.
  const stopStallToasts = startHostStallToasts()

  // A machine that asks to pair with a host this client owns says so (docs/plans/add-machine-card.md).
  const stopPairApprovals = pairApprovalsStore.start()

  // Hosts skip watch-fired freshness work while no client is foregrounded.
  startActivityLeaseHeartbeat()
  return () => {
    historyWarmer.stop()
    stopHistoryWarm()
    stopCatalog()
    stopProviderInstances()
    stopSeats()
    stopCloudSeats()
    stopConnections()
    stopPersonalHosts()
    stopPersonalPrimary()
    stopSettingsHost()
    stopSettingsSync()
    stopPersonalChanges()
    stopPersonalAccount()
    stopPersonalHostEvents()
    stopProfileChanges()
    stopReadiness()
    stopUnreadRose()
    stopStallToasts()
    stopPairApprovals()
  }
}

/** Detect reconnect edges after the first ready state has been observed. */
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
