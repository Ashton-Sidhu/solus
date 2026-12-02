import { MobileSessionCache } from "../features/threads/session-cache"
import { z } from 'zod'
import { SendOutbox } from '@solus/client-core/send-outbox'
import { pairServer, requestPairApproval, urlHost, type PairServerResult } from '@solus/client-core/pairing'
import { askHostsToDiscover, mergeDiscovered } from '@solus/client-core/discovery-through-hosts'
import type { WsTransportOptions } from '@solus/client-core/ws-transport'
import { agentIdSchema, replaceModelProfiles, type DiscoveredServer } from '@solus/contracts/types'
import { toBase64Url } from '@solus/contracts/host-identity'
import type { HostApi } from '@solus/client-core/host-api'
import type { AddressReader } from '@solus/client-core/host-connection-check'
import type { DocumentSyncEnvironment } from '@solus/client-core/document-sync'
import type { BrowserAuthorizer, OAuthSessionDeps } from '@solus/client-core/oauth-session'
import { DEFAULT_CLOUD_ORIGIN } from '@solus/contracts/cloud-address'
import { AccountSession } from '../features/account/account-session'
import { conversationOutboxPrefix, type ConversationTarget } from '../features/conversation/conversation-controller'
import type { AttachmentIo } from '../features/conversation/lib/attachments'
import { ConversationStore } from '../features/conversation/conversation-store'
import type { RunSettings } from '../features/conversation/lib/ipc-context'
import type { SessionDirectoryPage } from '@solus/contracts/host-api'
import { WorkspaceRequestError } from '@solus/contracts/solus-api/client'
import { HostConnections, type HostConnection, type HostTransport } from '../features/hosts/host-connections'
import { KeyboardCommands } from '../features/keyboard/keyboard-commands'
import { HostRegistry } from '../features/hosts/host-registry'
import type { PairOutcome } from '@solus/client-core/host-catalog'
import { previewHost, type HostPreview, type PreviewResult } from '../features/hosts/lib/pair-input'
import { ThreadDirectory, type PresumedHost } from '../features/threads/thread-directory'
import { HistoryPrefetch } from '../features/threads/history-prefetch'
import { noteSessionPress } from '../features/conversation/lib/open-timing'
import { SessionRunHosts } from '../features/threads/session-run-hosts'
import { CloudSessions } from '../features/threads/cloud-sessions'
import { CloudHistory } from '../features/threads/cloud-history'
import { ThreadListState } from '../features/threads/thread-list-state'
import { SessionShells, shellHostThreads, type SessionShellStore } from '../features/threads/session-shell'
import { NativeNotificationHub } from '../features/notifications/notification-hub'
import { DiffFilterPreference } from '../features/review/diff-filter-preference'
import { AppearancePreference, type AppearanceMode } from '../features/settings/appearance'
import { HostSettings } from '../features/settings/host-settings'
import { HostCloudLink } from '../features/settings/host-cloud-link'
import { ForwardedHosts } from '../features/hosts/forwarded-hosts'
import { HostReach } from '../features/hosts/host-reach'
import { canReadPairings } from '@solus/client-core/paired-hosts'
import { Codebases } from '../features/codebases/codebases'
import { NativeDevices } from '../features/devices/native-devices'
import { NativeBrowser } from '../features/browser/native-browser'
import { HostAccess } from '../features/settings/host-access'
import { PairApprovals } from '../features/settings/pair-approvals'
import { AppSignIns, hostForInstallation } from '../features/settings/app-sign-in'
import { continuedKey } from '../features/conversation/lib/session-continuation'
import { LiveActivityPreference } from '../features/live-activity/live-activity-preference'
import { PersonalSettingsStore } from '../features/settings/personal-settings'
import { answerAgentPersonalRequests } from '@solus/client-core/agent-personal-requests'
import { followPersonalDocumentHosts } from '../features/settings/personal-document-hosts'
import { SettingsSync } from '../features/settings/settings-sync'
import { AgentProfileLocalStore } from '../features/settings/agent-profile-local'
import { AccountSync, alwaysOnlineEnvironment, timerClock, type ReachableHost } from '../features/account/account-sync'
import { PullRequestDirectory } from '../features/prs/pull-request-directory'
import { PullRequestDiffs } from '../features/prs/pull-request-diffs'
import { PullRequestGuides } from '../features/prs/pull-request-guides'
import { PullRequestReviewDrafts } from '../features/prs/pull-request-review-drafts'
import { PullRequestActions } from '../features/prs/pull-request-actions'
import { memoryOfflineCacheDatabase, OfflineCache, type OfflineCacheDatabase } from '@solus/client-core/offline-cache'
import { rememberNewThreadTarget } from '../features/threads/new-thread-targets'
import { ProjectFiles } from '../features/files/project-files'
import { MobilePersonHistory } from '../features/history/person-history'
import { removeKeysWithPrefix, type KeyValueStore, type SecretStore } from '../platform/ports'

/**
 * The native client's composition root: one registry, one connection owner,
 * one account, and the conversations open on this device. The Expo adapters
 * are passed in, so the same object runs under test.
 */

export interface PlatformAdapters {
  isIOS?: boolean
  storage: KeyValueStore
  secrets: SecretStore
  fetch: typeof fetch
  readAddress?: AddressReader
  preferSavedRouteOrder?: boolean
  /** A GET that keeps the system's error text, for the add-host check; `fetch` when absent. */
  nativeGet?: typeof fetch
  createTransport(options: WsTransportOptions): HostTransport
  openBrowser(url: string): Promise<void>
  /** What this device calls itself to a host and to the account, e.g. "Ada's iPhone". */
  deviceLabel: string
  uuid(): string
  /** Reads and uploads picked files for attachments. */
  attachmentIo?: AttachmentIo
  /** The Solus Cloud address of this build; the hosted one when absent. The person's own choice on this device comes first. */
  cloudOrigin?: string
  /** The system browser step of the account sign-in (ADR 0001 §2.2 rule 1). */
  accountAuthorizer?: BrowserAuthorizer
  /** Random bytes and SHA-256 for the sign-in where the runtime has no Web Crypto (Hermes). */
  accountCrypto?: Pick<OAuthSessionDeps, 'randomBytes' | 'sha256'>
  /** Puts this device's light or dark choice into effect for the whole app. */
  applyAppearance?(mode: AppearanceMode): void
  /** Network and app activity for settings sync; absent means always online and in front. */
  settingsSyncEnvironment?: DocumentSyncEnvironment
  /** This build's version, as About shows it. */
  appVersion?: string
  /** Finds Solus hosts on this device's local network; absent where the build cannot scan. */
  scanLocalNetwork?(): Promise<DiscoveredServer[]>
  /** Where the offline cache is kept; absent keeps it in memory for this app run. */
  offlineCache?: OfflineCacheDatabase
  /** Where each host's session shell is kept (T3's `client_cache`, kind `shell`); absent keeps none. */
  sessionShellStore?: SessionShellStore
  waitForSessionShellWrite?(): Promise<void> | undefined
}

