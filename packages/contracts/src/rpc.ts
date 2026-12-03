// ─── RPC method/topic registry ───
//
// Single source of truth for every request name in the Solus client/server
// protocol. Host events are declared separately in `host-events.ts`.
//
// The renderer calls a host-addressed API handle. The preload
// (or web client) wraps each call into a single envelope `{ method, args }`
// sent on one channel (`solus:rpc` for Electron, `/ws` JSON frames for web).
//
// To add a new method, add the name here and register a handler against
// `SolusServer`.
import type { DispatchRepository } from './types'

/** Maximum decoded size of one attachment uploaded across a host boundary. */
export const MAX_ATTACHMENT_UPLOAD_BYTES = 10 * 1024 * 1024

export interface AttachmentUploadRequest {
  name: string
  mime: string
  dataUrl: string
}

/** Ask for permission to stream one file to the host over HTTP. The bytes do
 *  not cross the RPC: base64 in a WebSocket frame cannot carry a 50 MB video. */
export interface AttachmentUploadTokenRequest {
  name: string
  mime: string
  /** Exact byte count. The upload route refuses a body of any other length. */
  size: number
  /** Stage the bytes until the client keeps them for a prompt. */
  pending?: boolean
}

export interface AttachmentUploadTokenResult {
  /** `POST` the raw bytes here, relative to the host origin. No other auth. */
  relativeUrl: string
  /** Where the file will be once the upload succeeds. */
  hostPath: string
  expiresAt: number
  /** A URL that supports HEAD (verify), POST (keep) and DELETE (discard). */
  pendingUrl?: string
}

export interface AssetCreateUrlRequest {
  /** Existing host path authored by an agent. Mutually exclusive with assetId. */
  path?: string
  /** Content-addressed asset created through assetUpload. */
  assetId?: string
  /** Serve a file in the checkout or this draft/session’s upload folder as a download. */
  download?: boolean
  /** Checkout root for a download from Files. */
  cwd?: string
  /** Suggested filename for a stored attachment or a video. */
  name?: string
}

/** A file uploaded to the session the call names: what its transcript shows, signed for anyone who may read that transcript. */
export interface SessionAttachmentUrlRequest {
  /** The host path the transcript names, in the session's upload folder. */
  path: string
  /** Suggested filename for a download or a video. */
  name?: string
  download?: boolean
}

export interface AssetCreateUrlResult {
  imageDimensions?: { width: number; height: number }
  relativeUrl: string
  expiresAt: number
}

export interface AssetFindUrlRequest {
  /** Existing host paths in preference order. The first servable file wins. */
  paths: string[]
}

export interface AssetFindUrlResult extends AssetCreateUrlResult {
  /** The candidate that was served. */
  path: string
}

export type AssetUploadRequest = AttachmentUploadRequest

export interface AssetUploadResult {
  id: string
  uri: string
  mime: string
  size: number
}

/** A session repository is binary: the RPC opens a transfer, and the file comes as one HTTP stream. */
export interface SessionRepositoryBundleRequest { sessionId: string; have: string | null }
export type SessionRepositoryBundleResult =
  /** `downloadSecret` admits one `GET /session-bundles/<transferId>` stream of the file. */
  | { state: 'ready'; transferId: string; size: number; head: string; downloadSecret: string }
  | { state: 'current'; head: string | null }
  | { state: 'diverged'; head: string | null }
  | { state: 'no-repository' }
  | { state: 'commit-failed' }
export interface SessionPrepareRequest {
  sessionId: string
  knownHead: string | null
  sourceHostId?: string
  repository?: DispatchRepository
  /** A push this host received (`sessionRepositoryReceive`): the sync reads it instead of dialing a source. */
  receivedTransferId?: string
}
export type SessionSyncFailure =
  | 'provider-unavailable' | 'seat-required' | 'model-unavailable' | 'provider-too-old'
  | 'source-offline' | 'no-repository' | 'not-signed-in' | 'commit-failed' | 'no-project-checkout' | 'diverged'
  | 'code-restore' | 'thread-conflict' | 'interrupted' | 'failed'
