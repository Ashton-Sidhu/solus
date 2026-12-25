import { z } from 'zod'
import type { RpcMethod } from './rpc'
import type { ResourceRole, ShareResourceKind } from './sharing'


type Prefixes<S extends string> = S extends `${infer Head}.${infer Tail}` ? Head | `${Head}.${Prefixes<Tail>}` : S

export const HOST_USE = 'host.use'

const PERMISSION_OF_METHOD = {
  isVisible: 'host.local.window',
  getAppGlobalShortcuts: 'host.local.window',
  setAppGlobalShortcuts: 'host.local.window',
  restartApp: 'host.local.window',
  openInFileManager: 'host.local.window',
  openDesktopFile: 'host.local.window',
  attachFiles: 'host.local.window',
  pickAttachmentFolder: 'host.local.window',
  attachFilePaths: 'host.local.window',
  takeScreenshot: 'host.local.window',
  pasteImage: 'host.local.window',
  connectionsSetRemoteAccess: 'host.local.reach',
  connectionsGetTailscaleServe: 'host.connect',
  connectionsEnableTailscaleServe: 'host.local.reach',
  connectionsSetTailscaleFunnel: 'host.local.reach',
  connectionsDisableTailscaleServe: 'host.local.reach',
  connectionsSetTrustLocalNetwork: 'host.local.reach',
  connectionsGeneratePairToken: 'host.local.reach',
  hostsAddOverSsh: 'host.local.reach',
  hostsListForwarded: 'host.local.reach',
  hostsUnlockForwarded: 'host.local.reach',
  hostsListWslDistros: 'host.local.reach',
  hostsListSshConfigHosts: 'host.local.reach',
  hostsAddWsl: 'host.local.reach',
  hostsRemoveForwarded: 'host.local.reach',
  hostsPair: 'host.local.reach',
  hostsListPaired: 'host.local.reach',
  hostsLinkedSessionPage: 'host.local.reach',
  hostsPairApprovals: 'host.local.reach',
  hostsPairApprovalDecide: 'host.local.reach',
  hostsPairClient: 'host.local.reach',
  hostsForget: 'host.local.reach',
  hostListRead: 'host.admin',
  hostListPut: 'host.admin',
  hostListRemove: 'host.admin',
  hostAccountConnect: 'host.admin',
  hostAccountDisconnect: 'host.admin',
  hostAddressSharingGet: 'host.admin',
  hostAddressSharingSet: 'host.admin',
  uplinkRegister: 'host.local.reach',
  connectionsListDevices: 'host.admin',
  connectionsAppEndpoint: HOST_USE,
  connectionsCreateAppPairingCode: HOST_USE,
  connectionsTestAppAddress: HOST_USE,
  connectionsReadAppSignIn: HOST_USE,
  connectionsDecideAppSignIn: HOST_USE,
  connectionsRevokeDevice: 'host.admin',
  hostIntroductionsList: 'host.local.reach',
  hostIntroductionIssue: 'host.local.reach',
  hostIntroductionAccept: 'host.local.reach',
  hostIntroductionForget: 'host.local.reach',
  hostIntroductionAllow: 'host.local.reach',
  configUpdate: 'host.admin',
  environmentNameSet: 'host.admin',
  setProjectsBaseDirectory: 'host.admin',
  deleteProject: 'host.admin',
  agentHistoryProjects: 'host.admin',
  hostCheckForUpdates: 'host.admin',
  hostInstallUpdate: 'host.admin',
  hostCancelUpdate: 'host.admin',
  modelProfilesRefresh: 'host.admin',
  setupInstallAgentCli: 'host.admin',
  setupInstallGit: 'host.admin',
  setupInstallGh: 'host.admin',
  setupSetGitIdentity: 'host.admin',
  setupAuthorizeGhCli: 'host.admin',
  setupInstallGitCredentialHelper: 'host.admin',
  seatRemove: 'host.admin',
  agentProfileRead: 'host.admin',
  githubExportCredential: 'host.admin',
  codeIntelInstall: 'host.admin',
  browserRuntimeInstall: 'host.admin',
  browserRequestCookieAccess: 'host.admin',
  browserBookmarkSources: 'host.admin',
  browserPasswords: 'host.admin',
  browserImportCookies: 'host.admin',
  hostSetInsightsOptIn: 'host.admin',
  hostWebhookSettingsUpdate: 'host.admin',
  metricsRunSql: 'host.admin',
  deviceConfigure: 'host.admin',
  deviceHostSave: 'host.admin',
  deviceHostRemove: 'host.admin',
  deviceHostTest: 'host.admin',
  deviceToolUpdate: 'host.admin',
  deviceHostRetry: 'host.admin',
  vaultKeyStatus: HOST_USE,
  vaultKeySave: 'host.admin.connections',
  vaultKeyDisconnect: 'host.admin.connections',
  // The vault is the machine owner's alone; the handler also refuses anyone who is not the owner.
  vaultList: 'host.admin',
  vaultItemSave: 'host.admin',
  vaultItemDelete: 'host.admin',
  vaultItemReveal: 'host.admin',
  vaultOnePasswordConnect: 'host.admin',
  vaultOnePasswordDisconnect: 'host.admin',
  vaultOnePasswordItems: 'host.admin',
  vaultImport: 'host.admin',
  
  
  atlassianStartOAuth: 'host.admin.connections',
  atlassianCancelOAuth: 'host.admin.connections',
  atlassianConnectApiToken: 'host.admin.connections',
  atlassianDisconnect: 'host.admin.connections',
  providerConnect: 'host.admin.connections',
  providerCancelConnect: 'host.admin.connections',
  providerDisconnect: 'host.admin.connections',
  sessionRecordUpsert: 'host.system',
  connectionsGetServerInfo: 'host.connect',
  authRenew: 'host.connect',
  accountPresent: 'host.connect',
  personalSettingsGet: 'host.connect',
  personalSettingsPatch: 'host.connect',
  personalSettingsChanged: 'host.connect',
  personalSettingsSyncSet: 'host.connect',
  agentProfileDocumentGet: 'host.connect',
  agentProfileDocumentPatch: 'host.connect',
  solusApiRequest: 'host.connect',
  serverGetCapabilities: 'host.connect',
  activityLease: 'host.connect',
  listAttention: 'host.connect',
  presenceSnapshot: 'host.connect',
  presenceSetFocus: 'host.connect',
  personHistoryRecord: 'host.connect',
  personHistoryList: 'host.connect',
  start: 'host.agents.read',
  modelProfilesStatus: 'host.models.read',
  modelProfilesCheck: 'host.models.read',
  liveActivityRegister: 'host.sessions.read',
  liveActivityUnregister: 'host.sessions.read',
  pinnedSessionsList: 'host.sessions.read',
  getSessionInfos: 'host.sessions.read',
  issuesList: 'host.sessions.read',
  createHeadlessSession: 'host.sessions.start',
  listFolders: 'host.projects.read',
  listRecentProjects: 'host.projects.read',
  gitRefreshState: 'host.git.read',
  gitIdentity: 'host.git.read',
  gitRepositoryStatus: 'host.git.read',
  checkoutSnapshot: 'host.git.read',
  worktreeListProject: 'host.git.read',
  managedWorktreesList: 'host.git.read',
  managedWorktreeRemove: 'host.git.write',
  managedWorktreeSizes: 'host.git.read',
  worktreeBranches: 'host.git.read',
  gitBranchPage: 'host.git.read',
  gitRunAction: 'host.git.write',
  gitCancelAction: 'host.git.write',
  gitDiscard: 'host.git.write',
  gitSync: 'host.git.write',
  gitCheckoutBranch: 'host.git.write',
  worktreeRestore: 'host.git.write',
  gitRegisterEnvironment: 'host.git.write',
  gitInitRepository: 'host.git.write',
  githubPublishRepository: 'host.git.write',
  prUpdate: 'host.git.write',
  prRequestReviewers: 'host.git.write',
  prRemoveRequestedReviewer: 'host.git.write',
  prSetLabels: 'host.git.write',
  prUpdateLifecycle: 'host.git.write',
  prSubmitReview: 'host.git.write',
  prReact: 'host.git.write', prAddIssueComment: 'host.git.write',
  prDeleteIssueComment: 'host.git.write',
  prPublishWorkArtifact: 'host.git.write', prDeleteArtifact: 'host.git.write',
  prReplyThread: 'host.git.write',
  prResolveThread: 'host.git.write',
  prUnresolveThread: 'host.git.write',
  prMerge: 'host.git.write',
  prEnableAutoMerge: 'host.git.write',
  prSetMergeQueue: 'host.git.write',
  prDisableAutoMerge: 'host.git.write',
  prUpdateBranch: 'host.git.write',
  prRevert: 'host.git.write',
  prMergeStack: 'host.git.write',
  prEnableStackAutoMerge: 'host.git.write',
  prDisableStackAutoMerge: 'host.git.write',
  prApproveWorkflowRuns: 'host.git.write',
  terminal: 'host.admin',
  openWorkspaceTarget: 'host.terminal',
  usageLimits: 'host.usage.read',
  usageWatch: 'host.usage.read',
  usageUnwatch: 'host.usage.read',
  hostResources: HOST_USE,
  hostLoadWatch: HOST_USE,
  hostLoadUnwatch: HOST_USE,
  runningServersList: HOST_USE,
  runningServersWatch: HOST_USE,
  runningServersUnwatch: HOST_USE,
  runningServerTunnel: HOST_USE,
  portForwardTunnel: 'host.admin',
  runningServersCheckoutRoots: HOST_USE,
  runningServerStop: 'host.admin',
  hostTelemetrySubscribe: 'host.admin',
  hostTelemetryUnsubscribe: 'host.admin',
  hostDiagnostics: 'host.admin',
  hostCpuProfile: 'host.admin',
  searchFiles: 'host.files.read',
  listIgnoredProjectFiles: 'host.files.read',
  readWorktreeIncludedFiles: 'host.files.read',
  setWorktreeIncluded: 'host.files.write',
  searchProjectContents: 'host.files.read',
  listDirectory: 'host.files.read',
  projectScanFolder: 'host.files.read',
  projectFolderMove: 'host.files.write',
  taskFolderOf: 'host.files.read',
  readProjectFile: 'host.files.read',
  listProjectFiles: 'host.files.read',
  createDirectory: 'host.files.write',
  mutateHostPath: 'host.files.write',
  mutateProjectFile: 'host.files.write',
  writeFile: 'host.files.write',
  updateAgentFiles: 'host.files.write',
  saveFileDialog: HOST_USE, openExternal: HOST_USE, resolveTerminal: HOST_USE,
  assetUpload: HOST_USE, assetCreateUrl: HOST_USE, assetFindUrl: HOST_USE, transcribeAudio: HOST_USE,
  voiceStreamStart: HOST_USE, voiceStreamFeed: HOST_USE, voiceStreamFinish: HOST_USE, voiceStreamCancel: HOST_USE,
  warmTranscription: HOST_USE, voiceModelStatus: HOST_USE, voiceModelRetry: HOST_USE, voiceModelSelect: HOST_USE,
  logVoiceTranscription: HOST_USE, codeIntelSymbolAt: HOST_USE, codeIntelReferences: HOST_USE,
  codeIntelDocs: HOST_USE, codeIntelStatus: HOST_USE, codeIntelReindex: HOST_USE,
  generateSessionMetadata: HOST_USE, trackRecentProject: HOST_USE,
  sessionDirectoryOpen: HOST_USE, sessionShellOpen: HOST_USE, projectList: HOST_USE, projectSave: HOST_USE, projectMemberFolders: HOST_USE,
  sharedProjectDirectory: HOST_USE, sharedProjectCreate: HOST_USE, sharedProjectUpdate: HOST_USE, sharedProjectDelete: HOST_USE, projectSetUp: HOST_USE,
  projectKeepFolder: HOST_USE, projectPublishFolder: HOST_USE,
  listPlans: HOST_USE, detectEditors: HOST_USE, getPluginCommands: HOST_USE,
  continueInWorktree: HOST_USE, decideWorktreeOffer: HOST_USE, projectConfigLoad: HOST_USE,
  projectConfigSave: HOST_USE, listProjectIdentities: HOST_USE, resolveDispatchHistoryRoots: HOST_USE,
  untrackProject: HOST_USE, skillsSearch: HOST_USE, skillsFromSource: HOST_USE, skillsPopular: HOST_USE, skillsPreview: HOST_USE, skillsInstall: HOST_USE, skillsList: HOST_USE, skillsRead: HOST_USE,
  skillsRemove: HOST_USE, connectionsListEndpoints: HOST_USE, connectionsListSessions: HOST_USE,
  uplinkStatus: HOST_USE, hostAccountGet: HOST_USE, hostSelfTest: HOST_USE, hostOrganizations: HOST_USE, hostPolicy: HOST_USE, workUpload: HOST_USE,
  claudeAutoModeRestriction: HOST_USE,
  shareLinkOrigin: HOST_USE, providerInstanceStatus: HOST_USE, providerInstanceSignIn: HOST_USE, providerInstanceSubmitCode: HOST_USE, providerInstanceCancelSignIn: HOST_USE, providerInstanceSignOut: HOST_USE, providerInstancesGet: HOST_USE, providerInstancesWrite: HOST_USE, seatList: HOST_USE, seatConnectStart: HOST_USE, seatConnectSubmitCode: HOST_USE,
  seatConnectCancel: HOST_USE, seatConnectToken: HOST_USE, seatDisconnect: HOST_USE, mcpStartupList: HOST_USE, mcpStartupToggle: HOST_USE, agentAuthStart: HOST_USE,
  agentAuthSubmit: HOST_USE, agentAuthCancel: HOST_USE, agentAuthSignOut: HOST_USE, integrationCatalogList: HOST_USE,
  integrationProbe: HOST_USE, integrationList: HOST_USE, integrationGet: HOST_USE, integrationCreate: HOST_USE,
  integrationUpdate: HOST_USE, integrationRemove: HOST_USE, integrationPlace: HOST_USE, integrationTools: HOST_USE, integrationFacts: HOST_USE,
  integrationProcessStart: HOST_USE, integrationProcessStop: HOST_USE, integrationResourceList: HOST_USE,
  integrationFoundList: HOST_USE, integrationDiscover: HOST_USE, integrationFoundAdd: HOST_USE,
  integrationFoundTest: 'host.admin', integrationFoundChange: 'host.admin',
  integrationSkillList: HOST_USE,
  integrationPromptList: HOST_USE, integrationPromptGet: HOST_USE,
  integrationConnectionList: HOST_USE, integrationConnectStart: HOST_USE, integrationConnectSubmit: HOST_USE,
  integrationConnectCancel: HOST_USE, integrationDisconnect: HOST_USE, integrationCliSetup: HOST_USE, agentProfileApply: HOST_USE,
  agentProfilePull: HOST_USE, agentProfileStatus: HOST_USE, configGet: HOST_USE,
  textGenerationSettingsGet: HOST_USE, otelSettingsGet: HOST_USE, discoverServers: HOST_USE,
  setupCheckAgentAuth: HOST_USE, setupListGithubRepos: HOST_USE,
  setupCloneProject: HOST_USE, setupSyncProject: HOST_USE, setupAdoptProject: HOST_USE, setupCreateProject: HOST_USE,
  setupHostReadiness: HOST_USE, setupCheckSshAccess: HOST_USE, hostUpdateStatus: HOST_USE,
  notificationsCapability: HOST_USE, notificationsList: HOST_USE, notificationsEvents: HOST_USE, notificationsCount: HOST_USE,
  workReviewInbox: HOST_USE, workReviewStates: HOST_USE, 
  atlassianStatus: HOST_USE, atlassianJiraProjects: HOST_USE,
  providerStatus: HOST_USE, providerViewer: HOST_USE, providerRepositories: HOST_USE, prList: HOST_USE,
  prListProjects: HOST_USE, prListStats: HOST_USE, prSetInterest: HOST_USE, prRepository: HOST_USE, prGuideMetadata: HOST_USE, prOpenReview: HOST_USE,
  prGetDiff: HOST_USE, prGetDiffFileContents: HOST_USE, prPrepareCheckout: HOST_USE, prGetDetail: HOST_USE,
  prGetOverview: HOST_USE, prChangedFiles: HOST_USE, prListThreads: HOST_USE, prListComments: HOST_USE,
  prListCommits: HOST_USE, prListArtifacts: HOST_USE, prReadArtifact: HOST_USE, prGetStack: HOST_USE, prListReviewers: HOST_USE, prListReviewerCandidates: HOST_USE,
  prListLabelCandidates: HOST_USE, prFilterOptions: HOST_USE, prInterdiff: HOST_USE, prGenerateGuides: HOST_USE, prMediaUrl: HOST_USE,
  prPendingWorkflowRuns: HOST_USE, prViewedFiles: HOST_USE, prSetFilesViewed: HOST_USE,
  prPrepareConflictResolution: HOST_USE, prRefresh: HOST_USE, getReviewContext: HOST_USE, generateGuide: HOST_USE,
  requestReviewGuide: HOST_USE, reviewGuideStatus: HOST_USE,
  prGuideStatuses: HOST_USE, cancelGenerateGuide: HOST_USE, readGuide: HOST_USE, readReviewState: HOST_USE,
  writeReviewState: HOST_USE, readReviewLens: HOST_USE, prLensRevisions: HOST_USE, requestReviewLens: HOST_USE,
  editReviewLens: HOST_USE, cancelReviewLens: HOST_USE, restoreReviewLens: HOST_USE,
  updateReviewLensComments: HOST_USE, postReviewLensComment: HOST_USE, retractReviewLensComment: HOST_USE,
  issuesSourceOptions: HOST_USE, issuesSearch: HOST_USE, issuesGet: HOST_USE,
  issuesReact: HOST_USE, issuesTemplates: HOST_USE, issuesResolve: HOST_USE,
  issuesAttachments: HOST_USE, issuesCreate: HOST_USE, issuesUpdate: HOST_USE, issuesMove: HOST_USE,
  issuesDelete: HOST_USE, issuesMarkRead: HOST_USE,
  issuesComment: HOST_USE, issuesRetryComment: HOST_USE, issuesDeleteComment: HOST_USE,
  issuesListAssigneeCandidates: HOST_USE, issuesSnapshot: HOST_USE,
  issuesLink: HOST_USE, issuesUnlink: HOST_USE, issuesAttachArtifact: HOST_USE,
  issuesSearchComments: HOST_USE, issuesPrepareForSession: HOST_USE, issuesLinkedTo: HOST_USE, linkedSessions: HOST_USE, outboxList: HOST_USE,
  outboxAck: HOST_USE, outboxApply: HOST_USE, automationCreate: HOST_USE, automationList: HOST_USE,
  automationRecentRuns: HOST_USE, webhookList: HOST_USE, webhookCreate: HOST_USE, webhookDryRun: HOST_USE,
  hostWebhookSettingsRead: HOST_USE,
  appList: HOST_USE, appRead: HOST_USE, appUi: HOST_USE, appIcon: HOST_USE, appCall: HOST_USE, appStop: HOST_USE, appStart: HOST_USE, appDelete: HOST_USE, appVersions: HOST_USE, appVersionDiff: HOST_USE, appActivate: HOST_USE, appSchedules: HOST_USE, appScheduleSet: HOST_USE, appScheduleRun: HOST_USE, appSecretSet: HOST_USE, appConfigSet: HOST_USE, appWebhooks: HOST_USE, appWebhookRotateSecret: HOST_USE, appCalls: HOST_USE, appSessions: HOST_USE,
  appRevisions: HOST_USE, appRevisionDiff: HOST_USE, appStepSource: HOST_USE, appDeploy: HOST_USE, appBuildLog: HOST_USE, appDeployPreflight: HOST_USE, appScheduleCalendar: HOST_USE, appPublish: HOST_USE, appUnpublish: HOST_USE, appDeployment: HOST_USE, appDeploymentLogs: HOST_USE, appPublishPlaces: HOST_USE, appTailscaleKeySet: HOST_USE, appContainerRun: HOST_USE, appContainerStatus: HOST_USE, appContainerLogs: HOST_USE, appContainerRemove: HOST_USE, appContainerManage: HOST_USE, appSetAgentAccess: HOST_USE, appSetOperationAgentSetting: HOST_USE, appUpdate: HOST_USE, appCallRead: HOST_USE, appMetrics: HOST_USE, appCallStats: HOST_USE, appRuns: HOST_USE, appRunRead: HOST_USE, appRunTerminate: HOST_USE, appRunRetry: HOST_USE, appRunDismiss: HOST_USE, appSignals: HOST_USE, appSignalOccurrences: HOST_USE, appSignalActionSave: HOST_USE, appSignalActionDelete: HOST_USE, appFiles: HOST_USE, appFileRemove: HOST_USE, appModelCalls: HOST_USE, appModelCallRead: HOST_USE, appModelCallCancel: HOST_USE,
  webhookAdminList: HOST_USE, webhookAdminPause: HOST_USE, webhookAdminResume: HOST_USE, prChecks: HOST_USE, browserRuntimeStatus: HOST_USE, browserListTargets: HOST_USE,
  browserListPages: HOST_USE, browserOpen: HOST_USE, browserSetControl: HOST_USE, browserClose: HOST_USE, browserNavigate: HOST_USE,
  browserSetViewport: HOST_USE, browserSetAppearance: HOST_USE, browserSetZoom: HOST_USE, browserAnswerBasicAuth: HOST_USE, browserAnswerDialog: HOST_USE, browserFileUploadToken: HOST_USE, browserAnswerFileChooser: HOST_USE, browserSnapshot: HOST_USE, browserInteract: HOST_USE,
  browserAttachSurface: HOST_USE, browserDetachSurface: HOST_USE, browserReportSurface: HOST_USE,
  browserClearProfile: HOST_USE, browserSubscribeFrames: HOST_USE, browserUnsubscribeFrames: HOST_USE,
  browserSetFrameCaps: HOST_USE, browserCaptureEvidence: HOST_USE, browserRecordingStart: HOST_USE,
  browserRecordingStop: HOST_USE, browserEvidenceOptions: HOST_USE, browserOpenDevTools: HOST_USE,
  browserSetAnnotationTool: HOST_USE, browserAnnotationState: HOST_USE, browserAnnotate: HOST_USE,
  browserSitePermissions: HOST_USE,
  browserLibrary: HOST_USE,
  browserListProfiles: HOST_USE, browserCreateProfile: HOST_USE, browserRenameProfile: HOST_USE,
  browserDeleteProfile: HOST_USE, browserSetDefaultProfile: HOST_USE, browserListCookieSources: HOST_USE,
  deviceState: HOST_USE, deviceList: HOST_USE, deviceToolInspect: HOST_USE, deviceDetail: HOST_USE,
  devicePair: HOST_USE, deviceShutdown: HOST_USE, deviceAction: HOST_USE, deviceStreamUrl: HOST_USE,
  deviceScreenshot: HOST_USE, deviceControlAcquire: HOST_USE, deviceControlRelease: HOST_USE,
  deviceControlResume: HOST_USE, deviceInstall: HOST_USE, deviceBuildRemove: HOST_USE, deviceProjectDetect: HOST_USE,
  deviceSigningTeams: HOST_USE, deviceRunStart: HOST_USE, deviceRunCancel: HOST_USE, deviceRunLog: HOST_USE,
  metricsQuery: HOST_USE, metricsTurnPage: HOST_USE, metricsTurnListingSummary: HOST_USE,
  metricsValidateSql: HOST_USE, metricsCompileNl: HOST_USE, metricsStopRun: HOST_USE, metricsSchema: HOST_USE, metricsDistinctValues: HOST_USE,
  metricsListSavedQueries: HOST_USE, metricsSaveQuery: HOST_USE, metricsDeleteQuery: HOST_USE,
  metricsTurnTrace: HOST_USE, metricsListTurnFlags: HOST_USE, metricsSetTurnFlag: HOST_USE,
  metricsClearTurnFlag: HOST_USE, logFilePath: HOST_USE,
} as const satisfies Partial<Record<RpcMethod, string>>