/** Where the person was, restored on a returning launch once access is known. */
export interface LastRoute {
  hostId: string
  projectPath: string
  record?: ConversationTarget['record']
}

const LAST_ROUTE_KEY = 'solus.mobile.lastRoute'
/** The account scope and the hosts of the last start: the next start shows their saved lists before the account and the hosts are read. */
const LAST_SESSION_LIST_KEY = 'solus.mobile.lastSessionList'
/** How long a host's prefetch waits after its list loads (`warmHistory`). */
export const WARM_DELAY_MS = 2_000
const lastSessionListSchema = z.object({
  scope: z.string(),
  hosts: z.array(z.object({ id: z.string().min(1), installationId: z.string().min(1), identityKey: z.string().optional() })),
})
/** How long a start waits for the host list and the directory before it chooses the first screen. */
const HOST_READ_WAIT_MS = 4_000
const draftKey = (hostId: string, conversationKey: string) => `solus.mobile.draft.${hostId}/${conversationKey}`

const lastRouteSchema = z.object({
  hostId: z.string().min(1),
  projectPath: z.string(),
  record: z.object({
    sessionId: z.string().min(1),
    provider: agentIdSchema,
    projectPath: z.string(),
    cwd: z.string().nullable(),
    model: z.string().nullable(),
    reasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode']).nullable(),
    title: z.string().nullable(),
    customTitle: z.string().nullable(),
    // A session in a task folder names its project and its codebase only here (docs/plans/codebases.md §7).
    projectRoot: z.string().nullable().optional(),
    codebaseId: z.string().nullable().optional(),
    size: z.number().nonnegative().optional(),
  }).optional(),
})

export class SolusApp {
  private directoryOpens = new WeakMap<HostConnection, {
    scope: string
    generation: number
    reader: 'sessions' | 'codebases'
    page: Promise<SessionDirectoryPage | null>
  }>()

  /** The directory and codebase subscriptions share the opening read of this connection. */
  openingDirectory(hostId: string, reader: 'sessions' | 'codebases'): Promise<SessionDirectoryPage | null> | undefined {
    const connection = this.connections.connection(hostId)
    if (!connection || !this.connections.may(hostId, 'host.use')) return
    const scope = this.sessionCache.scope()
    const generation = connection.state.sessionGeneration
    const held = this.directoryOpens.get(connection)
    if (held?.scope === scope && held.generation === generation && held.reader !== reader) {
      this.directoryOpens.delete(connection)
      return held.page
    }
    const capabilities = connection.facts.value('capabilities')
    if (capabilities && !capabilities.sessionDirectoryOpen) return
    const page = connection.api.sessionDirectoryOpen().then(result => {
      if ('error' in result) {
        const { status, code, message, retryAfter } = result.error
        throw new WorkspaceRequestError(status, code, message, retryAfter)
      }
      return result
    }, error => {
      // Hosts older than this RPC still support the individual directory reads.
      if (error instanceof Error && /unknown method|no handler for/i.test(error.message)) return null
      throw error
    })
    this.directoryOpens.set(connection, { scope, generation, reader, page })
    return page
  }

  readonly registry: HostRegistry
  readonly connections: HostConnections
  readonly account: AccountSession
  /** Every session on every host, as T3 Code's home list reads it. */
  readonly sessionCache: MobileSessionCache
  private sessionCacheScope: string | undefined
  /** The scope of the last start, used until the account is read; null when there is none or the account is read. */
  private presumedScope: string | null = null
  private lastSessionList: string | null = null
  /** True once `load` read the account: only then is its scope kept for the next start. */
  private accountRead = false
  readonly threads: ThreadDirectory
  /** The session list of each host that has the `sessionShell` capability: T3's shell model (docs/plans/mobile-session-shell.md §6). */
  readonly shells: SessionShells
  /** The hosts whose live shell warmed their top rows on the current connection, by server session. */
  private readonly warmedShells = new Map<string, number>()
  /** Each host's prefetch waits until the list it follows has painted. */
  private readonly warmTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** The first history pages read before a session opens: on a press on its row, and for the top rows when a host's list loads. */
  readonly historyPrefetch: HistoryPrefetch
  /** What each host holds of each session, and where the next turn syncs from (docs/plans/portable-sessions.md §10). */
  readonly runHosts: SessionRunHosts
  /** What the cloud knows of this person's sessions, from the Solus API (docs/plans/portable-sessions-cloud.md §5.5). */
  readonly cloudSessions: CloudSessions
  /** A session's read-only copy from Solus Cloud, and its turn diffs, while no host that holds it is online (Phase 5B). */
  readonly cloudHistory: CloudHistory
  /** Each host's shelf (settled, snoozed), live status, and PR links, as T3 Code's list shows them. */
  readonly threadList: ThreadListState
  /** Whether this device shows agent work in a system activity card. */
  readonly liveActivity: LiveActivityPreference
  readonly outbox: SendOutbox
  /** Notifications addressed to the person, from every host this device knows (plan 015). */
  readonly notifications: NativeNotificationHub
  /** Hardware keyboard commands the mounted screens handle. */
  readonly keyboard = new KeyboardCommands()
  /** The person's own settings: one local profile per account (plans/018). */
  readonly personal: PersonalSettingsStore
  /** The person's agent profile on this device: one local copy per account (plans/020). */
  readonly agentProfile: AgentProfileLocalStore
  /** The account's sync of both, signed in, and the profile's copy on each host (plans/018 decision 9). */
  readonly accountSync: AccountSync
  /** The personal light or dark choice, as this device applies it. */
  readonly appearance: AppearancePreference
  /** Each host's own, host-owned settings. */
  readonly hostSettings: HostSettings
  /** Signed out: the Sync settings switch of each host, and the copy and spread of the server settings. */
  readonly settingsSync: SettingsSync
  /** Each host's link to the person's Solus Cloud account. */
  readonly hostCloudLink: HostCloudLink
  /** The SSH forwards each connected host holds (docs/plans/host-routes.md D7). */
  readonly forwardedHosts: ForwardedHosts
  /** How each host is reached and who reaches it. */
  readonly hostAccess: HostAccess
  /** The machines each host this phone owns reaches (docs/plans/host-reach.md). */
  readonly hostReach: HostReach
  /** The open approval requests of the hosts this phone may decide them on (docs/plans/add-machine-card.md). */
  readonly pairApprovals: PairApprovals
  /** The outside app sign-in that the person approves on the phone (plans/035 §0.5). */
  readonly appSignIns: AppSignIns
  /** The codebases of the hosts of this phone (docs/plans/codebases.md §10). */
  readonly codebases: Codebases
  readonly devices: NativeDevices
  /** Each host's browser pages and their streamed frames. */
  readonly browser: NativeBrowser
  /** The device copy of pull request data, for offline reading, and the review drafts. */
  readonly offlineCache: OfflineCache
  readonly pullRequests: PullRequestDirectory
  readonly diffFilter: DiffFilterPreference
  readonly pullRequestDiffs: PullRequestDiffs
  readonly pullRequestGuides: PullRequestGuides
  readonly reviewDrafts: PullRequestReviewDrafts
  readonly pullRequestActions: PullRequestActions
  readonly files: ProjectFiles
  /** When the person last opened each work, app, file, and image, from their home (docs/plans/person-state.md). */
  readonly history: MobilePersonHistory
  private readonly readers = new Map<ConversationStore, number>()
  private readonly recent = new Map<ConversationStore, () => void>()
  private readonly conversations = new Map<string, ConversationStore>()
  /** Finished continuations a conversation already followed (`continuedKey`). */
  private readonly followedContinuations = new Set<string>()
  /** Each host's model list, read once per host per app run. */
  private readonly modelProfiles = new Map<string, Promise<void>>()