export type SessionPrepareResult =
  | { state: 'current'; head: string | null }
  | { state: 'started' }

export const RPC_INVOKE_METHODS = [
  // Lifecycle / window
  'start',
  'isVisible',
  'getAppGlobalShortcuts',
  'setAppGlobalShortcuts',
  'restartApp',
  'serverGetCapabilities',

  // Sessions / agent
  'watchSession',
  'unwatchSession',
  'prompt',
  'sessionPrepare',
  'sessionRepositoryBundle',
  'sessionRepositoryReceive',
  'sessionNewerCopy',
  'sessionContinuationTargets',
  'sessionContinue',
  'sessionContinueCancel',
  'sessionContinuationDismiss',
  'retry',
  'stopSession',
  'stopSessionTurn',
  'stopBackgroundTasks',
  'stopSessionSubagent',
  'continueSetupLocally',
  'resetSession',
  'acceptPlan',

  // Agent conversations (cards drive sessions no client is looking at)
  'createHeadlessSession',
  'forkSessionFromResponse',
  'promptHeadlessSession',
  'decideSessionPlan',
  'readSessionExchanges',
  'decidePendingPlan',
  'answerSessionRequest',
  'releaseSessionRateLimit',
  'sessionRequestRemind',

  // Permission / interaction
  'respondPermission',
  'respondQuestion',
  'rateLimitDecision',
  'cancelQueuedPrompt',
  'editQueuedPrompt',
  'sessionQueue',
  'sessionQueueChange',
  'sessionSuggestions',
  'sessionSuggest',
  'sessionSuggestionWithdraw',
  'sessionSuggestionDecide',
  'writePlanFile',

  // Files / media
  'saveFileDialog',
  'openExternal',
  'openInFileManager',
  'openDesktopFile',
  'openWorkspaceTarget',
  'resolveTerminal',
  'attachFiles',
  'pickAttachmentFolder',
  'attachFilePaths',
  'attachUpload',
  'attachUploadToken',
  'assetUpload',
  'assetCreateUrl',
  'assetFindUrl',
  'sessionAttachmentUrl',
  'takeScreenshot',
  'pasteImage',
  'transcribeAudio',
  'voiceStreamStart',
  'voiceStreamFeed',
  'voiceStreamFinish',
  'voiceStreamCancel',
  'warmTranscription',
  'voiceModelStatus',
  'voiceModelRetry',
  'logVoiceTranscription',
  'searchFiles',
  'listIgnoredProjectFiles',
  'setWorktreeIncluded',
  'readWorktreeIncludedFiles',
  'searchProjectContents',
  'listDirectory',
  'createDirectory',
  'mutateHostPath',
  'readProjectFile',
  'listProjectFiles',
  'mutateProjectFile',
  'writeFile',
  'updateAgentFiles',

  // Code intelligence
  'codeIntelSymbolAt',
  'codeIntelReferences',
  'codeIntelDocs',
  'codeIntelStatus',
  'codeIntelInstall',
  'codeIntelReindex',

  // Sessions / plans / projects
  'bindRuntimeSession',
  'sessionRecordUpsert',
  'workspaceProjectList',
  'workspaceProjectAdd',
  'workspaceProjectRemove',
  'workspaceProjectUpdate',
  'sessionDirectoryOpen',
  'sessionShellOpen',
  'codebaseList',
  'codebaseSave',
  'codebaseMembers',
  'codebaseScanFolder',
  'sessionAttachFolder',
  'sessionDetachFolder',
  'taskFolderOf',
  'sessionAddRepositoryWorktree',
  'sessionWorktreeCandidates',
  'loadSession',
  'loadSessionSubagent',
  'loadSessionPage',
  'loadSessionToolInputs',
  'artifactFrameHeightReport',
  'mcpAppRead',
  'mcpAppLiveRead',
  'mcpAppToolInfo',
  'mcpAppCallTool',
  'mcpAppReadResource',
  'mcpAppUpdateModelContext',
  'loadSessionPreview',
  'loadSessionMessageWindow',
  'sessionWorkspace',
  'getSessionInfo',
  'getSessionInfos',
  'describeSession',
  'generateSessionMetadata',
  'ensureBackgroundSessionTitle',
  'setSessionTitle',
  'setSessionBranch',
  'sessionPullRequestWatch',
  'sessionArtifactsList',
  'sessionTree',
  'sessionLineageHistory',
  'sessionMergeBackPrompt',
  'listRecentProjects',
  'trackRecentProject',
  'listPlans',
  'loadPlanContent',
  'getThreadGoal',
  'setThreadGoal',
  'clearThreadGoal',
  'compactSession',
  'loadPlanAnnotations',
  'savePlanAnnotations',
  'toggleBookmarkPlan',

  // Editor integration
  'detectEditors',

  // Plugins
  'getPluginCommands',

  // Worktree / diff / git
  'worktreeListProject',
  'managedWorktreesList',
  'managedWorktreeRemove',
  'managedWorktreeSizes',
  'diff',
  'diffFileContents',
  'diffStats',
  'diffStatsBatch',
  'listTurnSnapshots',
  'gitRunAction',
  'gitDiscard',
  'gitSync',
  'gitCheckoutBranch',
  'worktreeBranches',
  'worktreeRestore',
  'continueInWorktree',
  'decideWorktreeOffer',
  'checkoutSnapshot',
  'gitRefreshState',
  'gitIdentity',
  'gitRegisterEnvironment',
  'gitRepositoryStatus',
  'gitInitRepository',
  'githubPublishRepository',
  'projectConfigLoad',
  'projectConfigSave',
  'listProjects',
  'listProjectIdentities',
  'agentHistoryProjects',
  'resolveDispatchHistoryRoots',
  'deleteProject',
  'untrackProject',

  // Skills (skills.sh registry — opt-in install across active providers)
  'skillsSearch',
  'skillsFromSource',
  'skillsInstall',
  'skillsList',
  'skillsRemove',

  // Pinned sessions (sidebar pins persisted to ~/.solus/pinned-sessions.json)
  'pinnedSessionsList',
  'togglePinnedSession',

  // Read state. Server-owned so every client agrees on what has been read;
  // the host broadcasts `session.readStateChanged` after the write.
  'setSessionReadState',

  // A person's history (docs/plans/person-state.md): kept in the person's home.
  'personHistoryRecord',
  'personHistoryList',

  // Client activity lease: foreground heartbeat gating host freshness work
  'activityLease',

  // The phone's iOS Live Activity: the host reports its rows to the control plane (docs/plans/live-activity-push.md)
  'liveActivityRegister',
  'liveActivityUnregister',

  // Connections (server-side multi-client + pairing)
  'connectionsListEndpoints',
  'connectionsGeneratePairToken',
  'connectionsListSessions',
  'hostsAddOverSsh',
  'hostsListForwarded',
  'hostsUnlockForwarded',
  'hostsListWslDistros',
  'hostsListSshConfigHosts',
  'hostsAddWsl',
  'hostsRemoveForwarded',
  'hostsLinkForwarded',
  // The hosts the owner connected to themselves, while signed out (plans/031 D7)
  'hostsPair',
  'hostsListPaired',
  'hostsLinkedSessionPage',
  // Approval requests from machines that ask to pair (docs/plans/add-machine-card.md)
  'hostsPairApprovals',
  'hostsPairApprovalDecide',
  'hostsPairClient',
  'hostsForget',
  'hostListRead',
  'hostListPut',
  'hostListRemove',
  'connectionsListDevices',
  // Outside apps that use this host's tools over MCP (plans/035 §10)
  'connectionsAppEndpoint',
  'connectionsCreateAppPairingCode',
  'connectionsTestAppAddress',
  'connectionsSetTailscaleFunnel',
  'connectionsReadAppSignIn',
  'connectionsDecideAppSignIn',
  'connectionsRevokeDevice',
  'connectionsGetServerInfo',
  'connectionsSetRemoteAccess',
  'connectionsGetTailscaleServe',
  'connectionsEnableTailscaleServe',
  'connectionsDisableTailscaleServe',
  'connectionsSetTrustLocalNetwork',
  // The next access token on an open socket (docs/adr/0001-standard-authentication.md rule 4)
  'authRenew',
  // A signed-in client's account token on a route that did not dial with it: the host keeps the person's delegation (ADR 0001 §6 item 5)
  'accountPresent',
  'solusApiRequest',
  // Introductions: hosts this host's agents reach with no account (docs/plans/host-reach.md §4)
  'hostIntroductionsList',
  'hostIntroductionIssue',
  'hostIntroductionAccept',
  'hostIntroductionForget',
  'hostIntroductionAllow',
  // Personal Uplink: the host's registration to the owner's Solus account, and its tunnel (local-only)
  'uplinkRegister',
  'uplinkLink',
  'uplinkUnlink',
  'uplinkStatus',
  // The host tests its own connection (docs/plans/host-readiness.md)
  'hostSelfTest',
  // Organization scope (docs/plans/organization-scope.md): this host's standing, its Insights opt-ins, and publication
  'hostOrganizations',
  'hostPolicy',
  'hostSetInsightsOptIn',
  // Cloud sharing (docs/plans/cloud-sharing.md): a Local work read from its host, uploaded to the Solus API, then removed
  'workExportForCloud',
  'workMarkMoved',
  'workUpload',
  // Sharing: who may open one session or work on this host
  'shareGet',
  'shareSet',
  'shareSetLink',
  // The origin a resource's share link names (docs/plans/host-sharing.md §2)
  'shareLinkOrigin',
  // Provider seats: a member's own Claude or Codex login on this host
  'claudeAutoModeRestriction',
  'providerInstanceStatus',
  'providerInstanceSignIn',
  'providerInstanceSubmitCode',
  'providerInstanceCancelSignIn',
  'providerInstanceSignOut',
  'providerInstancesGet',
  'providerInstancesWrite',
  'seatList',
  'seatConnectStart',
  'seatConnectSubmitCode',
  'seatConnectCancel',
  'seatConnectToken',
  'seatDisconnect',
  'seatRemove',
  // Agent sign-ins beyond the seat: Claude Design and one MCP server's OAuth, in the caller's seat
  'agentAuthStart',
  'agentAuthSubmit',
  'agentAuthCancel',
  'agentAuthSignOut',
  // Integrations (docs/plans/mcp-integrations.md): remote MCP servers this host knows, the catalog, and the probe
  'integrationCatalogList',
  'integrationProbe',
  'integrationList',
  'integrationGet',
  'integrationCreate',
  'integrationUpdate',
  'integrationRemove',
  'integrationPlace',
  'integrationTools',
  'integrationFacts',
  'integrationProcessStart',
  'integrationProcessStop',
  'integrationFoundList',
  'integrationDiscover',
  'integrationFoundAdd',
  'integrationFoundTest',
  'integrationFoundChange',
  'integrationPromptList',
  'integrationPromptGet',
  'integrationResourceList',
  'integrationResourceAttach',
  'integrationResourceWatchList',
  'integrationResourceWatchStop',
  'mcpTaskList',
  'mcpTaskCancel',
  'mcpTaskAnswer',
  'integrationConnectionList',
  'integrationConnectStart',
  'integrationConnectSubmit',
  'integrationConnectCancel',
  'integrationDisconnect',
  'integrationCliSetup',
  // Agent profile: a person's instructions, skills, and MCP servers on this host (plans/020-agent-profile.md)
  'agentProfileRead',
  'agentProfileApply',
  'agentProfilePull',
  'agentProfileStatus',
  'agentProfileDocumentGet',
  'agentProfileDocumentPatch',
  // The host's copy of a person's settings (docs/plans/personal-settings-source.md)
  'personalSettingsGet',
  'personalSettingsPatch',
  'personalSettingsChanged',
  'personalSettingsSyncSet',
  // Presence: who is here, what they are looking at, and whether they are typing
  'presenceSnapshot',
  'presenceSetFocus',
  'presenceSetComposing',
  'presenceSetEditing',

  // Host config — the tier that follows a user between clients
  'typeSafeKeyStatus',
  'typeSafeKeySet',
  'vaultKeyStatus',
  'vaultKeySave',
  'vaultKeyDisconnect',
  'configGet',
  'configUpdate',

  'textGenerationSettingsGet',
  'otelSettingsGet',
  'discoverServers',
  'setProjectsBaseDirectory',
  'setupInstallAgentCli',
  'setupCheckAgentAuth',
  'setupListGithubRepos',
  'setupCloneProject',
  'setupSyncProject',
  'setupAdoptProject',
  'setupCreateProject',
  'setupHostReadiness',
  'setupInstallGit',
  'setupInstallGh',
  'setupSetGitIdentity',
  'setupCheckSshAccess',
  'setupAuthorizeGhCli',
  'setupInstallGitCredentialHelper',

  // Host and provider updates: the host's own release check and its CLIs'
  'hostUpdateStatus',
  'hostCheckForUpdates',
  'hostInstallUpdate',
  'hostCancelUpdate',

  // Model list: the host's copy of the published model profiles
  'modelProfilesStatus',
  'modelProfilesRefresh',
  'modelProfilesCheck',

  // Attention (server-side per-session needs-attention state; outlives clients)
  'listAttention',

  // Notifications hub: the caller's own notifications at this home (plans/015)
  'notificationsCapability',
  'notificationsList',
  'notificationsCount',
  'notificationsSetRead',
  'notificationsSetArchived',

  // Folio / works
  'duplicateWork',
  'linkWorkSession',
  'worksExport',
  'loadWorkAnnotations',
  'applyWorkComment',
  'markWorkCommentRead',
  'readWorkExternalComments',
  'refreshWorkExternalComments',
  'sendWorkExternalComment',
  'agentSaveWork',
  'loadWorkRevisions',
  'loadWorkRevision',
  'restoreWorkRevision',
  'workReviewGet',
  'workReviewRequest',
  'workReviewRemove',
  'workReviewDecide',
  'workReviewInbox',
  'workReviewStates',
  'workLiveOpen',
  'workLivePush',
  'workLiveAwareness',
  'workLiveClose',
  'setWorkPinned',

  // Upstream doc mirror for works (Confluence pages, Google Docs)
  'docProviderStatuses',
  'docDestinations',
  'publishWork',
  'pullWorkUpstream',
  'refreshWorkUpstream',
  'unlinkWorkUpstream',
  'publishPlan',
  'pullPlanUpstream',
  'refreshPlanUpstream',
  'unlinkPlanUpstream',
  'importDocFromUrl',

  // Google Drive integration
  'googleStatus',
  'googleConnect',
  'googleDisconnect',

  // Atlassian site credentials (Confluence docs + Jira tasks)
  'atlassianStatus',
  'atlassianStartOAuth',
  'atlassianCancelOAuth',
  'atlassianConnectApiToken',
  'atlassianDisconnect',
  'atlassianJiraProjects',

  // Git provider (code-host) auth
  'providerStatus',
  'providerConnect',
  'providerCancelConnect',
  'providerDisconnect',
  'githubExportCredential',
  'providerViewer',
  'providerRepositories',

  // PR review mode (read PRs, enter review, comment, threads)
  'prList',
  'prListProjects',
  'prFilterOptions',
  'prSetInterest',
  'prRepository',
  'prGuideMetadata',
  'prOpenReview',
  'prGetDiff',
  'prGetDiffFileContents',
  'prPrepareCheckout',
  'prGetDetail',
  'prUpdate',
  'prReact',
  'prGetOverview',
  'prChangedFiles',
  'prListThreads',
  'prListComments',
  'prListCommits',
  'prGetStack',
  'prListReviewers',
  'prListReviewerCandidates',
  'prRequestReviewers',
  'prRemoveRequestedReviewer',
  'prListLabelCandidates',
  'prSetLabels',
  'prUpdateLifecycle',
  'prSubmitReview',
  'prAddIssueComment',
  'prDeleteIssueComment',
  'prInterdiff',
  'prReplyThread',
  'prResolveThread',
  'prUnresolveThread',
  'prGenerateGuides',
  'prMerge',
  'prEnableAutoMerge',
  'prDisableAutoMerge',
  'prUpdateBranch',
  'prRevert',
  'prMergeStack',
  'prEnableStackAutoMerge',
  'prDisableStackAutoMerge',
  'prMediaUrl',
  'prPendingWorkflowRuns',
  'prApproveWorkflowRuns',
  'prViewedFiles',
  'prSetFilesViewed',
  'prPrepareConflictResolution',
  'prRefresh',

  // Review guide (guided walkthrough)
  'getReviewContext',
  'generateGuide',
  'requestReviewGuide',
  'reviewGuideStatus',
  'prGuideStatuses',
  'cancelGenerateGuide',
  'readGuide',
  'readReviewState',
  'writeReviewState',

  // Review lens (one generated HTML artifact per review target)
  'readReviewLens',
  'prLensRevisions',
  'requestReviewLens',
  'editReviewLens',
  'cancelReviewLens',
  'restoreReviewLens',
  'updateReviewLensComments',
  'postReviewLensComment',
  'retractReviewLensComment',

  // Tasks (provider-owned: docs/plans/provider-owned-tasks.md)
  'issuesSourceOptions',
  'issuesSearch',
  'issuesList',
  'issuesSearchComments',
  'issuesGet',
  'issuesReact',
  'issuesTemplates',
  'issuesResolve',
  'issuesAttachments',
  'issuesCreate',
  'issuesUpdate',
  'issuesMove',
  'issuesDelete',
  'issuesMarkRead',
  'issuesComment',
  'issuesRetryComment',
  'issuesDeleteComment',
  'issuesListAssigneeCandidates',
  'issuesLinkSession',
  'issuesUnlinkSession',
  'issuesForSession',
  'issuesPrepareForSession',
  'issuesSnapshot',
  'issuesLink',
  'issuesUnlink',
  'issuesLinkedTo',
  'issuesAttachArtifact',

  // Host outbox (cross-host writes, ferried by clients — ADR-0007)
  'outboxList',
  'outboxAck',
  'outboxApply',

  // Automations (run-now; CRUD + run history)
  'automationCreate',
  'automationList',
  'automationRead',
  'automationUpdate',
  'automationDelete',
  'automationSetEnabled',
  'automationRun',
  'automationCancel',
  'automationListRuns',
  'automationRecentRuns',
  'automationReadRun',

  // Apps (docs/plans/apps.md §10)
  'appList',
  'appRead',
  'appUi',
  'appIcon',
  'appCall',
  'appStop',
  'appStart',
  'appDelete',
  'appVersions',
  'appVersionDiff',
  'appActivate',
  'appSchedules',
  'appScheduleSet',
  'appScheduleRun',
  'appScheduleCalendar',
  'appSecretSet',
  'appConfigSet',
  'appWebhooks',
  'appWebhookRotateSecret',
  'appCalls',
  'appSessions',
  'appSessionLink',
  'appSessionUnlink',
  'appRevisions',
  'appRevisionDiff',
  'appStepSource',
  'appDeploy',
  'appBuildLog',
  'appDeployPreflight',
  // A deployment: the published copy of an app (docs/plans/app-deploy.md)
  'appPublish',
  'appUnpublish',
  'appDeployment',
  'appDeploymentLogs',
  'appPublishPlaces',
  'appTailscaleKeySet',
  // The container of another Solus's app, on this host (docs/plans/app-deploy.md §8.5)
  'appContainerRun',
  'appContainerStatus',
  'appContainerLogs',
  'appContainerRemove',
  'appContainerManage',
  'appSetAgentAccess',
  'appSetOperationAgentSetting',
  'appUpdate',
  'appCallRead',
  'appMetrics',
  'appCallStats',
  'appRuns',
  'appRunRead',
  'appRunTerminate',
  'appRunRetry',
  'appRunDismiss',
  'appSignals',
  'appSignalOccurrences',
  'appSignalActionSave',
  'appSignalActionDelete',
  'appFiles',
  'appFileRemove',
  'appModelCalls',
  'appModelCallRead',
  'appModelCallCancel',
  // Webhooks (docs/plans/webhooks.md §5): pause is the `enabled` field through webhookUpdate
  'webhookList',
  'webhookRead',
  'webhookCreate',
  'webhookUpdate',
  'webhookDelete',
  'webhookRotate',
  'webhookListDeliveries',
  'webhookReadDelivery',
  'webhookReplay',
  'webhookSendTest',
  'webhookDryRun',
  'hostWebhookSettingsRead',
  'hostWebhookSettingsUpdate',
  // The private card of request_secret (docs/plans/webhooks.md §3.6)
  'secretRequestAnswer',
  // Organization admins, on the Solus API (docs/plans/webhooks.md §2.7)
  'webhookAdminList',
  'webhookAdminPause',
  'webhookAdminResume',


  // PR checks cache + renderer activity hint
  'prChecks',

  // Subscription quota per agent provider
  'usageLimits',
  'usageWatch',
  'usageUnwatch',
  'hostResources',
  'hostLoadWatch',
  'hostLoadUnwatch',
  'runningServersList',
  'runningServersWatch',
  'runningServersCheckoutRoots',
  'runningServersUnwatch',
  'runningServerTunnel',
  'portForwardTunnel',
  'runningServerStop',
  'hostTelemetrySubscribe',
  'hostTelemetryUnsubscribe',

  // Browser (viewing and driving a running UI at a chosen viewport)
  'browserRuntimeStatus',
  'browserRuntimeInstall',
  'browserListTargets',
  'browserListPages',
  'browserOpen',
  'browserClose',
  'browserNavigate',
  'browserSetViewport',
  'browserSetAppearance',
  'browserSetZoom',
  'browserAnswerBasicAuth',
  'browserAnswerDialog',
  'browserFileUploadToken',
  'browserAnswerFileChooser',
  'browserSnapshot',
  'browserInteract',
  'browserAttachSurface',
  'browserDetachSurface',
  'browserReportSurface',
  'browserClearProfile',
  'browserSubscribeFrames',
  'browserUnsubscribeFrames',
  'browserSetFrameCaps',
  'browserCaptureEvidence',
  'browserAttachCapture',
  'browserRecordingStart',
  'browserRecordingStop',
  'browserEvidenceOptions',
  'browserOpenDevTools',
  'browserSetAnnotationTool',
  'browserAnnotationState',
  'browserAnnotate',
  'browserListProfiles',
  'browserCreateProfile',
  'browserRenameProfile',
  'browserDeleteProfile',
  'browserSetDefaultProfile',
  'browserListCookieSources',
  'browserRequestCookieAccess',
  'browserImportCookies',

  // Native devices (docs/plans/native-devices.md): simulators and emulators on this host or its SSH device hosts
  'deviceState',
  'deviceList',
  'deviceToolInspect',
  'deviceDetail',
  'deviceConfigure',
  'deviceHostSave',
  'deviceHostRemove',
  'deviceHostTest',
  'deviceToolUpdate',
  'deviceHostRetry',
  'devicePair',
  'deviceOpen',
  'deviceClose',
  'deviceShutdown',
  'deviceAction',
  'deviceStreamUrl',
  'deviceScreenshot',
  'deviceControlAcquire',
  'deviceControlRelease',
  'deviceControlResume',
  'deviceInstall',
  'deviceBuildRemove',
  'deviceProjectDetect',
  'deviceSigningTeams',
  'deviceRunStart',
  'deviceRunCancel',
  'deviceRunLog',

  // Observability / Insights (metrics.db query engine)
  'metricsQuery',
  'metricsRunSql',
  'metricsTurnPage',
  'metricsTurnListingSummary',
  'metricsValidateSql',
  'metricsCompileNl',
  'metricsSchema',
  'metricsDistinctValues',
  'metricsListSavedQueries',
  'metricsSaveQuery',
  'metricsDeleteQuery',
  'metricsSessionSummary',
  'metricsTurnTrace',
  'metricsListTurnFlags',
  'metricsSetTurnFlag',
  'metricsClearTurnFlag',
  'logFilePath',
] as const

export type RpcInvokeMethod = (typeof RPC_INVOKE_METHODS)[number]
export type RpcMethod = RpcInvokeMethod

export interface RpcEnvelope {
  method: RpcMethod
  args: unknown[]
}
