import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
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
import { ApiRequestError } from '@solus/client-core/sdk/solus-api'
import { HostConnections, type HostConnection, type HostTransport } from '../features/hosts/host-connections'
import { KeyboardCommands } from '../features/keyboard/keyboard-commands'
import { HostRegistry } from '../features/hosts/host-registry'
import type { PairOutcome } from '@solus/client-core/host-catalog'
import { previewHost, type HostPreview, type PreviewResult } from '../features/hosts/lib/pair-input'
import { ThreadDirectory, type PresumedHost } from '../features/threads/thread-directory'
import { COLD_HISTORY_TURNS, INITIAL_HISTORY_TURNS } from '@solus/client-core/session-history-page'
import { prioritizeWarmRecords } from '@solus/client-core/session-history-warmer'
import { HistoryPrefetch } from '../features/threads/history-prefetch'
import { noteSessionPress } from '../features/conversation/lib/open-timing'
import { SessionRunHosts } from '../features/threads/session-run-hosts'
import { CloudSessions } from '../features/threads/cloud-sessions'
import { ConversationResources } from '../features/conversation/conversation-resources'
import { CloudHistory } from '../features/threads/cloud-history'
import { ThreadListState } from '../features/threads/thread-list-state'
import { SessionList } from '../features/sessions/session-list'
import { SessionUndo } from '../features/sessions/session-undo'
import { SessionShells, shellHostThreads, type SessionShellStore } from '../features/threads/session-shell'
import { NativeNotificationHub } from '../features/notifications/notification-hub'
import { DiffFilterPreference } from '../features/review/diff-filter-preference'
import { HideViewedFilesPreference } from '../features/prs/pull-request-viewed-filter'
import { ReviewSections } from '../features/review/review-sections'
import { AppearancePreference, type AppearanceMode } from '../features/settings/appearance'
import { HostSettings } from '../features/settings/host-settings'
import { ForwardedHosts } from '../features/hosts/forwarded-hosts'
import { HostReach } from '../features/hosts/host-reach'
import { canReadPairings } from '@solus/client-core/paired-hosts'
import { Projects } from '../features/projects/projects'
import { NativeDevices } from '../features/devices/native-devices'
import { NativeBrowser } from '../features/browser/native-browser'
import { HostAccess } from '../features/settings/host-access'
import { PairApprovals } from '../features/settings/pair-approvals'
import { AppSignIns } from '../features/settings/app-sign-in'
import { continuedKey } from '../features/conversation/lib/session-continuation'
import { LiveActivityPreference } from '../features/live-activity/live-activity-preference'
import { DevicePreferences } from '../features/preferences/device-preferences'
import { PersonalSettingsStore } from '../features/settings/personal-settings'
import { answerAgentPersonalRequests } from '@solus/client-core/agent-personal-requests'
import { followPersonalDocumentHosts } from '../features/settings/personal-document-hosts'
import { SettingsSync } from '../features/settings/settings-sync'
import { AgentProfileLocalStore } from '../features/settings/agent-profile-local'
import { AccountSync, alwaysOnlineEnvironment, timerClock, type ReachableHost } from '../features/account/account-sync'
import { PullRequestDirectory } from '../features/prs/pull-request-directory'
import { PullRequestListSettings } from '../features/prs/pull-request-list-selection'
import { PullRequestDiffs } from '../features/prs/pull-request-diffs'
import { PullRequestGuides } from '../features/prs/pull-request-guides'
import { PullRequestReviewDrafts } from '../features/prs/pull-request-review-drafts'
import { PullRequestChoices } from '../features/prs/pull-request-choices'
import { PullRequestActions } from '../features/prs/pull-request-actions'
import { PullRequestArtifacts } from '../features/prs/pull-request-artifacts'
import { IssueDirectory } from '../features/issues/issue-directory'
import { IssueRecords } from '../features/issues/issue-records'
import { IssueCommentDrafts } from '../features/issues/comment-drafts'
import { memoryOfflineCacheDatabase, OfflineCache, type OfflineCacheDatabase } from '@solus/client-core/offline-cache'
import { rememberNewThreadTarget } from '../features/threads/new-thread-targets'
import { CheckoutFiles } from '../features/files/checkout-files'
import { AssetUrls } from '../features/files/asset-urls'
import type { Permission } from '@solus/contracts/permissions'
import { CheckoutGit } from '../features/git/checkout-git'
import { JiraConnection } from '../features/git/jira-connection'
import { AtlassianCliConnection } from '../features/settings/atlassian-cli-connection'
import { HostSettingsReads } from '../features/settings/host-settings-reads'
import { SessionRepositoryPins } from '../features/git/repository-pins'
import { Listeners } from '../lib/listeners'
import { MobilePersonHistory } from '../features/history/person-history'
import { removeKeysWithPrefix, type KeyValueStore, type SecretStore } from '../platform/ports'