  constructor(readonly platform: PlatformAdapters) {
    const { storage, secrets } = platform
    // The account reads the directory for the catalog; it is made next, and read only later.
    this.registry = new HostRegistry(storage, secrets, () => this.account)
    this.account = new AccountSession({
      cloudOrigin: platform.cloudOrigin ?? DEFAULT_CLOUD_ORIGIN,
      registry: this.registry,
      secrets,
      storage,
      fetch: platform.fetch,
      now: () => Date.now(),
      authorizer: platform.accountAuthorizer,
      crypto: platform.accountCrypto,
      scanLocalNetwork: platform.scanLocalNetwork,
    })
    this.connections = new HostConnections({
      registry: this.registry,
      preferSavedRouteOrder: platform.preferSavedRouteOrder,
      createTransport: (options) => {
        const transport = platform.createTransport(options)
        // An agent on this host reads and changes the person's settings and agent profile through this phone (docs/settings.md).
        answerAgentPersonalRequests(transport, {
          settings: () => this.personal.current(),
          applySettings: (patch) => this.personal.set(patch) === 'saved',
          profile: () => this.agentProfile.entries(),
          applyProfile: (change) => {
            const entries = Object.values(change.set)
            if (entries.length > 0 && this.agentProfile.setEntry(entries) !== 'saved') return false
            this.agentProfile.removeKeys(change.reset)
            return true
          },
        })
        return transport
      },
      hostAccessToken: (host, options) => this.account.hostAccessToken(host, options),
      isSignedOut: () => this.account.isSignedOut(),
      dialOrganizationId: (host) => this.account.dialOrganizationId(host),
      organizationId: () => this.account.organizationId,
      solusApiRoutes: (organizationId) => this.account.solusApiRoutes(organizationId),
      solusApiAccessToken: (options) => this.account.solusApiAccessToken(options),
      fetch: platform.fetch,
      clientVersion: platform.appVersion ?? 'unknown',
      readAddress: platform.readAddress,
      healthNonce: platform.accountCrypto?.randomBytes ? () => toBase64Url(platform.accountCrypto!.randomBytes!(16)) : undefined,
    })
    this.cloudSessions = new CloudSessions({
      // The cloud names a host by its account host id (`uplink.hostId`), not by the id this phone keeps it under.
      savedHostFor: (accountHostId) => this.registry.hosts().find((host) => host.uplink?.hostId === accountHostId)?.id ?? null,
      isReady: (hostId) => this.connections.state(hostId)?.readiness === 'ready',
      hostIds: () => this.registry.hosts().map((host) => host.id),
      savesSessionsToCloud: (organizationId) => this.account.savesSessionsToCloud(organizationId),
    })
    // The directory says whether an organization saves its sessions to Solus Cloud: a new answer changes what the cloud lists.
    this.registry.changes.subscribe(() => this.cloudSessions.followSessionSource())
    this.cloudHistory = new CloudHistory(this.cloudSessions)
    // A host that connects or drops changes which cloud rows show and who runs a turn.
    this.connections.changes.subscribe(() => { if (this.cloudSessions.recordCount > 0) this.cloudSessions.changes.notify() })
    this.runHosts = new SessionRunHosts({
      readyConnection: (hostId) => this.connections.readyConnections().find((connection) => connection.hostId === hostId) ?? null,
      cloudHeadFor: this.cloudSessions.headFor,
    })
    this.offlineCache = new OfflineCache(platform.offlineCache ?? memoryOfflineCacheDatabase())
    this.sessionCache = new MobileSessionCache(this.offlineCache, () => this.presumedScope ?? JSON.stringify([this.account.syncAccount, this.account.organizationId]))
    this.shells = new SessionShells({
      store: platform.sessionShellStore,
      waitForWrite: platform.waitForSessionShellWrite,
      scope: () => this.sessionCache.scope(),
      connectionFor: (hostId) => this.connections.connection(hostId),
    })
    this.threads = new ThreadDirectory(this.registry, (hostId) => this.connections.connection(hostId), this.runHosts, this.cloudSessions, (hostId) => this.threadList.loadPins(hostId), this.sessionCache, (hostId, path) => this.codebases.isContainerRoot(hostId, path), (hostId, pins) => this.threadList.restorePins(hostId, pins), {
      restore: async (hostId) => {
        const snapshot = await this.shells.restore(hostId, this.registry.host(hostId)?.label)
        if (!snapshot) return null
        // The saved facts (pins, attention) paint with the saved rows, not after the host answers.
        this.threadList.receiveShell(hostId, snapshot.rows, false)
        return shellHostThreads(hostId, this.shellLabel(hostId), snapshot, null)
      },
      follows: this.shells.follows,
      reload: (hostId) => this.shells.reload(hostId),
    })
    this.shells.subscribeHosts((hostId) => this.showShell(hostId))
    this.threadList = new ThreadListState(
      (hostId) => this.connections.connection(hostId),
      storage,
      (runnerHostId) => this.hostIdForInstallation(runnerHostId)
        ?? this.registry.hosts().find((host) => host.uplink?.hostId === runnerHostId)?.id
        ?? runnerHostId,
    )
    this.historyPrefetch = new HistoryPrefetch({
      cache: this.sessionCache,
      connection: (hostId) => this.connections.connection(hostId),
      inForeground: () => this.connections.inForeground,
    })
    this.liveActivity = new LiveActivityPreference(storage)
    this.diffFilter = new DiffFilterPreference(storage)
    this.personal = new PersonalSettingsStore(storage)
    this.appearance = new AppearancePreference(this.personal, (mode) => platform.applyAppearance?.(mode))
    this.agentProfile = new AgentProfileLocalStore(storage)
    this.accountSync = new AccountSync(this.personal, this.agentProfile, {
      settingsRequests: this.account.settingsRequests(),
      profileRequests: this.account.agentProfileRequests(),
      storage,
      environment: platform.settingsSyncEnvironment ?? alwaysOnlineEnvironment,
      clock: timerClock,
    }, () => this.reachableHosts())
    this.account.changes.subscribe(() => this.followAccount())
    // A person's settings and agent profile on their hosts (docs/plans/personal-settings-source.md):
    // signed out, the phone's first host is their source; signed in, the account is.
    // Signed out, the person's server settings are the same on each host whose Sync settings is on (docs/plans/settings-sync-hosts.md).
    this.settingsSync = new SettingsSync({
      hostIds: () => this.registry.hosts().map((host) => host.id),
      readyConnections: () => this.connections.readyConnections(),
      connectionChanges: this.connections.changes,
      mayWriteHostConfig: (hostId) => this.connections.may(hostId, 'host.admin'),
      isSignedIn: () => this.personal.isSignedIn,
      homeHostId: () => this.registry.hosts()[0]?.id ?? null,
      storage,
    })
    this.accountSync.settingsCopyChanges.subscribe(() => this.settingsSync.refresh())
    followPersonalDocumentHosts({
      personal: this.personal,
      agentProfile: this.agentProfile,
      readyConnections: () => this.connections.readyConnections(),
      connectionChanges: this.connections.changes,
      defaultHostId: () => this.registry.hosts()[0]?.id ?? null,
      settingsCopyChanges: this.accountSync.settingsCopyChanges,
      storage,
      onPersonalChange: (fromHostId, change) => this.settingsSync.personalChanged(fromHostId, change),
    })
    this.hostSettings = new HostSettings((hostId) => this.connections.connection(hostId), (hostId, patch) => this.settingsSync.hostConfigChanged(hostId, patch))
    this.devices = new NativeDevices((hostId) => this.connections.connection(hostId))
    this.browser = new NativeBrowser((hostId) => this.connections.connection(hostId), platform.attachmentIo?.uploadFile ?? null)
    this.hostAccess = new HostAccess((hostId) => this.connections.connection(hostId))
    this.hostReach = new HostReach({
      connectionFor: (hostId) => this.connections.connection(hostId),
      isOwner: (hostId) => {
        const connection = this.connections.connection(hostId)
        const info = connection?.state.readiness === 'ready' ? connection.facts.value('serverInfo') : undefined
        return !!info && canReadPairings(info)
      },
      changes: this.connections.pairingsChanged,
      now: () => Date.now(),
    })
    this.pairApprovals = new PairApprovals({
      readyConnections: () => this.connections.readyConnections(),
      mayReach: (hostId) => this.connections.may(hostId, 'host.local.reach'),
      onChange: (listener) => this.connections.changes.subscribe(listener),
    })
    this.appSignIns = new AppSignIns({
      hosts: () => this.registry.hosts().map((host) => {
        // Only a ready host is asked for its answer: reading the list dials no host.
        const connection = this.connections.state(host.id)?.readiness === 'ready' ? this.connections.connection(host.id) : null
        return { hostId: host.id, installationId: connection?.facts.value('serverInfo')?.installationId ?? host.installationId }
      }),
      hostsSettled: () => this.registry.listState() !== 'loading' && this.registry.directoryState() !== 'loading',
      onHostsChange: (listener) => this.registry.changes.subscribe(listener),
      connectionFor: (hostId) => this.connections.connection(hostId),
    })
    this.hostCloudLink = new HostCloudLink((hostId) => this.connections.connection(hostId), () => this.account.issueEnrollmentTicket(), () => this.account.isSignedIn)
    this.forwardedHosts = new ForwardedHosts((hostId) => this.connections.connection(hostId), () => this.account.issueEnrollmentTicket(), () => void this.account.refreshDirectory())
    this.codebases = new Codebases({
      opening: hostId => this.openingDirectory(hostId, 'codebases')?.then(page => page?.codebases ?? null, () => null),
      scope: () => this.sessionCache.scope(),
      machines: () => this.registry.hosts().map((host) => {
        const state = this.connections.state(host.id)
        // A host that is not ready is not dialed here, and a person who may not use the host does not read its codebases.
        const connection = state?.readiness === 'ready' && this.connections.may(host.id, 'host.use') ? this.connections.connection(host.id) : null
        return {
          hostId: host.id,
          // The host's own answer first; the saved host entry until it answers.
          installationId: connection?.facts.value('serverInfo')?.installationId ?? host.installationId,
          label: host.label,
          connection,
          generation: state?.sessionGeneration ?? 0,
        }
      }),
      onChange: (listener) => {
        const stops = [this.registry.changes.subscribe(listener), this.connections.changes.subscribe(listener), this.account.changes.subscribe(listener)]
        return () => { for (const stop of stops) stop() }
      },
      uuid: platform.uuid,
    })
    // A container root of a codebase is not a project: the project list follows the codebases.
    this.codebases.changes.subscribe(() => this.threads.followContainerRoots())
    const connectionFor = (hostId: string) => this.connections.connection(hostId)
    const organizationId = () => this.account.organizationId
    this.pullRequests = new PullRequestDirectory(connectionFor, organizationId, this.offlineCache)
    this.pullRequestDiffs = new PullRequestDiffs(connectionFor, this.pullRequests, this.offlineCache)
    this.pullRequestGuides = new PullRequestGuides(connectionFor, organizationId, this.offlineCache)
    this.reviewDrafts = new PullRequestReviewDrafts(this.offlineCache, platform.uuid)
    this.pullRequestActions = new PullRequestActions({
      connectionFor,
      organizationId,
      directory: this.pullRequests,
      drafts: this.reviewDrafts,
      startSession: (hostId, workingDirectory, prompt) => this.startSession(hostId, workingDirectory, prompt),
    })
    this.files = new ProjectFiles((hostId) => this.connections.connection(hostId), () => this.account.organizationId)
    this.history = new MobilePersonHistory({
      account: () => {
        const organizationId = this.account.isSignedIn ? this.account.organizationId : null
        return { signedIn: this.account.isSignedIn, solusApiId: organizationId ? this.connections.solusApi(organizationId)?.hostId ?? null : null }
      },
      // A phone has no default host of its own: the first host it keeps is the one its history stays on, signed out.
      defaultHostId: () => this.registry.hosts()[0]?.id ?? null,
      // The history never dials: a host is read once it is connected, and the Solus API once `followCloudSessions` dials it.
      connection: (serverId) => this.connections.readyConnections().find((connection) => connection.hostId === serverId) ?? null,
      onChange: (listener) => {
        const stops = [this.registry.changes.subscribe(listener), this.connections.changes.subscribe(listener), this.account.changes.subscribe(listener)]
        return () => { for (const stop of stops) stop() }
      },
    })
    this.outbox = new SendOutbox(() => storage)
    this.notifications = new NativeNotificationHub({
      registry: this.registry,
      connections: this.connections,
      identity: () => {
        const account = this.account.view
        return account.kind === 'signed-in' ? `account:${account.identity.sub}` : 'device'
      },
      // A new notice can be a session shared with the reader: the host's list reads
      // again, and its new share brings the row and the toast (docs/plans/shared-with-you.md §6).
      onUnreadRose: (hostId) => { void this.threads.load(hostId, 0, 'sessions') },
    })
    this.registry.onHostRemoved((hostId) => this.cleanUpHost(hostId))
  }