type PermissionLeaf = (typeof PERMISSION_OF_METHOD)[keyof typeof PERMISSION_OF_METHOD]
export type Permission = Prefixes<PermissionLeaf>

export type ResourceKind = ShareResourceKind | 'integration' | 'notification' | 'automation' | 'webhook' | 'insight' | 'browserProfile'

export interface ResourceRef {
  kind: ResourceKind
  id: string
  role?: ResourceRole
  actions?: readonly SessionActionLeaf[]
}

export const RESOURCE_VERBS = ['read', 'comment', 'drive', 'edit', 'share', 'own'] as const
export type ResourceVerb = (typeof RESOURCE_VERBS)[number]

export const SESSION_ACTION_LEAVES = [
  'read.transcript', 'read.diffs', 'read.files',
  'drive.propose', 'drive.prompt', 'drive.attach', 'drive.approve', 'drive.devices', 'drive.apps',
] as const
export type SessionActionLeaf = (typeof SESSION_ACTION_LEAVES)[number]
export const sessionActionLeafSchema = z.enum(SESSION_ACTION_LEAVES)

export type ResourceActionPath = ResourceVerb | SessionActionLeaf
export type ResourceAction = `${ResourceKind}.${ResourceActionPath}`

export type PresetRole = Exclude<ResourceRole, 'custom'>