export interface PlatformAdapters {
  isIOS?: boolean
  storage: KeyValueStore
  secrets: SecretStore
  fetch: typeof fetch
  readAddress?: AddressReader
  preferSavedRouteOrder?: boolean
  nativeGet?: typeof fetch
  createTransport(options: WsTransportOptions): HostTransport
  openBrowser(url: string): Promise<void>
  deviceLabel: string
  uuid(): string
  attachmentIo?: AttachmentIo
  cloudOrigin?: string
  accountAuthorizer?: BrowserAuthorizer
  accountCrypto?: Pick<OAuthSessionDeps, 'randomBytes' | 'sha256'>
  applyAppearance?(mode: AppearanceMode): void
  settingsSyncEnvironment?: DocumentSyncEnvironment
  appVersion?: string
  scanLocalNetwork?(): Promise<DiscoveredServer[]>
  offlineCache?: OfflineCacheDatabase
  sessionShellStore?: SessionShellStore
  waitForScrollIdle?(): Promise<void> | undefined
}

export interface LastRoute {
  hostId: string
  projectPath: string
  record?: ConversationTarget['record']
}

const LAST_ROUTE_KEY = 'solus.mobile.lastRoute'
const LAST_SESSION_LIST_KEY = 'solus.mobile.lastSessionList'
export const WARM_DELAY_MS = 400
const lastSessionListSchema = z.object({
  scope: z.string(),
  hosts: z.array(z.object({ id: z.string().min(1), hostId: z.string().min(1), identityKey: z.string().optional() })),
})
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
    reasoningEffort: reasoningEffortSchema.nullable(),
    title: z.string().nullable(),
    customTitle: z.string().nullable(),
    projectRoot: z.string().nullable().optional(),
    projectId: z.string().nullable().optional(),
    size: z.number().nonnegative().optional(),
  }).optional(),
})

export class SolusApp {
  private directoryOpens = new WeakMap<HostConnection, {
    scope: string
    generation: number
    reader: 'sessions' | 'projects'
    page: Promise<SessionDirectoryPage | null>
  }>()

  openingDirectory(hostId: string, reader: 'sessions' | 'projects'): Promise<SessionDirectoryPage | null> | undefined {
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
    if (capabilities?.sessionShell || this.shells.follows(hostId) || this.shells.snapshotOf(hostId) !== null) return
    if (capabilities && !capabilities.sessionDirectoryOpen) return
    const page = connection.api.sessionDirectoryOpen().then(result => {
      if ('error' in result) {
        const { status, code, message, retryAfter } = result.error
        throw new ApiRequestError(status, code, message, retryAfter)
      }
      return result
    }, error => {
      if (error instanceof Error && /unknown method|no handler for/i.test(error.message)) return null
      throw error
    })
    this.directoryOpens.set(connection, { scope, generation, reader, page })
    return page
  }