  /**
   * The load barrier: credentials are read before any route is restored or any
   * host is dialed. The phone keeps no copy of its hosts (plans/033 §3 Q2), so the
   * start also waits a short time for the host list and the directory: the first
   * screen depends on whether there are hosts.
   */
  async load(onLocalReady?: () => void): Promise<void> {
    this.appearance.applySaved()
    await Promise.all([this.registry.load(), this.account.load()]).finally(() => {
      this.presumedScope = null
      this.accountRead = true
    })
    this.followAccount()
    this.registry.changes.subscribe(() => this.rememberSessionList())
    onLocalReady?.()
    const reads: Promise<void>[] = [this.account.hostListRead]
    if (this.account.isSignedIn) {
      // The kept identity can be old: the name or picture may have changed on the website.
      void this.account.refreshIdentity()
      reads.push(this.account.refreshDirectory())
    }
    await settledWithin(Promise.all(reads), HOST_READ_WAIT_MS)
  }

  /**
   * The hosts of the last start, whose saved lists can show before `load`
   * reads the account and the hosts. Until the account is read, the session
   * cache uses the scope of the last start. When the account names another
   * scope, `followAccount` forgets every list read in that scope.
   */
  presumeLastSessionList(): readonly PresumedHost[] {
    const raw = this.platform.storage.getItem(LAST_SESSION_LIST_KEY)
    if (!raw || this.sessionCacheScope !== undefined) return []
    let saved: z.infer<typeof lastSessionListSchema> | null = null
    try {
      const decoded = lastSessionListSchema.safeParse(JSON.parse(raw))
      if (decoded.success) saved = decoded.data
    } catch {
      saved = null
    }
    if (!saved) return []
    this.presumedScope = saved.scope
    this.sessionCacheScope = saved.scope
    this.lastSessionList = raw
    return saved.hosts
  }