export const ROLE_VERBS = {
  none: [],
  viewer: ['read'],
  commenter: ['read', 'comment'],
  editor: ['read', 'comment', 'drive', 'edit', 'share'],
  owner: ['read', 'comment', 'drive', 'edit', 'share', 'own'],
} as const satisfies Record<PresetRole, readonly ResourceVerb[]>

export interface ResourceStanding {
  role: ResourceRole
  actions?: readonly SessionActionLeaf[]
}

export function standingAllows(standing: ResourceStanding, action: ResourceActionPath): boolean {
  const verbs: readonly string[] = standing.role === 'custom' ? [] : ROLE_VERBS[standing.role]
  return permissionsAllow(verbs, action) || permissionsAllow(standing.actions ?? [], action)
}

export function roleAllows(role: PresetRole, action: ResourceActionPath): boolean {
  return standingAllows({ role }, action)
}

export function resourceAllows(resource: Partial<ResourceStanding>, action: ResourceActionPath): boolean {
  return resource.role === undefined || standingAllows({ role: resource.role, actions: resource.actions }, action)
}

export function isResourceActionPath(value: string): value is ResourceActionPath {
  const paths: readonly string[] = [...RESOURCE_VERBS, ...SESSION_ACTION_LEAVES]
  return paths.includes(value)
}