  readonly registry: HostRegistry
  readonly connections: HostConnections
  readonly account: AccountSession
  readonly sessionCache: MobileSessionCache
  private sessionCacheScope: string | undefined
  private presumedScope: string | null = null
  private cachedCatalogScope: string | null = null
  private credentialsReadyValue = false
  private resolveCredentialsReady!: () => void
  private readonly credentialsReadyPromise: Promise<void>
  private lastSessionList: string | null = null
  private accountRead = false
  readonly threads: ThreadDirectory
  readonly shells: SessionShells
  private readonly warmedShells = new Map<string, number>()
  private readonly warmTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly hydrateTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly hydratedHosts = new Set<string>()
  readonly historyPrefetch: HistoryPrefetch
  readonly runHosts: SessionRunHosts
  readonly cloudSessions: CloudSessions
  readonly conversationResources: ConversationResources
  readonly cloudHistory: CloudHistory
  readonly threadList: ThreadListState
  readonly sessionList: SessionList
  readonly liveActivity: LiveActivityPreference
  readonly devicePreferences: DevicePreferences
  readonly outbox: SendOutbox
  readonly notifications: NativeNotificationHub
  readonly keyboard = new KeyboardCommands()
  readonly sessionUndo = new SessionUndo()
  readonly personal: PersonalSettingsStore
  readonly agentProfile: AgentProfileLocalStore
  readonly accountSync: AccountSync
  readonly appearance: AppearancePreference
  readonly hostSettings: HostSettings
  readonly settingsSync: SettingsSync
  readonly forwardedHosts: ForwardedHosts
  readonly hostAccess: HostAccess
  readonly hostReach: HostReach
  readonly pairApprovals: PairApprovals
  readonly appSignIns: AppSignIns
  readonly projects: Projects
  readonly devices: NativeDevices
  readonly browser: NativeBrowser
  readonly offlineCache: OfflineCache
  readonly pullRequests: PullRequestDirectory
  readonly pullRequestListSettings: PullRequestListSettings
  readonly diffFilter: DiffFilterPreference
  readonly hideViewedFiles: HideViewedFilesPreference
  readonly pullRequestDiffs: PullRequestDiffs
  readonly pullRequestGuides: PullRequestGuides
  readonly reviewDrafts: PullRequestReviewDrafts
  readonly pullRequestChoices: PullRequestChoices
  readonly pullRequestActions: PullRequestActions
  readonly pullRequestArtifacts: PullRequestArtifacts
  readonly issues: IssueDirectory
  readonly issueRecords: IssueRecords
  readonly issueCommentDrafts = new IssueCommentDrafts()
  readonly files: CheckoutFiles
  readonly assetUrls: AssetUrls
  readonly git: CheckoutGit
  readonly review: ReviewSections
  readonly repositoryPins = new SessionRepositoryPins()
  readonly jira: JiraConnection
  readonly settingsReads: HostSettingsReads
  readonly atlassianCli: AtlassianCliConnection
  readonly resumed = new Listeners()
  readonly history: MobilePersonHistory
  private readonly readers = new Map<ConversationStore, number>()
  private readonly recent = new Map<ConversationStore, () => void>()
  private readonly conversations = new Map<string, ConversationStore>()
  private readonly followedContinuations = new Set<string>()
  private readonly modelProfiles = new Map<string, Promise<void>>()