  /** Drops the saved list and pins of each host of the last start that the registry does not confirm. */
  confirmLastSessionList(): void {
    for (const hostId of this.threads.confirmPresumedHosts()) {
      this.threadList.forgetHost(hostId)
      this.shells.forgetHost(hostId)
    }
  }

  private shellLabel(hostId: string): string {
    return this.registry.host(hostId)?.label ?? this.shells.savedLabelOf(hostId) ?? ''
  }

  /** A followed host's shell changed: the list and its facts take it, and a live shell warms its top rows once each connection. */
  private showShell(hostId: string): void {
    if (!this.shells.follows(hostId)) return
    const snapshot = this.shells.snapshotOf(hostId)
    const live = this.shells.statusOf(hostId) === 'live'
    if (snapshot) {
      this.threads.receiveShell(hostId, shellHostThreads(hostId, this.shellLabel(hostId), snapshot, this.threads.shownValue(hostId)), live)
      this.threadList.receiveShell(hostId, snapshot.rows, live)
    }
    const error = this.shells.errorOf(hostId)
    if (error && !live) this.threads.shellFailed(hostId, error)
    const generation = this.connections.state(hostId)?.sessionGeneration
    if (live && generation !== undefined && this.warmedShells.get(hostId) !== generation) {
      this.warmedShells.set(hostId, generation)
      this.warmHistory(hostId)
    }
  }