export const RESOURCE_ACTION_OF_METHOD = {
  watchSession: 'read.transcript', unwatchSession: 'read.transcript', bindRuntimeSession: 'read.transcript',
  loadSession: 'read.transcript', loadSessionPage: 'read.transcript', loadSessionSubagent: 'read.transcript',
  loadSessionToolInputs: 'read.transcript', artifactFrameHeightReport: 'read.transcript', loadReplyVisualLayout: 'read.transcript', loadSessionPreview: 'read.transcript', loadSessionMessageWindow: 'read.transcript',
  getSessionInfo: 'read.transcript', readSessionExchanges: 'read.transcript', describeSession: 'read.transcript', mcpAppRead: 'read.transcript', mcpAppLiveRead: 'read.transcript', mcpTaskList: 'read.transcript', integrationResourceWatchList: 'read.transcript',
  sessionRepositoryBundle: 'drive.prompt',
  sessionContinuationTargets: 'read.transcript',
  loadPlanContent: 'read.transcript', loadPlanAnnotations: 'read.transcript', getThreadGoal: 'read.transcript',
  issuesOfSession: 'read.transcript', metricsSessionSummary: 'read.transcript', reportSessionReadAction: 'read.transcript',
  togglePinnedSession: 'read.transcript', sessionSuggestions: 'read.transcript',
  sessionAttachmentUrl: 'read.transcript',
  listTurnSnapshots: 'read.diffs', diff: 'read.diffs', diffFileContents: 'read.diffs', diffStats: 'read.diffs', diffStatsBatch: 'read.diffs',
  prompt: 'drive.prompt', compactSession: 'drive.prompt', retry: 'drive.prompt', promptHeadlessSession: 'drive.prompt',
  sessionPrepare: 'drive.prompt', forkSessionFromResponse: 'drive.prompt',
  sessionRepositoryReceive: 'drive.prompt', sessionNewerCopy: 'drive.prompt',
  sessionContinue: 'drive.prompt', sessionContinueCancel: 'drive.prompt', sessionContinuationDismiss: 'drive.prompt',
  stopSession: 'drive.prompt', stopBackgroundTasks: 'drive.prompt', mcpTaskCancel: 'drive.prompt', mcpTaskAnswer: 'drive.prompt', integrationResourceWatchStop: 'drive.prompt', continueSetupLocally: 'drive.prompt', resetSession: 'drive.prompt', 
  cancelQueuedPrompt: 'drive.prompt', editQueuedPrompt: 'drive.prompt', sessionQueue: 'drive.prompt', sessionQueueChange: 'drive.prompt',
  presenceSetComposing: 'drive.prompt', writePlanFile: 'drive.prompt', sessionSuggestionDecide: 'drive.prompt',
  sessionSuggest: 'drive.propose', sessionSuggestionWithdraw: 'drive.propose',
  respondPermission: 'drive.approve', respondQuestion: 'drive.approve', secretRequestAnswer: 'drive.approve', decideSessionPlan: 'drive.approve', decidePendingPlan: 'drive.approve', answerSessionRequest: 'drive.approve',
  acceptPlan: 'drive.approve', rateLimitDecision: 'drive.approve', releaseSessionRateLimit: 'drive.approve', sessionRequestRemind: 'drive.prompt',
  browserAttachCapture: 'drive.attach',
  attachUpload: 'drive.attach', attachUploadToken: 'drive.attach', secretStorePasted: 'drive.attach', secretStoreFromVault: 'drive.attach', integrationResourceAttach: 'drive.attach',
  deviceOpen: 'drive.devices', deviceClose: 'drive.devices',
  mcpAppToolInfo: 'drive.apps', mcpAppCallTool: 'drive.apps', mcpAppReadResource: 'drive.apps', mcpAppUpdateModelContext: 'drive.apps',
  setSessionTitle: 'edit', ensureBackgroundSessionTitle: 'edit', setSessionBranch: 'edit',
  sessionPullRequestWatch: 'edit',
  sessionArtifactsList: 'read.transcript',
  sessionTree: 'read.transcript',
  sessionLineageHistory: 'read.transcript',
  sessionMergeBackPrompt: 'read.transcript',
  stopSessionTurn: 'drive.prompt',
  stopSessionSubagent: 'drive.prompt',
  sessionWorkspace: 'edit',
  sessionAttachFolder: 'drive.prompt', sessionDetachFolder: 'drive.prompt',
  sessionAddRepositoryWorktree: 'drive.prompt', sessionWorktreeCandidates: 'drive.prompt',
  setThreadGoal: 'edit', clearThreadGoal: 'edit', savePlanAnnotations: 'edit', toggleBookmarkPlan: 'edit', 
  issuesLinkSession: 'edit', issuesUnlinkSession: 'edit',
  appSessionLink: 'edit', appSessionUnlink: 'edit',
  loadWorkRevisions: 'read', loadWorkRevision: 'read', workReviewGet: 'read', workLiveOpen: 'read', workLiveAwareness: 'read',
  workLiveClose: 'read', loadWorkAnnotations: 'read', markWorkCommentRead: 'read', 
  duplicateWork: 'read', worksExport: 'read',
  shareGet: 'read.transcript',
  applyWorkComment: 'comment', workReviewDecide: 'comment',
  agentSaveWork: 'edit', restoreWorkRevision: 'edit', workReviewRequest: 'edit', workReviewRemove: 'edit', workLivePush: 'edit',
  presenceSetEditing: 'edit', setWorkPinned: 'edit', linkWorkSession: 'edit', 
  shareSet: 'share', shareSetLink: 'share',
  workExportForCloud: 'own', workMarkMoved: 'own',
  automationRead: 'read', automationListRuns: 'read', automationReadRun: 'read',
  automationUpdate: 'edit', automationSetEnabled: 'edit', automationDelete: 'edit',
  automationRun: 'drive', automationCancel: 'drive',
  webhookRead: 'read', webhookListDeliveries: 'read', webhookReadDelivery: 'read',
  webhookUpdate: 'edit', webhookDelete: 'edit', webhookRotate: 'edit',
  webhookReplay: 'drive',
  webhookSendTest: 'drive',
  notificationsSetRead: 'edit', notificationsSetDone: 'edit', notificationsRunAction: 'edit',
} as const satisfies Partial<Record<RpcMethod, ResourceActionPath>>