  constructor(readonly platform: PlatformAdapters) {
    this.credentialsReadyPromise = new Promise<void>((resolve) => {
      this.resolveCredentialsReady = resolve
    })
    const { storage, secrets } = platform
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
      isCredentialsReady: () => this.credentialsReadyValue || this.presumedScope === null,
      credentialsReady: () => this.credentialsReadyPromise,
    })
    this.cloudSessions = new CloudSessions({
      savedHostFor: (accountHostId) => this.registry.hosts().find((host) => host.uplink?.hostId === accountHostId)?.id ?? null,
      isReady: (hostId) => this.connections.state(hostId)?.readiness === 'ready',
      hostIds: () => this.registry.hosts().map((host) => host.id),
      savesSessionsToCloud: (organizationId) => this.account.savesSessionsToCloud(organizationId),
    })
    this.registry.changes.subscribe(() => this.cloudSessions.followSessionSource())
    this.offlineCache = new OfflineCache(platform.offlineCache ?? memoryOfflineCacheDatabase())
    this.sessionCache = new MobileSessionCache(
      this.offlineCache,
      () => this.presumedScope ?? JSON.stringify([this.account.syncAccount, this.account.organizationId]),
      platform.waitForScrollIdle,
    )
    this.cloudHistory = new CloudHistory(this.cloudSessions, this.sessionCache)
    this.connections.changes.subscribe(() => { if (this.cloudSessions.recordCount > 0) this.cloudSessions.changes.notify() })
    this.runHosts = new SessionRunHosts({
      readyConnection: (hostId) => this.connections.readyConnections().find((connection) => connection.hostId === hostId) ?? null,
      cloudHeadFor: this.cloudSessions.headFor,
    })
    this.shells = new SessionShells({
      store: platform.sessionShellStore,
      onActivity: (hostId, rows) => this.threadList.syncShellActivity(hostId, rows),
      waitForWrite: platform.waitForScrollIdle,
      scope: () => this.sessionCache.scope(),
      connectionFor: (hostId) => this.connections.connection(hostId),
      completedDays: () => this.personal.current().sidebarCompletedRetentionDays,
    })
    this.threads = new ThreadDirectory(this.registry, (hostId) => this.connections.nameOf(hostId), this.runHosts, this.cloudSessions, this.sessionCache, (hostId, path) => this.projects.isContainerRoot(hostId, path), (hostId, pins) => this.threadList.restorePins(hostId, pins), {
      restoreSync: (hostId) => {
        const snapshot = this.shells.restoreSync(hostId, this.connections.nameOf(hostId))
        if (!snapshot) return null
        this.threadList.receiveShell(hostId, snapshot.rows, false)
        this.scheduleHydrateHistory(hostId, prioritizeWarmRecords(snapshot.rows.map(row => row.record)).map(record => record.sessionId))
        return shellHostThreads(hostId, this.shellLabel(hostId), snapshot, null)
      },
      restore: async (hostId) => {
        const snapshot = await this.shells.restore(hostId, this.connections.nameOf(hostId))
        if (!snapshot) return null
        this.threadList.receiveShell(hostId, snapshot.rows, false)
        this.scheduleHydrateHistory(hostId, prioritizeWarmRecords(snapshot.rows.map(row => row.record)).map(record => record.sessionId))
        return shellHostThreads(hostId, this.shellLabel(hostId), snapshot, null)
      },
      follows: this.shells.follows,
      reload: (hostId) => this.shells.reload(hostId),
    })
    this.shells.subscribeHosts((hostId) => this.showShell(hostId))
    this.threadList = new ThreadListState(
      (hostId) => this.connections.connection(hostId),
      storage,
      (hostId) => this.connections.state(hostId)?.readiness === 'ready',
    )
    this.connections.changes.subscribe(() => {
      for (const connection of this.connections.readyConnections()) void this.threadList.sendQueued(connection.hostId)
    })
    this.historyPrefetch = new HistoryPrefetch({
      cache: this.sessionCache,
      isOpen: (hostId, sessionId) => this.openConversation(hostId, sessionId) !== null,
      connection: (hostId) => this.connections.connection(hostId),
      inForeground: () => this.connections.inForeground,
    })
    this.liveActivity = new LiveActivityPreference(storage)
    this.devicePreferences = new DevicePreferences(storage)
    this.diffFilter = new DiffFilterPreference(storage)
    this.hideViewedFiles = new HideViewedFilesPreference(storage)
    this.personal = new PersonalSettingsStore(storage)
    this.personal.changes.subscribe(() => this.shells.followCompletedDays())
    this.appearance = new AppearancePreference(this.personal, (mode) => platform.applyAppearance?.(mode))
    const followFoundHostAnswers = () => this.registry.setFoundHostAnswers(this.personal.current().foundHostAnswers)
    this.personal.changes.subscribe(followFoundHostAnswers)
    followFoundHostAnswers()
    this.agentProfile = new AgentProfileLocalStore(storage)
    this.accountSync = new AccountSync(this.personal, this.agentProfile, {
      settingsRequests: this.account.settingsRequests(),
      profileRequests: this.account.agentProfileRequests(),
      storage,
      environment: platform.settingsSyncEnvironment ?? alwaysOnlineEnvironment,
      clock: timerClock,
    }, () => this.reachableHosts())
    this.account.changes.subscribe(() => this.followAccount())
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
    this.hostAccess = new HostAccess(this.connections.existing)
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
      hosts: () => this.registry.hosts().map((host) => host.id),
      hostsSettled: () => this.registry.listState() !== 'loading' && this.registry.directoryState() !== 'loading',
      onHostsChange: (listener) => this.registry.changes.subscribe(listener),
      connectionFor: (hostId) => this.connections.connection(hostId),
    })
    this.forwardedHosts = new ForwardedHosts((hostId) => this.connections.connection(hostId))
    this.projects = new Projects({
      opening: hostId => this.openingDirectory(hostId, 'projects')?.then(page => page?.projects ?? null, () => null),
      scope: () => this.sessionCache.scope(),
      machines: () => this.registry.hosts().map((host) => {
        const state = this.connections.state(host.id)
        const connection = state?.readiness === 'ready' && this.connections.may(host.id, 'host.use') ? this.connections.connection(host.id) : null
        return {
          hostId: host.id,
          label: this.connections.nameOf(host.id) ?? host.id,
          connection,
          generation: state?.sessionGeneration ?? 0,
        }
      }),
      knowsAllHosts: () => this.registry.listState() === 'ready' && this.registry.directoryState() === 'ready',
      onChange: (listener) => {
        const stops = [this.registry.changes.subscribe(listener), this.connections.changes.subscribe(listener), this.account.changes.subscribe(listener)]
        return () => { for (const stop of stops) stop() }
      },
      uuid: platform.uuid,
    })
    this.projects.changes.subscribe(() => this.threads.followContainerRoots())
    this.sessionList = new SessionList({
      threads: this.threads,
      threadList: this.threadList,
      projects: this.projects,
      connections: this.connections,
      shells: this.shells,
      registry: this.registry,
      scope: () => this.sessionCache.scope(),
    })
    platform.settingsSyncEnvironment?.subscribe((signal) => { if (signal === 'foreground') this.resumed.notify() })
    const connectionFor = (hostId: string) => this.connections.connection(hostId)
    const organizationId = () => this.account.organizationId
    const hostReads = {
      connectionFor,
      connectionChanges: this.connections.changes,
      scope: () => this.sessionCache.scope(),
      resumed: this.resumed,
      may: (hostId: string, permission: Permission) => this.connections.may(hostId, permission),
    }
    this.pullRequests = new PullRequestDirectory({ ...hostReads, organizationId, cache: this.offlineCache })
    this.pullRequestListSettings = new PullRequestListSettings(storage)
    this.pullRequestDiffs = new PullRequestDiffs({ ...hostReads, directory: this.pullRequests, cache: this.offlineCache })
    this.pullRequestGuides = new PullRequestGuides({ ...hostReads, organizationId, cache: this.offlineCache })
    this.reviewDrafts = new PullRequestReviewDrafts(this.offlineCache, platform.uuid)
    this.pullRequestChoices = new PullRequestChoices({ ...hostReads, directory: this.pullRequests })
    this.pullRequestArtifacts = new PullRequestArtifacts({ ...hostReads, directory: this.pullRequests })
    this.pullRequestActions = new PullRequestActions({
      connectionFor,
      may: hostReads.may,
      organizationId,
      directory: this.pullRequests,
      drafts: this.reviewDrafts,
      startSession: (hostId, workingDirectory, prompt) => this.startSession(hostId, workingDirectory, prompt),
    })
    this.issues = new IssueDirectory({
      connectionFor,
      connectionChanges: this.connections.changes,
      scope: () => this.sessionCache.scope(),
      cache: this.offlineCache,
      resumed: this.resumed,
    })
    this.issueRecords = new IssueRecords({
      connectionFor,
      connectionChanges: this.connections.changes,
      scope: () => this.sessionCache.scope(),
      cache: this.offlineCache,
      resumed: this.resumed,
      may: (hostId, permission) => this.connections.may(hostId, permission),
      context: (projectPath) => this.pullRequests.context(projectPath),
      directory: this.issues,
    })
    this.files = new CheckoutFiles({
      connectionFor,
      connectionChanges: this.connections.changes,
      scope: () => this.sessionCache.scope(),
      organizationId,
      may: (hostId, permission) => this.connections.may(hostId, permission),
      resumed: this.resumed,
    })
    this.assetUrls = new AssetUrls({
      assets: this.files.assets,
      signAsset: (hostId, asset) => this.files.signAsset(hostId, asset),
      connectionChanges: this.connections.changes,
      isReady: (hostId) => this.connections.readiness(hostId).readiness === 'ready',
      may: (hostId, permission) => this.connections.may(hostId, permission),
      sessionDirectory: (hostId, sessionId) => {
        const record = this.threads.thread(hostId, sessionId)?.record
        return this.openConversation(hostId, sessionId)?.controller.run.workingDirectory ?? record?.cwd ?? record?.projectPath
      },
    })
    this.git = new CheckoutGit({
      ...hostReads,
      organizationId,
      sessionContext: (hostId, sessionId) => this.openConversation(hostId, sessionId)?.controller.context() ?? null,
      uuid: platform.uuid,
    })
    this.review = new ReviewSections({
      ...hostReads,
      sessionContext: (hostId, sessionId) => this.openConversation(hostId, sessionId)?.controller.context() ?? null,
    })
    this.jira = new JiraConnection(hostReads)
    this.conversationResources = new ConversationResources(hostReads, (hostId, sessionId) => this.openConversation(hostId, sessionId))
    this.settingsReads = new HostSettingsReads(hostReads)
    this.atlassianCli = new AtlassianCliConnection(hostReads)
    this.history = new MobilePersonHistory({
      account: () => {
        const organizationId = this.account.isSignedIn ? this.account.organizationId : null
        return { signedIn: this.account.isSignedIn, solusApiId: organizationId ? this.connections.solusApi(organizationId)?.hostId ?? null : null }
      },
      defaultHostId: () => this.registry.hosts()[0]?.id ?? null,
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
      onUnreadRose: (hostId) => this.threads.load(hostId),
    })
    this.registry.onHostRemoved((hostId) => this.cleanUpHost(hostId))
  }

  async load(onLocalReady?: () => void): Promise<void> {
    this.appearance.applySaved()
    await Promise.all([this.registry.load(), this.account.load()]).finally(() => {
      this.presumedScope = null
      this.accountRead = true
    })
    if (this.cachedCatalogScope !== null && this.cachedCatalogScope !== this.sessionCache.scope()) {
      this.registry.clearCached()
      this.connections.disposeAll()
    }
    this.cachedCatalogScope = null
    this.followAccount()
    this.credentialsReadyValue = true
    this.resolveCredentialsReady()
    this.registry.changes.subscribe(() => {
      this.rememberSessionList()
      this.rememberHostCatalog()
    })
    this.rememberHostCatalog()
    onLocalReady?.()
    const reads: Promise<void>[] = [this.account.hostListRead]
    if (this.account.isSignedIn) {
      void this.account.refreshIdentity()
      reads.push(this.account.refreshDirectory())
    }
    await settledWithin(Promise.all(reads), HOST_READ_WAIT_MS)
  }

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
    if (this.registry.restoreCached(saved.scope)) {
      this.cachedCatalogScope = saved.scope
    }
    return saved.hosts
  }

  confirmLastSessionList(): void {
    for (const hostId of this.threads.confirmPresumedHosts()) {
      this.threadList.forgetHost(hostId)
      this.shells.forgetHost(hostId)
    }
  }

  private shellLabel(hostId: string): string {
    return this.connections.nameOf(hostId) ?? this.shells.savedLabelOf(hostId) ?? ''
  }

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
      if (snapshot) this.scheduleHydrateHistory(hostId, prioritizeWarmRecords(snapshot.rows.map(row => row.record)).map(record => record.sessionId))
      this.warmHistory(hostId)
    }
  }

  private rememberSessionList(): void {
    if (!this.accountRead) return
    const value = JSON.stringify({
      scope: this.sessionCache.scope(),
      hosts: this.registry.hosts().map(({ id, hostId, identityKey }) => ({ id, hostId, ...(identityKey && { identityKey }) })),
    })
    if (value === this.lastSessionList) return
    this.lastSessionList = value
    this.platform.storage.setItem(LAST_SESSION_LIST_KEY, value)
  }

  private rememberHostCatalog(): void {
    if (!this.accountRead) return
    this.registry.saveCached(this.sessionCache.scope())
  }

  lastRoute(): LastRoute | null {
    const route = this.storedRoute()
    if (!route || this.registry.host(route.hostId)) return route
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

  get canScanNearby(): boolean {
    return !!this.platform.scanLocalNetwork
  }

  async scanNearby(): Promise<DiscoveredServer[]> {
    const hosts = this.connections.readyConnections().filter((connection) => this.registry.host(connection.hostId)?.uplink?.kind !== 'cloud')
    const [own, fromHosts] = await Promise.all([
      this.platform.scanLocalNetwork?.() ?? [],
      askHostsToDiscover(hosts.map((connection) => () => connection.api.discoverServers())),
    ])
    const found = mergeDiscovered(own, fromHosts)
    this.registry.applyNearby(found)
    return found.filter((server) => !this.registry.host(server.hostId)?.sessionToken)
  }

  preview(url: string): Promise<PreviewResult> {
    return previewHost(this.platform.nativeGet ?? this.platform.fetch, url)
  }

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

  pressSession(hostId: string, sessionId: string): void {
    noteSessionPress(hostId, sessionId)
    if (this.conversations.has(conversationKey(hostId, sessionId))) return
    const thread = this.threads.thread(hostId, sessionId)
    if (!thread) return
    if (thread.cloudOnly || this.connections.state(hostId)?.readiness !== 'ready') {
      this.cloudHistory.prefetch(sessionId, thread.record.provider)
      return
    }
    const cache = this.sessionCache.forHost(hostId)
    const hasHistory = cache.hasHistoryKey(sessionId)
    if (hasHistory !== false) {
      void cache.warmMemory(sessionId).catch(() => {})
    }
    const savedAt = cache.historySavedAt(sessionId)
    const isFresh = savedAt !== undefined && savedAt >= thread.record.lastActivityAt
    if (isFresh || thread.record.status === 'running') return
    const turnLimit = hasHistory === false ? COLD_HISTORY_TURNS : INITIAL_HISTORY_TURNS
    void this.historyPrefetch.prefetch(hostId, thread.record, turnLimit)
  }

  private scheduleHydrateHistory(hostId: string, sessionIds: readonly string[]): void {
    if (!sessionIds.length || this.hydratedHosts.has(hostId) || this.hydrateTimers.has(hostId)) return
    const scope = this.sessionCache.scope()
    const timer = setTimeout(() => {
      this.hydrateTimers.delete(hostId)
      if (this.sessionCache.scope() !== scope) return
      this.hydratedHosts.add(hostId)
      void this.sessionCache.forHost(hostId).hydrateMemory(sessionIds)
    }, 150)
    this.hydrateTimers.set(hostId, timer)
  }

  warmHistory(hostId: string): void {
    clearTimeout(this.warmTimers.get(hostId))
    this.warmTimers.set(hostId, setTimeout(() => {
      this.warmTimers.delete(hostId)
      const records = prioritizeWarmRecords(
        this.threads.threads()
          .filter((thread) => thread.hostId === hostId && !thread.cloudOnly)
          .map((thread) => thread.record),
      )
      void this.historyPrefetch.warmer.warm(hostId, records)
    }, WARM_DELAY_MS))
  }

  conversation(hostId: string, target: Omit<ConversationTarget, 'hostId'>): ConversationStore | null {
    const key = conversationKey(hostId, target.record?.sessionId ?? target.newSession?.sessionId ?? '')
    const existing = this.conversations.get(key)
    if (existing) return existing
    const connection = this.connections.connection(hostId)
    if (!connection) return null
    const store = new ConversationStore({ hostId, ...target }, {
      onSessionView: (sessionId, view) => this.threadList.adoptReadState(hostId, connection, sessionId, view),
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
      reviewSettings: () => this.personal.current(),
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

  moveConversation(store: ConversationStore, hostId: string): ConversationStore | null {
    const { controller } = store
    const record = controller.target.record
    if (!record || hostId === controller.hostId || !this.connections.connection(hostId)) return null
    const earlier = this.conversations.get(conversationKey(hostId, record.sessionId))
    if (earlier) this.closeConversation(earlier)
    const moved = this.conversation(hostId, { record, movedFrom: controller.hostId, carriedTranscript: controller.model })
    if (!moved) return null
    this.saveDraft(hostId, record.sessionId, this.draft(controller.hostId, record.sessionId))
    this.saveDraft(controller.hostId, record.sessionId, '')
    this.closeConversation(store)
    return moved
  }

  knownHostId(hostId: string): string | null {
    return this.registry.host(hostId) ? hostId : null
  }

  followContinuation(store: ConversationStore): ConversationStore | null {
    const { continuation, run } = store.controller
    const key = continuedKey(run.sessionId, continuation)
    if (!key || !continuation || this.followedContinuations.has(key)) return null
    const hostId = this.knownHostId(continuation.targetHostId)
    const moved = hostId ? this.moveConversation(store, hostId) : null
    if (moved) this.followedContinuations.add(key)
    return moved
  }

  openConversation(hostId: string, conversationId: string): ConversationStore | null {
    return this.conversations.get(conversationKey(hostId, conversationId)) ?? null
  }

  observeConversation(store: ConversationStore): () => void {
    const { controller } = store
    const wasRecent = this.recent.get(store)
    if (wasRecent) {
      wasRecent()
      this.recent.delete(store)
      controller.resume()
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
      controller.retain()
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
      if (this.recent.size > 12) this.closeConversation(this.recent.keys().next().value!)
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

  saveDraft(hostId: string, conversationId: string, text: string): void {
    if (text) this.platform.storage.setItem(draftKey(hostId, conversationId), text)
    else this.platform.storage.removeItem(draftKey(hostId, conversationId))
  }

  dispose(): void {
    for (const timer of this.warmTimers.values()) clearTimeout(timer)
    this.warmTimers.clear()
    for (const timer of this.hydrateTimers.values()) clearTimeout(timer)
    this.hydrateTimers.clear()
    this.hydratedHosts.clear()
    for (const store of this.conversations.values()) this.closeConversation(store)
    this.conversations.clear()
    this.accountSync.dispose()
    this.history.dispose()
    this.connections.disposeAll()
  }

  newSessionId(): string {
    return this.platform.uuid()
  }

  private startSession(hostId: string, workingDirectory: string, prompt: string): string {
    const sessionId = this.newSessionId()
    const store = this.conversation(hostId, { newSession: { sessionId, provider: this.personal.current().activeAgent, workingDirectory } })
    if (!store) throw new Error('This host cannot be reached now.')
    rememberNewThreadTarget(hostId, { sessionId, provider: store.controller.run.provider, workingDirectory: store.controller.run.workingDirectory })
    void store.controller.send(prompt).catch(() => undefined)
    return sessionId
  }

  private async settingsFor(hostId: string): Promise<RunSettings> {
    if (!this.modelProfiles.has(hostId)) {
      const connection = this.connections.connection(hostId)
      if (connection) {
        const profiles = readModelProfiles(connection.api).catch(() => {})
        this.modelProfiles.set(hostId, profiles)
      }
    }
    return this.personal.runSettings()
  }

  private followAccount(): void {
    const scope = this.sessionCache.scope()
    if (this.sessionCacheScope !== undefined && this.sessionCacheScope !== scope) {
      this.directoryOpens = new WeakMap()
      for (const store of this.conversations.values()) this.closeConversation(store)
      this.conversations.clear()
      this.shells.reset()
      this.warmedShells.clear()
      for (const timer of this.warmTimers.values()) clearTimeout(timer)
      this.warmTimers.clear()
      this.historyPrefetch.warmer.stop()
      this.sessionCache.reset()
      for (const timer of this.hydrateTimers.values()) clearTimeout(timer)
      this.hydrateTimers.clear()
      this.hydratedHosts.clear()
      for (const hostId of new Set([...this.registry.hosts().map((host) => host.id), ...this.threads.hostIds()])) {
        this.threads.forgetHost(hostId)
        this.threadList.forgetHost(hostId)
        this.threadList.forgetQueued(hostId)
      }
      this.pullRequests.forgetScope()
      this.pullRequestChoices.forgetScope()
      this.pullRequestDiffs.forgetScope()
      this.pullRequestGuides.forgetScope()
      this.pullRequestArtifacts.forgetScope()
      this.files.forgetScope()
      this.issues.forgetScope()
      this.issueRecords.forgetScope()
      this.git.forgetScope()
      this.review.forgetScope()
      this.repositoryPins.forgetScope()
      this.jira.forgetScope()
      this.conversationResources.forgetScope()
      this.settingsReads.forgetScope()
      this.atlassianCli.forgetScope()
    }
    this.sessionCacheScope = scope
    this.rememberSessionList()
    this.threads.selectOrganization(this.account.organizationId)
    const account = this.account.syncAccount
    if (account !== undefined) this.accountSync.followAccount(account, this.account.user.isPaused)
    this.followCloudSessions()
    this.history.chooseHome()
  }

  private followCloudSessions(): void {
    const organizationId = this.account.isSignedIn ? this.account.organizationId : null
    const previousId = this.cloudSessions.connectionId
    this.cloudSessions.follow(organizationId ? this.connections.solusApi(organizationId) : null)
    if (previousId && !this.account.isSignedIn) this.connections.dispose(previousId)
  }

  private reachableHosts(): ReachableHost[] {
    const hosts: ReachableHost[] = []
    for (const host of this.registry.hosts()) {
      if (this.connections.state(host.id)?.readiness !== 'ready') continue
      const connection = this.connections.connection(host.id)
      if (connection) hosts.push({ hostId: host.id, api: connection.api })
    }
    return hosts
  }

  private cleanUpHost(hostId: string): void {
    for (const store of this.conversations.values()) {
      if (store.controller.hostId !== hostId) continue
      this.closeConversation(store)
    }
    this.shells.forgetHost(hostId)
    this.warmedShells.delete(hostId)
    clearTimeout(this.warmTimers.get(hostId))
    this.warmTimers.delete(hostId)
    clearTimeout(this.hydrateTimers.get(hostId))
    this.hydrateTimers.delete(hostId)
    this.hydratedHosts.delete(hostId)
    this.threads.forgetHost(hostId)
    this.historyPrefetch.warmer.cancel(hostId)
    this.sessionCache.forgetHost(hostId)
    this.runHosts.forgetHost(hostId)
    this.threadList.forgetHost(hostId)
    this.threadList.forgetQueued(hostId)
    this.hostSettings.forgetHost(hostId)
    this.settingsSync.forgetHost(hostId)
    this.forwardedHosts.forgetHost(hostId)
    this.projects.forgetHost(hostId)
    this.hostAccess.forgetHost(hostId)
    this.hostReach.forgetHost(hostId)
    this.devices.forgetHost(hostId)
    this.browser.forgetHost(hostId)
    this.accountSync.forgetHost(hostId)
    this.pullRequests.forgetHost(hostId)
    this.pullRequestDiffs.forgetHost(hostId)
    this.pullRequestGuides.forgetHost(hostId)
    this.pullRequestArtifacts.forgetHost(hostId)
    this.reviewDrafts.forgetHost(hostId)
    this.pullRequestChoices.forgetHost(hostId)
    this.issues.forgetHost(hostId)
    this.issueRecords.forgetHost(hostId)
    this.issueCommentDrafts.forgetHost(hostId)
    void this.offlineCache.forgetHost(hostId)
    this.files.forgetHost(hostId)
    this.git.forgetHost(hostId)
    this.review.forgetHost(hostId)
    this.repositoryPins.forgetHost(hostId)
    this.jira.forgetHost(hostId)
    this.conversationResources.forgetHost(hostId)
    this.settingsReads.forgetHost(hostId)
    this.atlassianCli.forgetHost(hostId)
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