  /** Keeps the scope and the hosts for the next start; written only when they change. */
  private rememberSessionList(): void {
    if (!this.accountRead) return
    const value = JSON.stringify({
      scope: this.sessionCache.scope(),
      hosts: this.registry.hosts().map(({ id, installationId, identityKey }) => ({ id, installationId, ...(identityKey && { identityKey }) })),
    })
    if (value === this.lastSessionList) return
    this.lastSessionList = value
    this.platform.storage.setItem(LAST_SESSION_LIST_KEY, value)
  }

  /** The route to restore, when its host is still known. A host that left
   *  (forgotten, or no longer listed) is not reopened. */
  lastRoute(): LastRoute | null {
    const route = this.storedRoute()
    if (!route || this.registry.host(route.hostId)) return route
    // Before the list answers, its hosts are not known yet: the route stays for the next start.
    if (this.registry.listState() === 'ready') this.platform.storage.removeItem(LAST_ROUTE_KEY)
    return null
  }

  private storedRoute(): LastRoute | null {
    const raw = this.platform.storage.getItem(LAST_ROUTE_KEY)
    if (!raw) return null
    let decoded: ReturnType<typeof lastRouteSchema.safeParse> | null
    try {
      decoded = lastRouteSchema.safeParse(JSON.parse(raw))
    } catch {
      decoded = null
    }
    if (decoded?.success) return decoded.data
    this.platform.storage.removeItem(LAST_ROUTE_KEY)
    return null
  }

  rememberRoute(route: LastRoute): void {
    this.platform.storage.setItem(LAST_ROUTE_KEY, JSON.stringify(route))
  }

  /** Whether this build can look for hosts on the local network. */
  get canScanNearby(): boolean {
    return !!this.platform.scanLocalNetwork
  }

  /**
   * Hosts on the local network or the tailnet that this device has not paired yet.
   * The phone cannot read the tailnet, so each connected host is asked for the
   * tailnet hosts it sees (docs/plans/tailscale-support.md D3). A cloud machine
   * advertises no tailnet routes, so it is not asked.
   */
  async scanNearby(): Promise<DiscoveredServer[]> {
    const hosts = this.connections.readyConnections().filter((connection) => this.registry.host(connection.hostId)?.uplink?.kind !== 'cloud')
    const [own, fromHosts] = await Promise.all([
      this.platform.scanLocalNetwork?.() ?? [],
      askHostsToDiscover(hosts.map((connection) => () => connection.api.discoverServers())),
    ])
    const found = mergeDiscovered(own, fromHosts)
    // A directory host found here is dialed here (ADR 0001 §2.2 rule 9).
    this.registry.applyNearby(found)
    return found.filter((server) => !this.registry.host(server.installationId)?.sessionToken)
  }

  /** The host at an address, shown to the person before pairing. */
  preview(url: string): Promise<PreviewResult> {
    return previewHost(this.platform.nativeGet ?? this.platform.fetch, url)
  }

  /**
   * Pairs a host: its credential stays on this phone, its listing goes to the person's list (`listError` when it did not).
   * Signed out, the person's Sync settings checkbox (`syncSettings`) says whether the host takes their server
   * settings (docs/plans/settings-sync-hosts.md). Null: a pairing the person did not ask for now (a trusted host
   * nearby, a dev auto-connect), which copies nothing and leaves the host's switch as it is.
   */
  async pair(preview: Pick<HostPreview, 'url'> & Partial<HostPreview>, pairToken: string | undefined, serverLabel?: string, syncSettings: boolean | null = null): Promise<PairOutcome> {
    const paired = await pairServer({
      url: preview.url,
      pairToken,
      deviceLabel: this.platform.deviceLabel,
      serverLabel,
      reportedName: preview.name,
      fetchImpl: this.platform.fetch,
      onTailnet: preview.onTailnet,
    })
    return this.savePairing(preview, paired, syncSettings)
  }

  /**
   * Pairs a host by an approval request with no code (docs/host-pairing.md, "The
   * approval request"): the host's owner sees `checkCode` with the request and
   * approves or denies it. Waits until an answer, or until `signal` aborts, which
   * throws. Saves the host as `pair` does; `syncSettings` is as there.
   */
  async pairByApproval(preview: Pick<HostPreview, 'url'> & Partial<HostPreview>, checkCode: string, signal?: AbortSignal, syncSettings: boolean | null = null): Promise<PairOutcome> {
    const answer = await requestPairApproval({
      url: preview.url,
      checkCode,
      deviceLabel: this.platform.deviceLabel,
      reportedName: preview.name,
      fetchImpl: this.platform.fetch,
      onTailnet: preview.onTailnet,
      signal,
    })
    switch (answer.status) {
      case 'approved':
        return this.savePairing(preview, answer.result, syncSettings)
      case 'denied':
        throw new Error('The owner of that machine denied the request.')
      case 'expired':
        throw new Error('Nobody approved the request before it expired. Ask again.')
      case 'unavailable':
        throw new Error('That machine does not take approval requests. Use a pairing code.')
    }
  }

  private async savePairing(preview: Pick<HostPreview, 'url'> & Partial<HostPreview>, { server, sessionToken }: PairServerResult, syncSettings: boolean | null): Promise<PairOutcome> {
    const outcome = await this.registry.savePaired({
      id: server.id,
      label: server.label || urlHost(preview.url),
      hasUserLabel: server.hasUserLabel,
      url: server.routes[0]?.url ?? preview.url,
      os: server.os,
      identityKey: server.identityKey,
      onTailnet: preview.onTailnet,
    }, sessionToken)
    if (syncSettings !== null) this.settingsSync.hostAdded(outcome.host.id, syncSettings)
    return outcome
  }

  /**
   * A press on the row of a session, before its open: its first history page
   * is read now, and the open takes that read. A session that is open already
   * reads nothing.
   */
  pressSession(hostId: string, sessionId: string): void {
    noteSessionPress(hostId, sessionId)
    if (this.conversations.has(conversationKey(hostId, sessionId))) return
    const thread = this.threads.thread(hostId, sessionId)
    if (thread && !thread.cloudOnly) void this.historyPrefetch.prefetch(hostId, thread.record)
  }