export type ResourceMethod = keyof typeof RESOURCE_ACTION_OF_METHOD

type UnclassifiedMethod = Exclude<RpcMethod, ResourceMethod | keyof typeof PERMISSION_OF_METHOD>
const EVERY_METHOD_CLASSIFIED: [UnclassifiedMethod] extends [never] ? true : UnclassifiedMethod = true
void EVERY_METHOD_CLASSIFIED

export function isResourceMethod(method: RpcMethod): method is ResourceMethod {
  return method in RESOURCE_ACTION_OF_METHOD
}

const PERMISSION_BY_METHOD: ReadonlyMap<string, Permission> = new Map(Object.entries(PERMISSION_OF_METHOD))

export function permissionOf(method: RpcMethod): Permission | null {
  if (isResourceMethod(method)) return null
  const permission = PERMISSION_BY_METHOD.get(method)
  if (!permission) throw new Error(`"${method}" names no action`)
  return permission
}

export function resourceActionPathOf(method: ResourceMethod): ResourceActionPath {
  return RESOURCE_ACTION_OF_METHOD[method]
}

export function resourceActionOf(resource: Pick<ResourceRef, 'kind'>, action: ResourceActionPath): ResourceAction {
  return `${resource.kind}.${action}`
}

export function permissionsAllow(held: readonly string[], permission: string): boolean {
  for (const prefix of held) {
    if (permission === prefix || permission.startsWith(`${prefix}.`)) return true
  }
  return false
}

export const EVERY_PERMISSION: readonly Permission[] = ['host']