  /**
   * The list of a host loaded: the first pages of its rows are read, top down,
   * after `WARM_DELAY_MS`. Each read parses and saves a page on the JavaScript
   * thread, so it must not compete with the list's first paint.
   */
  warmHistory(hostId: string): void {
    clearTimeout(this.warmTimers.get(hostId))
    this.warmTimers.set(hostId, setTimeout(() => {
      this.warmTimers.delete(hostId)
      const records = this.threads.threads()
        .filter((thread) => thread.hostId === hostId && !thread.cloudOnly).map((thread) => thread.record)
      void this.historyPrefetch.warmer.warm(hostId, records)
    }, WARM_DELAY_MS))
  }

  /** The open conversation for a saved session or a new one. One store per
   *  conversation, so a remount keeps the transcript, scroll, and watch. */
  conversation(hostId: string, target: Omit<ConversationTarget, 'hostId'>): ConversationStore | null {
    const key = conversationKey(hostId, target.record?.sessionId ?? target.newSession?.sessionId ?? '')
    const existing = this.conversations.get(key)
    if (existing) return existing
    const connection = this.connections.connection(hostId)
    if (!connection) return null
    const store = new ConversationStore({ hostId, ...target }, {
      sessionCache: this.sessionCache.forHost(hostId),
      isIOS: this.platform.isIOS,
      hasReplacement: () => this.conversations.has(key),
      connection,
      taskApi: (taskHostId) => {
        const taskConnection = this.connections.connection(taskHostId)
        if (!taskConnection) throw new Error('The task host is disconnected.')
        return taskConnection.api
      },
      outbox: this.outbox,
      accountScope: this.sessionCache.scope(),
      runSettings: () => this.settingsFor(hostId),
      saveModelOptions: (provider, model, options) => { this.personal.saveModelOptions(provider, model, options) },
      organizationId: () => this.account.organizationId,
      uuid: this.platform.uuid,
      attachmentIo: this.platform.attachmentIo,
      runHosts: this.runHosts,
      cloudHistory: this.cloudHistory,
    })
    this.conversations.set(key, store)
    void store.controller.load()
    return store
  }

  /**
   * The session's next turn runs on another host: it continued there
   * (`followContinuation`). The conversation opens on that host
   * at once, with the transcript it shows and its draft, and the one on the
   * host it leaves closes. That host syncs in the background when it is
   * behind; nothing waits for it. Null when the host cannot be reached.
   */
  moveConversation(store: ConversationStore, hostId: string): ConversationStore | null {
    const { controller } = store
    const record = controller.target.record
    if (!record || hostId === controller.hostId || !this.connections.connection(hostId)) return null
    // A conversation left open there earlier shows an old transcript.
    const earlier = this.conversations.get(conversationKey(hostId, record.sessionId))
    if (earlier) this.closeConversation(earlier)
    const moved = this.conversation(hostId, { record, movedFrom: controller.hostId, carriedTranscript: controller.model })
    if (!moved) return null
    this.saveDraft(hostId, record.sessionId, this.draft(controller.hostId, record.sessionId))
    this.saveDraft(controller.hostId, record.sessionId, '')
    this.closeConversation(store)
    return moved
  }

  /** The id this phone keeps a host under, for the installation id that hosts name it by. */
  hostIdForInstallation(installationId: string): string | null {
    return hostForInstallation(this.registry.hosts().map((host) => {
      // Only a ready host is asked for its answer: this dials no host.
      const connection = this.connections.state(host.id)?.readiness === 'ready' ? this.connections.connection(host.id) : null
      return { hostId: host.id, installationId: connection?.facts.value('serverInfo')?.installationId ?? host.installationId }
    }), installationId)
  }

  /**
   * The session continued on another host (docs/plans/continue-on-another-host.md
   * §7): its conversation follows it there, once for each continuation. Null
   * when it does not move: none finished, it already followed, or this phone
   * cannot reach the target.
   */
  followContinuation(store: ConversationStore): ConversationStore | null {
    const { continuation, run } = store.controller
    const key = continuedKey(run.sessionId, continuation)
    if (!key || !continuation || this.followedContinuations.has(key)) return null
    const hostId = this.hostIdForInstallation(continuation.targetHostId)
    const moved = hostId ? this.moveConversation(store, hostId) : null
    if (moved) this.followedContinuations.add(key)
    return moved
  }

  /** The conversation already open under this id, for a sheet presented over its thread. */
  openConversation(hostId: string, conversationId: string): ConversationStore | null {
    return this.conversations.get(conversationKey(hostId, conversationId)) ?? null
  }

  /** Keep the last three visited threads on their existing WebSocket watches.
   * The transport replays missed events. A reset discards a hidden watch. */
  observeConversation(store: ConversationStore): () => void {
    const { controller } = store
    const wasRecent = this.recent.get(store)
    if (wasRecent) {
      wasRecent()
      this.recent.delete(store)
      controller.retained = false
      void this.connections.connection(controller.hostId)?.api
        .setSessionReadState(controller.run.sessionId, Date.now()).catch(() => {})
    }
    this.readers.set(store, (this.readers.get(store) ?? 0) + 1)
    return () => {
      const readers = this.readers.get(store)
      if (!readers) return
      if (readers > 1) { this.readers.set(store, readers - 1); return }
      this.readers.delete(store)
      const connection = this.connections.connection(controller.hostId)
      if (!controller.hasStarted || controller.phase.kind !== 'ready' || !connection) {
        this.closeConversation(store)
        return
      }
      controller.retained = true
      const close = () => this.closeConversation(store)
      const stops = [
        connection.onReset(close),
        connection.events.subscribe('share.changed', ({ resource }) => {
          if (resource.kind === 'session' && resource.id === controller.run.sessionId) {
            void this.sessionCache.forHost(controller.hostId).saveHistory(resource.id, null)
            close()
          }
        }),
        connection.events.subscribe('session.transcriptChanged', ({ sessionId }) => {
          if (sessionId === controller.run.sessionId) close()
        }),
      ]
      this.recent.set(store, () => stops.forEach(stop => stop()))
      if (this.recent.size > 3) this.closeConversation(this.recent.keys().next().value!)
    }
  }

  releaseRecentConversations(): void {
    for (const store of this.recent.keys()) this.closeConversation(store)
  }

  closeConversation(store: ConversationStore): void {
    this.readers.delete(store)
    this.recent.get(store)?.()
    this.recent.delete(store)
    for (const [key, candidate] of this.conversations) {
      if (candidate !== store) continue
      this.conversations.delete(key)
      store.close()
    }
  }

  draft(hostId: string, conversationId: string): string {
    return this.platform.storage.getItem(draftKey(hostId, conversationId)) ?? ''
  }

  /** A draft lives until the host accepts the prompt; empty removes it. */
  saveDraft(hostId: string, conversationId: string, text: string): void {
    if (text) this.platform.storage.setItem(draftKey(hostId, conversationId), text)
    else this.platform.storage.removeItem(draftKey(hostId, conversationId))
  }

  /** Ends this app object: its watches, sync, and host sockets. Saved state stays. */
  dispose(): void {
    for (const timer of this.warmTimers.values()) clearTimeout(timer)
    this.warmTimers.clear()
    for (const store of this.conversations.values()) this.closeConversation(store)
    this.conversations.clear()
    this.accountSync.dispose()
    this.history.dispose()
    this.connections.disposeAll()
  }

  newSessionId(): string {
    return this.platform.uuid()
  }

  /** A new session that sends its first prompt now, as the new-task sheet
   *  starts one. The thread route opens it by its id. */
  private startSession(hostId: string, workingDirectory: string, prompt: string): string {
    const sessionId = this.newSessionId()
    const store = this.conversation(hostId, { newSession: { sessionId, provider: 'claude-code', workingDirectory } })
    if (!store) throw new Error('This host cannot be reached now.')
    rememberNewThreadTarget(hostId, { sessionId, provider: store.controller.run.provider, workingDirectory: store.controller.run.workingDirectory })
    // A send that fails shows in the session's own transcript.
    void store.controller.send(prompt).catch(() => undefined)
    return sessionId
  }

  /** The person's run settings, after the host's model list is in: it
   *  replaces the bundled one, as on desktop, because a host may know a model
   *  this build does not. A host too old to serve it keeps the bundle. */
  private async settingsFor(hostId: string): Promise<RunSettings> {
    let profiles = this.modelProfiles.get(hostId)
    if (!profiles) {
      const connection = this.connections.connection(hostId)
      profiles = connection ? readModelProfiles(connection.api) : Promise.resolve()
      this.modelProfiles.set(hostId, profiles)
    }
    await profiles
    return this.personal.runSettings()
  }

  /** Personal settings, sync, and the cloud's sessions follow who is signed in. */
  private followAccount(): void {
    const scope = this.sessionCache.scope()
    if (this.sessionCacheScope !== undefined && this.sessionCacheScope !== scope) {
      this.directoryOpens = new WeakMap()
      for (const store of this.conversations.values()) this.closeConversation(store)
      this.conversations.clear()
      this.shells.reset()
      this.warmedShells.clear()
      for (const hostId of new Set([...this.registry.hosts().map((host) => host.id), ...this.threads.hostIds()])) {
        this.threads.forgetHost(hostId)
        this.threadList.forgetHost(hostId)
      }
    }
    this.sessionCacheScope = scope
    this.rememberSessionList()
    this.threads.selectOrganization(this.account.organizationId)
    const account = this.account.syncAccount
    this.accountSync.followAccount(account)
    this.followCloudSessions()
    this.history.chooseHome()
  }

  /**
   * The cloud's sessions come from the Solus API of the organization this
   * device works in: `listMySessions` answers the person's own sessions on
   * any of them. Signed out, or with no organization, there is none, and the
   * cloud rows go. A sign-out also ends that connection: it belongs to the account.
   */
  private followCloudSessions(): void {
    const organizationId = this.account.isSignedIn ? this.account.organizationId : null
    const previousId = this.cloudSessions.connectionId
    this.cloudSessions.follow(organizationId ? this.connections.solusApi(organizationId) : null)
    if (previousId && !this.account.isSignedIn) this.connections.dispose(previousId)
  }

  /** The hosts this device is connected to now, each with its API: the ones a profile nudge can reach. */
  private reachableHosts(): ReachableHost[] {
    const hosts: ReachableHost[] = []
    for (const host of this.registry.hosts()) {
      if (this.connections.state(host.id)?.readiness !== 'ready') continue
      const connection = this.connections.connection(host.id)
      if (connection) hosts.push({ hostId: host.id, api: connection.api })
    }
    return hosts
  }

  /** Everything this device kept for a host leaves with it. */
  private cleanUpHost(hostId: string): void {
    for (const store of this.conversations.values()) {
      if (store.controller.hostId !== hostId) continue
      this.closeConversation(store)
    }
    this.shells.forgetHost(hostId)
    this.warmedShells.delete(hostId)
    this.threads.forgetHost(hostId)
    this.historyPrefetch.warmer.cancel(hostId)
    this.runHosts.forgetHost(hostId)
    this.threadList.forgetHost(hostId)
    this.hostSettings.forgetHost(hostId)
    this.settingsSync.forgetHost(hostId)
    this.hostCloudLink.forgetHost(hostId)
    this.forwardedHosts.forgetHost(hostId)
    this.codebases.forgetHost(hostId)
    this.hostAccess.forgetHost(hostId)
    this.hostReach.forgetHost(hostId)
    this.devices.forgetHost(hostId)
    this.browser.forgetHost(hostId)
    this.accountSync.forgetHost(hostId)
    this.pullRequests.forgetHost(hostId)
    this.pullRequestDiffs.forgetHost(hostId)
    this.pullRequestGuides.forgetHost(hostId)
    this.reviewDrafts.forgetHost(hostId)
    void this.offlineCache.forgetHost(hostId)
    this.files.forgetHost(hostId)
    this.modelProfiles.delete(hostId)
    removeKeysWithPrefix(this.platform.storage, conversationOutboxPrefix(hostId))
    removeKeysWithPrefix(this.platform.storage, `solus.mobile.draft.${hostId}/`)
    if (this.storedRoute()?.hostId === hostId) this.platform.storage.removeItem(LAST_ROUTE_KEY)
  }
}

async function readModelProfiles(api: HostApi): Promise<void> {
  const profiles = await api.modelProfilesStatus().then(({ profiles }) => profiles, () => null)
  if (profiles) replaceModelProfiles(profiles)
}

/** Resolves when `work` settles or after `ms`, whichever is first. */
function settledWithin(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    work.then(done, done)
  })
}

function conversationKey(hostId: string, sessionId: string): string {
  return `${hostId}\u0000${sessionId}`
}
