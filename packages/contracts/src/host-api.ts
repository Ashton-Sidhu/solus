import type { OutsideAppId } from './outside-apps'
import type { KeptFolder, ProjectPublishFolderRequest } from './kept-folders'
import type { HostAddressSource } from './host-addresses'
import type { HostPairRequest, HostPairingsSnapshot, HostClientPairing } from './host-pairing'
import type { PairApprovalDecision, PairApprovalRequest } from './add-machine'
import type { PersonHistoryEntry } from './person-history'
import type { TaskDetailsRead, TaskProviderRead, TaskReadOptions } from './task-read'
import type { VaultKeyRef, VaultKeySave, VaultKeyStatus } from './vault-keys'
import type { SecretAnswerValue } from './secret-request'
import type { VaultSecretRequest } from './pasted-secrets'
import type { OnePasswordItemSummary, VaultImportRequest, VaultImportResult, VaultItem, VaultItemRevealRequest, VaultItemSaveRequest, VaultOnePasswordConnectRequest, VaultState } from './vault-items'
import type { PrReactionContent, PrReactions } from './pr-social'
import type { PrRef, RepoRef } from './providers'
import type { PrArtifact, PrArtifactContent, PrArtifactPublished, PrWorkArtifact } from './pr-artifacts'
import type { TaskInvolvement, TaskProviderData, TaskReactionContent, TaskTemplate, TaskExternalIssue } from './task-data'
import type { RunningServer, StopRunningServerResult, RunningServerTunnel, NativeServerForward, NativeServerForwardRequest } from './running-servers'
import type { VoiceTranscriptionOptions } from './voice-dictionary'
import type { VoiceTranscript, VoicePartial, VoiceStreamRequest, VoiceStreamFeedRequest, VoiceWarmRequest } from './voice-stream'
import type { ProviderInstancesSnapshot, ProviderInstancesWrite, ProviderInstanceTarget, ProviderInstanceSignIn, ProviderInstanceCode, ProviderInstanceStatus } from './provider-instances'
import type { SessionSuggestion, SessionSuggestRequest, SuggestionDecision } from './session-suggestions'
import type { SessionQueueMutation, SessionQueueSnapshot } from './session-queue'
import type { CheckoutSnapshot } from './checkout'
import type { HostCpuProfile, HostDiagnostics, HostLoad, HostResources, HostTelemetry } from './host-resources'
import type { WorktreeOfferResolution } from './activity'
import type { BrowserRuntimeStatus } from './browser-runtime'
import type { WorkCommentCommand } from './comment-commands'
import type { AgentId, AgentUsageLimits, UsageLimitsReadOptions, IpcContext, PromptOptions, PromptDispatchResult, Attachment, SessionMeta, SessionGeneratedMetadata, SessionMetadataGenerationContext, RecentProject, DetectedEditor, DetectedTerminal, ResolvedTerminal, TerminalAppId, OpenWorkspaceTargetRequest, FilePreviewRequest, FilePreviewResult, ProjectContentSearchRequest, ProjectContentSearchResult, ProjectFilesRequest, ProjectFilesResult, ProjectFileMutationRequest, ProjectFileMutationResult, WriteFileRequest, WriteFileResult, FileMatch, DirectoryListResult, CreateDirectoryResult, HostPathMutation, HostPathMutationResult, PluginCommandsResult, RemoteSkill, SkillInstallResult, GitCheckout, TurnSnapshot, DiffResult, DiffFileContentsRequest, DiffFileContentsResult, ChangedFileStat, WorktreeEntry, ManagedWorktree, ManagedWorktreeRemoveResult, ManagedWorktreeSize, BranchRef, GitActionRequest, GitActionResult, GitDiscardResult, GitSyncResult, GitCheckoutBranchResult, GitIdentity, GitState, GitStateOptions, GitRepositoryStatus, GitInitRepositoryResult, GithubPublishRepositoryRequest, GithubPublishRepositoryResult, ProjectConfig, FolderEntry, ProjectIdentity, DispatchHistoryRoot, PlanDescriptor, PlanAnnotations, DiffRequest, RateLimitDecisionAction, RuntimeSessionInfo, SessionDescription, AcceptPlanRequest, AcceptPlanResult, WatchSessionInput, WatchSessionResult, ThreadGoal, ThreadGoalSetRequest, Work, WorkListingMeta, WorkType, WorkAnnotations, WorkRevision, WorkRevisionSummary, WorkExportRequest, WorkExportResult, SessionRecord, SessionRecordUpsert, SessionRecordListFilter, SessionRecordList, SessionRecordSearchQuery, SessionRecordSearch, PinnedSession, AppGlobalShortcuts, SetAppGlobalShortcutsResult, StartInfo, Automation, AutomationAction, AutomationRun, AutomationRunPoint, AutomationTrigger, AuthStatus, PrCheckoutContext, PrReviewContext, MergeMethod, PrMergeResult, PrConflictResolutionResult, HostCapabilities, DiscoveredServer, SetupAgent, SetupAdoptProjectResult, SetupAgentAuthCheckResult, SetupCloneProjectRequest, SetupCloneProjectResult, SetupSyncProjectRequest, SetupGithubReposResult, SetupSshAccessResult, SetupStepResult, HostReadiness, GitCommitIdentity, VoiceModelId, VoiceModelStatus, HeadlessSessionRequest, HeadlessPromptRequest, GithubDelegatedCredential, OtelSettingsSnapshot, TextGenerationSettingsSnapshot, ProviderId, ModelProfilesStatus, IgnoredProjectFiles, WorktreeIncludeChange, CopiedProjectFile } from './types'
import type { PrDiffFileContents, PrDiffFileContentsRequest, PrDiffRequest, PrDiffSlice, PrFilter, PrFilterChoice, PrFilterField, PrInterest, PrLabel, PrListPage, PrListRevision, PrListStat, PrProjectCursor, PrProjectListing, PrPendingWorkflowRuns, PrRevertResult, PrStackMergeRequest, PrStackMergeResult, PrStateAction, PrViewedFileChange, PrViewedFiles, PrWorkflowApprovalResult, PrSyncChange, PrReviewer, PrReviewerCandidate, PrReviewerKind, PrReviewTarget, PrStack, PullRequest, PullRequestOverview, PullRequestUpdate, ReviewThread, ReviewComment, PrCommit, PrConversationItem, DraftReview, ProviderRepository, ProviderViewer } from './providers'
import type { IssueSource } from './task-sources'
import type { PrepareSessionIssueRequest, PrepareSessionIssueResult, SessionExecutionHost, Issue, IssueAssigneeCandidate, IssueAttachments, IssueCommentInput, IssueCommentHit, IssueCommentSearchQuery, IssueCreateInput, IssueDetails, IssueForSessionResult, IssueLinkInput, IssueLinkKind, IssueLinkTarget, IssueLinkedIssue, IssueMoveTarget, IssueSessionRole, IssueListRequest, IssueList, IssueSnapshot, IssueSourceOptions, IssueSummary, IssueUpdatePatch } from './task-types'
import type { OutboxApplyResult, OutboxOp } from './outbox-types'
import type { SessionPullRequestState, SessionPullRequestWatchOutcome } from './session-pull-requests'
import type { SessionArtifacts } from './session-artifacts'
import type { SessionMergeBackPrompt, SessionTree } from './session-digest'
import type { SessionChange, SessionChanged, SessionTreeCompletion } from './session-state'
import type { SessionTurnDiff } from './session-repositories'
import type { ProjectRepository, ProjectSetUpRequest, ProjectSetUpResult, SharedProject, SharedProjectDirectory, SharedProjectDraft, SharedProjectSaveResult } from './shared-projects'
import type { Project, ProjectFolderScan, ProjectListOptions, ProjectMemberFolder, ProjectMemberFoldersRead, SessionFolder, TaskFolder } from './projects'
import type { SessionSubagentRequest, SessionHistoryPageRequest, SessionHistoryPage, SessionMessageWindow, SessionMessageWindowRequest, SessionPreviewResult, WireSessionLoadMessage, SessionToolInputsRequest, SessionToolInput, ArtifactFrameHeightReport, ReplyHtmlLayout, ReplyVisualLayoutRequest } from './session-history'
import type { AttentionEntry } from './attention-types'
import type { ReviewContext, ReviewGuide, ReviewState, ReviewGuideStatusEvent, ReviewGuideRequestOptions, PrGuideMetadata, PrGuideMetadataRequest, PrGuideStatusRequest, ReviewGuideTarget, ReviewTarget, ReviewLensSnapshot, ReviewLensGenerateRequest, ReviewLensEditRequest, ReviewLensCommentChange, ReviewLensCommentsResult } from './review'
import type { PrChecksSnapshot } from './checks-rpc-types'
import type { AssetCreateUrlRequest, AssetCreateUrlResult, AssetFindUrlRequest, AssetFindUrlResult, AssetUploadRequest, AssetUploadResult, AttachmentUploadRequest, AttachmentUploadTokenRequest, AttachmentUploadTokenResult, SessionAttachmentUrlRequest } from './rpc'
import type { MetricsNlCompileResult, MetricsQueryResult, MetricsQuerySpec, MetricsSchema, MetricsSessionSummary, MetricsSqlValidation, MetricsTurnFilter, MetricsTurnPageRequest, MetricsTurnPageResult, MetricsTurnListingSummary, MetricsTurnTrace, MetricsValue, SavedMetricsQuery, TurnFlag, TurnFlagKind } from './observability-types'
import type { SystemAlert, SystemAlertTarget } from './notifications'
import type { ShareDialogLog } from './sharing'
import type { NotificationCount, NotificationEvents, NotificationEventsRequest, NotificationListRequest, NotificationPage, NotificationRunAction, NotificationRunActionResult, NotificationSetDone, NotificationSetRead, NotificationStateResult, NotificationsCapability } from './notifications'
import type { BrowserAnnotateOp, BrowserAnnotationState, BrowserAnnotationTool, BrowserAppearance, BrowserBasicAuthAnswer, BrowserDialogAnswer, BrowserPageDialog, BrowserCaptureRequest, BrowserCaptureAttachment, BrowserCloseResult, BrowserCookieImportRequest, BrowserCookieImportResult, BrowserCookieSourceScan, BrowserDetachReason, BrowserDiscoveredTarget, BrowserEvidence, BrowserEvidenceOptions, BrowserFrameCaps, BrowserInteractOp, BrowserInteractResult, BrowserNavigateOp, BrowserOpenRequest, BrowserPage, BrowserProfileSet, BrowserRecordingResult, BrowserRecordingState, BrowserRecordingStopRequest, BrowserSnapshot, BrowserSnapshotOptions, BrowserSurfaceReport, BrowserViewportRequest } from './browser-types'
import type { DeviceActionRequest, DeviceHostConfig, DeviceBuild, DeviceInstallRequest, DeviceProjectInfo, DeviceRun, DeviceSigningTeam, DeviceRunLog, DeviceRunStartRequest, DeviceCloseRequest, DeviceConfigureRequest, DeviceControlRequest, DeviceControlResult, DeviceDetail, DeviceHostTestResult, DeviceOpenRequest, DevicePreview, DeviceScreenshotRequest, DeviceScreenshotResult, DeviceShutdownRequest, DeviceState, DeviceStreamUrl, DeviceTarget, DeviceToolUpdateRequest } from './device-types'
import type { AtlassianApiTokenConnectResult, AtlassianApiTokenInput, AtlassianJiraProject, AtlassianOAuthStartResult, AtlassianStatus } from './atlassian'
import type { AtlassianCliSetup, AtlassianCliSetupRequest } from './atlassian-cli'
import type { McpAppCallRequest, McpAppLiveDocument, McpAppLiveRequest, McpAppModelContextRequest, McpAppRequest, McpAppResourceRequest, McpAppSnapshot, McpAppToolInfo, McpAppToolRequest } from './mcp-apps'
import type {
  AppAgentAccessRequest, AppOperationAgentSettingRequest, AppUpdateRequest, AppBuildLog, AppConfigSetRequest, AppCallDetail, AppCallReadRequest, AppCallStats, AppCallStatsRequest, AppCallRequest, AppCallsRequest, AppCallView, AppDeployReceipt, AppDeployRequest,
  AppFileRequest, AppFileView, AppMetrics, AppRequest, AppRevisionDiff, AppRevisionRequest, AppRevisionView, AppStepSource, AppStepSourceRequest, AppRunDetail, AppRunRequest, AppRunsRequest, AppRunView,
  AppDeployPreflight, AppDeployPreflightRequest, AppScheduleCalendar, AppScheduleCalendarRequest, AppScheduleRequest, AppScheduleSetRequest, AppScheduleView, AppSecretSetRequest, AppSessionLink, AppSessionRequest, AppSignalActionRequest, AppSignalActionSaveRequest,
  AppSignalOccurrence, AppSignalOccurrencesRequest, AppSignalView, AppState, AppSummary, AppUi, AppIcon, AppVersionDiff, AppVersionRequest, AppVersionView, AppWebhookRequest, AppWebhookView,
} from './apps'
import type { AppModelCallRequest, AppModelCallView, AppModelCallsRequest } from './app-models'
import type {
  AppContainerAddress,
  AppContainerLogsRequest,
  AppContainerManageAnswer,
  AppContainerManageRequest,
  AppContainerRequest,
  AppContainerRunRequest,
  AppContainerState,
  AppDeploymentLogsRequest,
  AppDeploymentView,
  AppPublishPlaces,
  AppPublishReceipt,
  AppPublishRequest,
  AppTailscaleKeySetRequest,
} from './app-deployments'
import type { CodeIntelDocsRequest, CodeIntelDocsResult, CodeIntelInstallRequest, CodeIntelInstallResult, CodeIntelReferencesRequest, CodeIntelReferencesResult, CodeIntelReindexRequest, CodeIntelReindexResult, CodeIntelStatus, CodeIntelStatusRequest, CodeIntelSymbolRequest, CodeIntelSymbolResult } from './code-intel'
import type { HostConfigPatch, HostConfigSnapshot } from './host-config'
import type { AccountSettingsPatchRequest, AccountSettingsResponse, ExecutionPreferences, HostPersonalSettings, PersonalSettingsPatch, PersonalSettingsPatchResult } from './settings'
import type { OrganizationInsightsFilter, OrganizationInsightsPage, OrganizationInsightsPageRequest, OrganizationInsightsSummary, OrganizationInsightsTurnDetail } from './organization-insights'
import type { HostPolicyAssignRequest, HostPolicyCreateRequest, HostPolicyList, HostPolicySummary, OrganizationPolicyResponse, OrganizationResponse, PolicyHost, PolicyHostList, PolicyWriteRequest, UpdateOrganizationRequest } from './policy-api'
import type { PolicySet } from './policy'

import type { AccountState, CreateManagedHostOutcome, SignInEnd } from './account-types'
import type { CloudAddressChange, CloudAddressState } from './cloud-address'
import type { ConnectionTokenResource } from './auth/clients'
import type { SolusApiRequest, SolusApiResponse } from './solus-api/request'
import type { DesktopUpdateStatus } from './desktop-update-types'
import type { AgentHistoryProject } from './agent-history'
import type { HostUpdateStatus } from './host-update-types'
import type { Permission } from './permissions'
import type { LiveActivityRegistration } from './live-activity'
import type {
  HostWebhookSettings,
  HostWebhookSettingsPatch,
  Webhook,
  WebhookCreateInput,
  WebhookDelivery,
  WebhookDeliveryQuery,
  WebhookDeliverySummary,
  WebhookDryRunRequest,
  WebhookDryRunResult,
  WebhookUpdateInput,
  WebhookWithUrl,
} from './webhooks'
import type { WebhookAdminList, WebhookAdminOutcome, WebhookAdminRef } from './webhook-admin'
import type { HostAccountState, HostAddressSharing } from './host-account'
import type { AccountResponse, HostKind, ManagedHostLifecycle, ManagedHostSpecChangeRequest, ManagedHostSpecRequest, OrganizationDirectory, UplinkDirectory, HostRegistrationRequest, UplinkStatus } from './uplink'
import type { HostRoute } from './host-routes'
import type { HostSelfTest } from './host-connection'
import type { HostListing, HostListWriteMode } from './host-list'
import type { AccountDocumentRequest, AccountDocumentResult } from './account-documents'
import type { ForwardedHost, SshAddRequest, SshAddResult, SshTargetCandidate, WslAddRequest, WslDistroList } from './remote-machines'
import type { WorkLiveAwarenessRequest, WorkLiveCloseRequest, WorkLiveOpenRequest, WorkLiveOpenResult, WorkLivePushRequest, WorkLivePushResult } from './work-live'
import type { WorkReview, WorkReviewDecide, WorkReviewInboxItem, WorkReviewRequest, WorkReviewStateEntry } from './work-review'
import type { ShareLink, ShareList, ShareResource, ShareRole, ShareSetLinkRequest, ShareSetRequest } from './sharing'
import type { SessionActionLeaf } from './permissions'
import type { HostOrganizationsStatus } from './organization-scope'
import type { WorkTransfer } from './work-transfer'
import type { AgentAuthFlowRequest, AgentAuthMcpTarget, AgentAuthStartResult, AgentAuthSubmitRequest, AgentAuthTarget } from './agent-auth'
import type { McpTask, McpTaskAnswerRequest, McpTaskIdRequest, McpTaskListRequest } from './integrations/mcp-task'
import type { IntegrationResourceWatchListRequest, IntegrationResourceWatchStopRequest, ResourceWatch } from './integrations/resource-watch'
import type { CatalogPage, Integration, IntegrationCatalogListRequest, IntegrationConnectCancelRequest, IntegrationConnection, IntegrationConnectStartRequest, IntegrationConnectStartResult, IntegrationConnectSubmitRequest, IntegrationCreateRequest, IntegrationFacts, IntegrationFoundAddRequest, IntegrationFoundAddResult, IntegrationFoundChangeRequest, IntegrationFoundChangeResult, IntegrationDiscoverRequest, IntegrationFoundListRequest, IntegrationDiscovery, IntegrationFoundTestRequest, IntegrationFoundTestResult, FoundServerList, IntegrationIdRequest, IntegrationProcessStartRequest, IntegrationProbeRequest, IntegrationProbeResult, IntegrationResourceAttachRequest, IntegrationResourceListRequest, IntegrationResourceLists, IntegrationToolSummary, IntegrationUpdateRequest, IntegrationPlace, IntegrationPlaceKeys } from './integration-types'
import type { IntegrationSkill } from './integrations/skills'
import type { IntegrationPromptGetRequest, IntegrationPromptList, IntegrationPromptListRequest, IntegrationPromptText } from './integrations/prompts'
import type { SeatConnectCodeRequest, SeatConnectStartRequest, SeatConnectStartResult, SeatConnectTokenRequest, SeatProviderRequest, SeatRemoveRequest, SeatStatus } from './seats'
import type { AccountAgentProfileResponse, AgentProfileCopy, AgentProfileDocumentPatch, AgentProfileEntriesWrite, AgentProfileStatus, HostAgentProfileDocument } from './agent-profile'
import type { VaultSaveKeyRequest, VaultConnectRequest, VaultConnectResult, VaultConnection } from './vault'
import type { PresenceSetComposingRequest, PresenceSetEditingRequest, PresenceSetFocusRequest, PresenceSnapshotResult } from './presence'
import type { User } from './user'
import type { RpcPlane } from './rpc-planes'


export interface IntroducedHost {
  hostId: string
  label: string
  url: string
  identityKey: string
  introducedAt: number
}

export interface IntroducedHostsSummary {
  automatic?: boolean
  hosts: IntroducedHost[]
  refused: Array<{ hostId: string; label: string }>
}

export interface HostIntroduction {
  hostId: string
  label: string
  urls: string[]
  sessionToken: string
  deviceId: string
  identityKey: string
}



export interface HostEventLoopStall {
  endedAt: number
  durationMs: number
  loadAverage?: number
  cpuCount: number
}

export type RemoteAccessMode = 'off' | 'private' | 'any'

export interface TailscaleServeStatus {
  enabled: boolean
  funnel: boolean
  port: number
  state: 'off' | 'ready' | 'active' | 'other' | 'error'
  url: string | null
  error: string | null
}

export interface PairedDevice {
  deviceId: string
  deviceLabel: string
  pairedAt: number
  lastSeenAt: number
  revokedAt: number | null
  app?: { access: AppAccess; appId: OutsideAppId }
}

export type AppAddressSource = Extract<HostAddressSource, 'solus' | 'tailscale-funnel' | 'tailscale-serve' | 'custom'>

export interface AppAddress {
  source: AppAddressSource
  url: string
  reach: 'internet' | 'tailnet'
}

export type AppAccess = 'read' | 'write' | 'full'

export interface AppSignInRequest {
  requestId: string
  appName: string
  appId: OutsideAppId
  redirectPlace: string
  onThisComputer: boolean
  access: AppAccess
  expiresAt: number
}

export interface ConnectionsServerInfo {
  alwaysOn?: boolean
  accountConnectionsUrl?: string
  host: string
  port: number
  allowLan: boolean
  hostId: string
  routes: HostRoute[]
  cloudWithoutTailnet?: boolean
  tailscaleServe?: TailscaleServeStatus
  sshTarget?: { host: string; user: string }
  identityKey?: string
  remoteAccess: RemoteAccessMode
  requireAuth: boolean
  trustLocalNetwork: boolean
  hostKind: HostKind
  roles: RpcPlane[]
  policy?: {
    mdmSource: string | null
    mdmFingerprint: string | null
    cloud: Array<{ organizationId: string; kind: 'organization' | 'host'; revision: number | null }>
  }
  principal: 'local-owner' | 'remote-owner' | 'org-member' | 'guest' | 'runner' | 'system'
  userId?: string
  user?: User
  organizationId?: string
  displayName?: string
  share?: { resource: ShareResource; role: ShareRole; actions?: readonly SessionActionLeaf[] }
  permissions: Permission[]
  memberWorkspace?: 'preparing'
  recentEventLoopStall?: HostEventLoopStall
}

export interface LocalConnectionInfo {
  attached?: { address: '127.0.0.1' | 'localhost' | '[::1]'; identityKey: string }
  port: number
  token: string
  hostId: string
}

export interface SessionDirectoryPage {
  revision?: string
  records: SessionRecord[]
  pinnedRecords: SessionRecord[]
  nextCursor: string | null
  indexing: boolean
  folders: FolderEntry[]
  projects: Project[] | null
  pins: PinnedSession[]
  attention: AttentionEntry[]
  automations: { id: string; name: string }[]
}


export interface SolusAPI {
  sessionDirectoryOpen(): Promise<SessionDirectoryPage | { error: { status: number; code: string; message: string; retryAfter?: number } }>
  sessionShellOpen(request: import('./session-shell').SessionShellOpenRequest): Promise<import('./session-shell').SessionShellOpenResult>
  start(): Promise<StartInfo>
  serverGetCapabilities(): Promise<HostCapabilities>
  watchSession(input: WatchSessionInput): Promise<WatchSessionResult>
  unwatchSession(sessionId: string): Promise<void>
  prompt(ctx: IpcContext, options: PromptOptions): Promise<PromptDispatchResult>
  sessionPrepare(request: import('./rpc').SessionPrepareRequest): Promise<import('./rpc').SessionPrepareResult>
  sessionRepositoryBundle(request: import('./rpc').SessionRepositoryBundleRequest): Promise<import('./rpc').SessionRepositoryBundleResult>
  sessionRepositoryReceive(request: import('./session-continuation').SessionRepositoryReceiveRequest): Promise<import('./session-continuation').SessionRepositoryReceiveResult>
  sessionNewerCopy(request: import('./session-continuation').SessionNewerCopyRequest): Promise<void>
  sessionContinuationTargets(request: import('./session-continuation').SessionContinuationTargetsRequest): Promise<import('./session-continuation').SessionContinuationTargetsResult>
  sessionContinue(request: import('./session-continuation').SessionContinueRequest): Promise<import('./session-continuation').SessionContinuation>
  sessionContinueCancel(request: import('./session-continuation').SessionContinueCancelRequest): Promise<void>
  sessionContinuationDismiss(request: import('./session-continuation').SessionContinuationDismissRequest): Promise<void>
  retry(ctx: IpcContext, options: PromptOptions): Promise<void>
  sessionQueue(ctx: IpcContext): Promise<SessionQueueSnapshot>
  sessionQueueChange(ctx: IpcContext, mutation: SessionQueueMutation): Promise<SessionQueueSnapshot>
  sessionSuggestions(ctx: IpcContext): Promise<SessionSuggestion[]>
  sessionSuggest(ctx: IpcContext, request: SessionSuggestRequest): Promise<SessionSuggestion>
  sessionSuggestionWithdraw(ctx: IpcContext, suggestionId: string): Promise<boolean>
  sessionSuggestionDecide(ctx: IpcContext, suggestionId: string, decision: SuggestionDecision): Promise<boolean>
  saveFileDialog(defaultName: string, content: string): Promise<string | null>
  openExternal(url: string, options?: { hideAppAfterOpen?: boolean }): Promise<boolean>
  openInFileManager(path: string): Promise<boolean>
  openDesktopFile(path: string, action: 'open' | 'reveal'): Promise<boolean>
  openWorkspaceTarget(request: OpenWorkspaceTargetRequest): Promise<boolean>
  terminal(request: import('./terminal').TerminalRequest): Promise<import('./terminal').TerminalOutput | null>
  resolveTerminal(fallbackTerminalId: TerminalAppId | null): Promise<ResolvedTerminal>
  attachFiles(ctx?: IpcContext): Promise<Attachment[] | null>
  pickAttachmentFolder(initialDirectory: string): Promise<Attachment | null>
  attachFilePaths(paths: string[], ctx?: IpcContext): Promise<Attachment[] | null>
  attachUpload(ctx: IpcContext, request: AttachmentUploadRequest): Promise<string>
  attachUploadToken(ctx: IpcContext, request: AttachmentUploadTokenRequest): Promise<AttachmentUploadTokenResult>
  assetUpload(request: AssetUploadRequest): Promise<AssetUploadResult>
  assetCreateUrl(ctx: IpcContext | undefined, request: AssetCreateUrlRequest): Promise<AssetCreateUrlResult>
  assetFindUrl(ctx: IpcContext | undefined, request: AssetFindUrlRequest): Promise<AssetFindUrlResult | null>
  sessionAttachmentUrl(ctx: IpcContext, request: SessionAttachmentUrlRequest): Promise<AssetCreateUrlResult>
  takeScreenshot(ctx?: IpcContext): Promise<Attachment | null>
  pasteImage(dataUrl: string, ctx?: IpcContext): Promise<Attachment | null>
  transcribeAudio(audio: Float32Array | string, options?: VoiceTranscriptionOptions, ctx?: IpcContext): Promise<{ error: string | null; transcript: string | null }>
  voiceStreamStart(options?: VoiceTranscriptionOptions): Promise<{ streamId: string }>
  voiceStreamFeed(request: VoiceStreamFeedRequest): Promise<VoicePartial>
  voiceStreamFinish(request: VoiceStreamRequest): Promise<VoiceTranscript>
  voiceStreamCancel(request: VoiceStreamRequest): Promise<void>
  warmTranscription(request?: VoiceWarmRequest, ctx?: IpcContext): Promise<void>
  voiceModelStatus(ctx?: IpcContext): Promise<VoiceModelStatus>
  voiceModelRetry(ctx?: IpcContext): Promise<VoiceModelStatus>
  voiceModelSelect(modelId: VoiceModelId, ctx?: IpcContext): Promise<VoiceModelStatus>
  logVoiceTranscription(row: {
    sessionIndex: number
    firstStartedAt: string | null
    startedAt: string | null
    listeningMs: number | null
    transcribeMs: number
    prompt: string
    promptChars: number
    promptWords: number
    totalListeningMs: number
    success: boolean
  }): Promise<void>
  searchFiles(query: string, roots: string[], ctx?: IpcContext): Promise<{ files: FileMatch[] }>
  listIgnoredProjectFiles(cwd: string): Promise<IgnoredProjectFiles>
  setWorktreeIncluded(cwd: string, changes: WorktreeIncludeChange[]): Promise<IgnoredProjectFiles>
  readWorktreeIncludedFiles(cwd: string): Promise<CopiedProjectFile[]>
  searchProjectContents(ctx: IpcContext, request: ProjectContentSearchRequest): Promise<ProjectContentSearchResult>
  listDirectory(path: string, showHidden?: boolean, annotate?: boolean, checkoutRoot?: string): Promise<DirectoryListResult>
  createDirectory(path: string): Promise<CreateDirectoryResult>
  mutateHostPath(mutation: HostPathMutation): Promise<HostPathMutationResult>
  readProjectFile(ctx: IpcContext, request: FilePreviewRequest): Promise<FilePreviewResult>
  listProjectFiles(ctx: IpcContext, request?: ProjectFilesRequest): Promise<ProjectFilesResult>
  mutateProjectFile(ctx: IpcContext, request: ProjectFileMutationRequest): Promise<ProjectFileMutationResult>
  writeFile(ctx: IpcContext, request: WriteFileRequest): Promise<WriteFileResult>
  codeIntelSymbolAt(ctx: IpcContext, request: CodeIntelSymbolRequest): Promise<CodeIntelSymbolResult>
  codeIntelReferences(ctx: IpcContext, request: CodeIntelReferencesRequest): Promise<CodeIntelReferencesResult>
  codeIntelDocs(request: CodeIntelDocsRequest): Promise<CodeIntelDocsResult>
  codeIntelStatus(ctx: IpcContext | null, request?: CodeIntelStatusRequest): Promise<CodeIntelStatus>
  codeIntelInstall(request: CodeIntelInstallRequest): Promise<CodeIntelInstallResult>
  codeIntelReindex(ctx: IpcContext, request?: CodeIntelReindexRequest): Promise<CodeIntelReindexResult>
  respondPermission(ctx: IpcContext, askingSessionId: string, questionId: string, optionId: string, updatedPlan?: string, feedback?: string): Promise<boolean>
  writePlanFile(filePath: string, content: string, ctx?: IpcContext): Promise<{ ok: boolean; error?: string }>
  respondQuestion(ctx: IpcContext, askingSessionId: string, questionId: string, answers: Record<string, string>): Promise<boolean>
  rateLimitDecision(ctx: IpcContext, action: RateLimitDecisionAction): Promise<boolean>
  cancelQueuedPrompt(ctx: IpcContext, queueId: string): Promise<boolean>
  editQueuedPrompt(ctx: IpcContext, queueId: string, text: string): Promise<boolean>
  bindRuntimeSession(ctx: IpcContext): Promise<RuntimeSessionInfo | null>
  resetSession(ctx: IpcContext): Promise<void>
  acceptPlan(ctx: IpcContext, request: AcceptPlanRequest): Promise<AcceptPlanResult>
  sessionRecordList(filter?: SessionRecordListFilter, onFirstPage?: (page: SessionRecordList) => void): Promise<SessionRecordList>
  sessionRecordGet(sessionId: string): Promise<SessionRecord | null>
  sessionRecordSearch(query: SessionRecordSearchQuery): Promise<SessionRecordSearch>
  sessionCloudList(sessionIds?: readonly string[]): Promise<SessionRecord[]>
  sessionMove(sessionId: string, organizationId: string): Promise<SessionRecord>
  sessionTurnDiff(sessionId: string, turnIndex: number): Promise<SessionTurnDiff>
  sessionCompleteTree(sessionId: string, completedRemoteIds: string[]): Promise<SessionTreeCompletion>
  sessionUpdate(sessionId: string, change: SessionChange): Promise<SessionChanged>
  sessionPullRequests(sessionId: string): Promise<SessionPullRequestState>
  sessionPullRequestPut(sessionId: string, url: string): Promise<void>
  sessionPullRequestDelete(sessionId: string, pullRequest: { repository: string; number: number }): Promise<void>
  sessionRecordUpsert(record: SessionRecordUpsert): Promise<SessionRecord>
  projectList(options?: ProjectListOptions): Promise<Project[]>
  projectSave(project: Project): Promise<Project>
  projectMemberFolders(projectId: string): Promise<ProjectMemberFoldersRead>
  projectScanFolder(path: string): Promise<ProjectFolderScan>
  sharedProjectDirectory(organizationId: string, options?: { refresh?: boolean }): Promise<SharedProjectDirectory>
  sharedProjectCreate(organizationId: string, draft: SharedProjectDraft): Promise<SharedProject>
  sharedProjectUpdate(organizationId: string, projectId: string, version: string, draft: SharedProjectDraft): Promise<SharedProjectSaveResult>
  sharedProjectDelete(organizationId: string, projectId: string): Promise<void>
  projectSetUp(request: ProjectSetUpRequest): Promise<ProjectSetUpResult>
  projectKeepFolder(organizationId: string, sharedProjectId: string, path: string): Promise<KeptFolder>
  projectPublishFolder(path: string, request: ProjectPublishFolderRequest): Promise<ProjectRepository>
  projectFolderMove(path: string): Promise<string>
  sessionAttachFolder(sessionId: string, path: string): Promise<SessionFolder[]>
  sessionDetachFolder(sessionId: string, path: string): Promise<SessionFolder[]>
  taskFolderOf(path: string): Promise<TaskFolder | null>
  sessionAddRepositoryWorktree(sessionId: string, repositoryPath: string): Promise<SessionFolder[]>
  sessionWorktreeCandidates(sessionId: string): Promise<ProjectMemberFolder[]>
  loadSession(sessionId: string, projectPath?: string, ctx?: IpcContext, provider?: AgentId, limit?: number, options?: { deferToolInputs?: boolean }): Promise<WireSessionLoadMessage[]>
  loadSessionSubagent(request: SessionSubagentRequest): Promise<SessionHistoryPage>
  loadSessionPage(request: SessionHistoryPageRequest): Promise<SessionHistoryPage>
  loadSessionToolInputs(request: SessionToolInputsRequest): Promise<SessionToolInput[]>
  artifactFrameHeightReport(report: ArtifactFrameHeightReport): Promise<void>
  loadReplyVisualLayout(request: ReplyVisualLayoutRequest): Promise<ReplyHtmlLayout[] | null>
  loadSessionPreview(sessionId: string, projectPath?: string, ctx?: IpcContext, provider?: AgentId): Promise<SessionPreviewResult>
  loadSessionMessageWindow(request: SessionMessageWindowRequest): Promise<SessionMessageWindow>
  sessionWorkspace(request: import('./session-workspace').SessionWorkspaceRequest): Promise<import('./session-workspace').SessionWorkspaceState>
  getSessionInfo(sessionId: string): Promise<SessionMeta | null>
  getSessionInfos(sessionIds: string[]): Promise<Array<SessionMeta | null>>
  describeSession(sessionId: string): Promise<SessionDescription>
  generateSessionMetadata(
    promptText: string,
    cwd: string,
    context?: SessionMetadataGenerationContext,
  ): Promise<SessionGeneratedMetadata | null>
  ensureBackgroundSessionTitle(sessionId: string): Promise<string | null>
  setSessionTitle(
    sessionId: string,
    title: string | null,
    source?: 'generated' | 'manual',
    generatedDescription?: string,
    publishEvent?: boolean,
  ): Promise<void>
  setSessionBranch(sessionId: string, branch: string): Promise<void>
  sessionPullRequestWatch(sessionId: string, repository: string, number: number, watching: boolean): Promise<SessionPullRequestWatchOutcome>
  sessionArtifactsList(sessionId: string): Promise<SessionArtifacts>
  sessionTree(sessionId: string, includeRelations?: boolean): Promise<SessionTree>
  sessionLineageHistory(parentSessionId: string, childSessionId: string, before?: string, turnLimit?: number): Promise<SessionHistoryPage>
  sessionMergeBackPrompt(sessionId: string): Promise<SessionMergeBackPrompt>
  listRecentProjects(): Promise<RecentProject[]>
  trackRecentProject(path: string): Promise<void>
  listPlans(projectPath?: string, allProjects?: boolean, ctx?: IpcContext): Promise<PlanDescriptor[]>
  loadPlanContent(sessionId: string, projectPath: string, planToolUseId: string, ctx?: IpcContext, provider?: AgentId): Promise<string | null>
  getThreadGoal(threadId: string, ctx?: IpcContext, provider?: AgentId): Promise<ThreadGoal | null>
  setThreadGoal(request: ThreadGoalSetRequest, ctx?: IpcContext, provider?: AgentId): Promise<ThreadGoal>
  clearThreadGoal(threadId: string, ctx?: IpcContext, provider?: AgentId): Promise<boolean>
  compactSession(ctx: IpcContext): Promise<void>
  loadPlanAnnotations(sessionId: string, planToolUseId: string, ctx?: IpcContext): Promise<PlanAnnotations | null>
  savePlanAnnotations(annotations: PlanAnnotations, ctx?: IpcContext): Promise<{ ok: boolean }>
  toggleBookmarkPlan(sessionId: string, projectPath: string, cwd: string, planToolUseId: string, title: string, ctx?: IpcContext): Promise<PlanAnnotations>
  detectEditors(ctx?: IpcContext): Promise<{ editors: DetectedEditor[]; terminals: DetectedTerminal[] }>

  atlassianStatus(): Promise<AtlassianStatus>
  atlassianStartOAuth(callbackBaseUrl?: string): Promise<AtlassianOAuthStartResult>
  atlassianCancelOAuth(): Promise<void>
  atlassianConnectApiToken(input: AtlassianApiTokenInput): Promise<AtlassianApiTokenConnectResult>
  atlassianDisconnect(): Promise<void>
  atlassianJiraProjects(): Promise<AtlassianJiraProject[]>
  connectionsGetServerInfo(): Promise<ConnectionsServerInfo>
  connectionsListEndpoints(): Promise<Array<{ kind: 'loopback' | 'lan' | 'tailnet'; label: string; host: string; port: number }>>
  connectionsGeneratePairToken(): Promise<{ token: string; code: string; expiresAt: number }>
  connectionsListSessions(): Promise<Array<{ id: string; deviceLabel: string; deviceId: string | null; connectedAt: number; connectionCount: number; connectionIds: string[] }>>
  hostsAddOverSsh(request: SshAddRequest): Promise<SshAddResult>
  hostsListForwarded(): Promise<ForwardedHost[]>
  hostsUnlockForwarded(args: { hostId: string; authSecret: string }): Promise<ForwardedHost>
  hostsListWslDistros(): Promise<WslDistroList>
  hostsListSshConfigHosts(): Promise<SshTargetCandidate[]>
  hostsAddWsl(request: WslAddRequest): Promise<SshAddResult>
  hostsRemoveForwarded(args: { hostId: string; stopRemote: boolean }): Promise<{ removed: boolean }>
  hostsPair(request: HostPairRequest): Promise<HostListing>
  hostsListPaired(): Promise<HostPairingsSnapshot>
  hostsLinkedSessionPage(hostId: string, sessionId: string, before: string | null, turnLimit: number): Promise<{ meta: SessionMeta; page: SessionHistoryPage }>
  hostsPairApprovals(): Promise<PairApprovalRequest[]>
  hostsPairApprovalDecide(requestId: string, decision: PairApprovalDecision): Promise<boolean>
  hostsPairClient(hostId: string): Promise<HostClientPairing>
  hostsForget(hostId: string): Promise<{ removed: boolean }>
  hostListRead(): Promise<HostListing[]>
  hostListPut(listing: HostListing, mode?: HostListWriteMode): Promise<HostListing | void>
  hostListRemove(id: string): Promise<void>
  connectionsListDevices(): Promise<PairedDevice[]>
  connectionsAppEndpoint(): Promise<{ localUrl: string; publicUrl: string | null; addresses: AppAddress[] }>
  connectionsTestAppAddress(args: { source: AppAddressSource }): Promise<{ reachable: boolean; reason: string | null }>
  connectionsSetTailscaleFunnel(args: { enabled: boolean }): Promise<TailscaleServeStatus>
  connectionsCreateAppPairingCode(args: { access: AppAccess }): Promise<{ code: string; access: AppAccess; expiresAt: number }>
  connectionsReadAppSignIn(args: { requestId: string } | { checkCode: string }): Promise<AppSignInRequest>
  connectionsDecideAppSignIn(args: { requestId: string; decision: 'approve' | 'deny' }): Promise<{ ok: true }>
  connectionsRevokeDevice(args: { deviceId: string }): Promise<{ ok: boolean }>
  connectionsSetRemoteAccess(args: { remoteAccess: RemoteAccessMode }): Promise<{ remoteAccess: RemoteAccessMode; host: string; port: number; allowLan: boolean; requireAuth: boolean }>
  connectionsGetTailscaleServe(): Promise<TailscaleServeStatus>
  connectionsEnableTailscaleServe(args: { port: number }): Promise<TailscaleServeStatus>
  connectionsDisableTailscaleServe(): Promise<TailscaleServeStatus>
  connectionsSetTrustLocalNetwork(args: { trustLocalNetwork: boolean }): Promise<{ trustLocalNetwork: boolean }>
  authRenew(request: { accessToken: string }): Promise<{ expiresAt: number }>
  accountPresent(request: { accessToken: string }): Promise<{ delegated: boolean }>
  solusApiRequest(request: SolusApiRequest): Promise<SolusApiResponse>
  hostIntroductionsList(): Promise<IntroducedHostsSummary>
  hostIntroductionIssue(args: { hostId: string; label: string }): Promise<HostIntroduction>
  hostIntroductionAccept(args: { introduction: HostIntroduction; grantedDeviceId: string }): Promise<{ ok: true }>
  hostIntroductionForget(args: { hostId: string }): Promise<{ forgotten: boolean }>
  hostIntroductionAllow(args: { hostId: string }): Promise<{ allowed: boolean }>
  uplinkRegister(args: HostRegistrationRequest): Promise<UplinkStatus>
  uplinkStatus(): Promise<UplinkStatus>
  hostAccountGet(): Promise<HostAccountState>
  hostAccountConnect(request: { accessToken?: string }): Promise<HostAccountState>
  hostAccountDisconnect(): Promise<HostAccountState>
  hostAddressSharingGet(): Promise<HostAddressSharing>
  hostAddressSharingSet(request: { shared: boolean }): Promise<HostAddressSharing>
  hostSelfTest(): Promise<HostSelfTest>
  hostOrganizations(): Promise<HostOrganizationsStatus>
  hostPolicy(): Promise<PolicySet>
  hostSetInsightsOptIn(organizationId: string, enabled: boolean): Promise<HostOrganizationsStatus>
  workExportForCloud(workId: string): Promise<WorkTransfer>
  workMarkMoved(workId: string, fingerprint: string, organizationId: string): Promise<void>
  workUpload(transfer: WorkTransfer): Promise<{ workId: string; organizationId: string }>
  shareGet(request: { resource: ShareResource }): Promise<ShareList>
  shareSet(request: ShareSetRequest): Promise<ShareList>
  shareSetLink(request: ShareSetLinkRequest): Promise<ShareLink | null>
  shareLinkOrigin(resource: ShareResource): Promise<{ origin: string | null }>
  claudeAutoModeRestriction(request: import('./claude-auto-mode').ClaudeAutoModeTarget): Promise<import('./claude-auto-mode').ClaudeAutoRestriction | null>
  providerInstanceStatus(request: ProviderInstanceTarget): Promise<ProviderInstanceStatus>
  providerInstanceSignIn(request: ProviderInstanceSignIn): Promise<SeatConnectStartResult>
  providerInstanceSubmitCode(request: ProviderInstanceCode): Promise<{ submitted: true }>
  providerInstanceCancelSignIn(request: ProviderInstanceTarget): Promise<{ cancelled: boolean }>
  providerInstanceSignOut(request: ProviderInstanceTarget): Promise<ProviderInstanceStatus>
  providerInstancesGet(): Promise<ProviderInstancesSnapshot>
  providerInstancesWrite(request: ProviderInstancesWrite): Promise<ProviderInstancesSnapshot>
  seatList(): Promise<SeatStatus[]>
  seatConnectStart(request: SeatConnectStartRequest): Promise<SeatConnectStartResult>
  seatConnectSubmitCode(request: SeatConnectCodeRequest): Promise<{ submitted: true }>
  seatConnectCancel(request: SeatProviderRequest): Promise<{ cancelled: boolean }>
  seatConnectToken(request: SeatConnectTokenRequest): Promise<SeatStatus>
  seatDisconnect(request: SeatProviderRequest): Promise<SeatStatus>
  seatRemove(request: SeatRemoveRequest): Promise<{ removed: number }>
  mcpStartupList(): Promise<import('./agent-auth').McpStartupIssue[]>
  mcpStartupToggle(issue: import('./agent-auth').McpStartupIssue): Promise<void>
  agentAuthStart(target: AgentAuthTarget): Promise<AgentAuthStartResult>
  agentAuthSubmit(request: AgentAuthSubmitRequest): Promise<{ submitted: true }>
  agentAuthCancel(request: AgentAuthFlowRequest): Promise<{ cancelled: boolean }>
  agentAuthSignOut(target: AgentAuthMcpTarget): Promise<{ message: string }>
  integrationCatalogList(request: IntegrationCatalogListRequest): Promise<CatalogPage>
  integrationProbe(request: IntegrationProbeRequest): Promise<IntegrationProbeResult>
  mcpAppRead(request: McpAppRequest): Promise<McpAppSnapshot>
  mcpAppLiveRead(request: McpAppLiveRequest): Promise<McpAppLiveDocument | null>
  mcpAppToolInfo(request: McpAppToolRequest): Promise<McpAppToolInfo>
  mcpAppCallTool(request: McpAppCallRequest): Promise<string>
  mcpAppReadResource(request: McpAppResourceRequest): Promise<string>
  mcpAppUpdateModelContext(request: McpAppModelContextRequest): Promise<void>
  appList(): Promise<AppSummary[]>
  appRead(request: AppRequest): Promise<AppState>
  appUi(request: import('./apps').AppUiRequest): Promise<AppUi | null>
  appIcon(request: AppRequest): Promise<AppIcon | null>
  appCall(request: AppCallRequest): Promise<string>
  appStop(request: AppRequest): Promise<AppState>
  appStart(request: AppRequest): Promise<AppState>
  appDelete(request: AppRequest): Promise<boolean>
  appVersions(request: AppRequest): Promise<AppVersionView[]>
  appVersionDiff(request: AppVersionRequest): Promise<AppVersionDiff>
  appActivate(request: AppVersionRequest): Promise<AppState>
  appSchedules(request: AppRequest): Promise<AppScheduleView[]>
  appScheduleSet(request: AppScheduleSetRequest): Promise<AppScheduleView[]>
  appScheduleRun(request: AppScheduleRequest): Promise<AppScheduleView[]>
  appScheduleCalendar(request: AppScheduleCalendarRequest): Promise<AppScheduleCalendar>
  appSecretSet(request: AppSecretSetRequest): Promise<AppState>
  appConfigSet(request: AppConfigSetRequest): Promise<AppState>
  appWebhooks(request: AppRequest): Promise<AppWebhookView[]>
  appWebhookRotateSecret(request: AppWebhookRequest): Promise<AppWebhookView[]>
  appCalls(request: AppCallsRequest): Promise<AppCallView[]>
  appSessions(request: AppRequest): Promise<AppSessionLink[]>
  appSessionLink(request: AppSessionRequest): Promise<AppSessionLink[]>
  appSessionUnlink(request: AppSessionRequest): Promise<AppSessionLink[]>
  appRevisions(request: AppRequest): Promise<AppRevisionView[]>
  appRevisionDiff(request: AppRevisionRequest): Promise<AppRevisionDiff>
  appStepSource(request: AppStepSourceRequest): Promise<AppStepSource | null>
  appDeploy(request: AppDeployRequest): Promise<AppDeployReceipt>
  appBuildLog(request: AppVersionRequest): Promise<AppBuildLog>
  appDeployPreflight(request: AppDeployPreflightRequest): Promise<AppDeployPreflight>
  appPublish(request: AppPublishRequest): Promise<AppPublishReceipt>
  appUnpublish(request: AppRequest): Promise<void>
  appDeployment(request: AppRequest): Promise<AppDeploymentView | null>
  appDeploymentLogs(request: AppDeploymentLogsRequest): Promise<string>
  appPublishPlaces(): Promise<AppPublishPlaces>
  appTailscaleKeySet(request: AppTailscaleKeySetRequest): Promise<AppPublishPlaces>
  appContainerRun(request: AppContainerRunRequest): Promise<AppContainerAddress>
  appContainerStatus(request: AppContainerRequest): Promise<AppContainerState>
  appContainerLogs(request: AppContainerLogsRequest): Promise<string>
  appContainerRemove(request: AppContainerRequest): Promise<void>
  appContainerManage(request: AppContainerManageRequest): Promise<AppContainerManageAnswer>
  appSetAgentAccess(request: AppAgentAccessRequest): Promise<AppState>
  appSetOperationAgentSetting(request: AppOperationAgentSettingRequest): Promise<AppState>
  appUpdate(request: AppUpdateRequest): Promise<AppState>
  appCallRead(request: AppCallReadRequest): Promise<AppCallDetail | null>
  appMetrics(request: AppRequest): Promise<AppMetrics>
  appCallStats(request: AppCallStatsRequest): Promise<AppCallStats>
  appRuns(request: AppRunsRequest): Promise<AppRunView[]>
  appRunRead(request: AppRunRequest): Promise<AppRunDetail | null>
  appRunTerminate(request: AppRunRequest): Promise<AppRunDetail>
  appRunRetry(request: AppRunRequest): Promise<AppRunDetail>
  appRunDismiss(request: AppRunRequest): Promise<AppRunDetail>
  appSignals(request: AppRequest): Promise<AppSignalView[]>
  appSignalOccurrences(request: AppSignalOccurrencesRequest): Promise<AppSignalOccurrence[]>
  appSignalActionSave(request: AppSignalActionSaveRequest): Promise<AppSignalView[]>
  appSignalActionDelete(request: AppSignalActionRequest): Promise<AppSignalView[]>
  appFiles(request: AppRequest): Promise<AppFileView[]>
  appFileRemove(request: AppFileRequest): Promise<AppFileView[]>
  appModelCalls(request: AppModelCallsRequest): Promise<AppModelCallView[]>
  appModelCallRead(request: AppModelCallRequest): Promise<AppModelCallView | null>
  appModelCallCancel(request: AppModelCallRequest): Promise<AppModelCallView>
  integrationList(): Promise<Integration[]>
  integrationGet(request: IntegrationIdRequest): Promise<Integration | null>
  integrationCreate(request: IntegrationCreateRequest): Promise<Integration>
  integrationUpdate(request: IntegrationUpdateRequest): Promise<Integration>
  integrationRemove(request: IntegrationIdRequest): Promise<{ removed: boolean }>
  integrationPlace(request: IntegrationPlace): Promise<IntegrationPlaceKeys>
  integrationTools(request: IntegrationIdRequest): Promise<IntegrationToolSummary[]>
  integrationFacts(request: IntegrationIdRequest): Promise<IntegrationFacts>
  integrationProcessStart(request: IntegrationProcessStartRequest): Promise<IntegrationFacts>
  integrationProcessStop(request: IntegrationIdRequest): Promise<{ stopped: boolean }>
  integrationFoundList(request: IntegrationFoundListRequest): Promise<FoundServerList>
  integrationDiscover(request: IntegrationDiscoverRequest): Promise<IntegrationDiscovery>
  integrationFoundAdd(request: IntegrationFoundAddRequest): Promise<IntegrationFoundAddResult>
  integrationFoundTest(request: IntegrationFoundTestRequest): Promise<IntegrationFoundTestResult>
  integrationFoundChange(request: IntegrationFoundChangeRequest): Promise<IntegrationFoundChangeResult>
  integrationSkillList(place?: IntegrationPlace): Promise<IntegrationSkill[]>
  integrationPromptList(request: IntegrationPromptListRequest): Promise<IntegrationPromptList>
  integrationPromptGet(request: IntegrationPromptGetRequest): Promise<IntegrationPromptText>
  integrationResourceList(request: IntegrationResourceListRequest): Promise<IntegrationResourceLists>
  integrationResourceAttach(ctx: IpcContext, request: IntegrationResourceAttachRequest): Promise<Attachment[]>
  integrationResourceWatchList(request: IntegrationResourceWatchListRequest): Promise<ResourceWatch[]>
  integrationResourceWatchStop(request: IntegrationResourceWatchStopRequest): Promise<boolean>
  mcpTaskList(request: McpTaskListRequest): Promise<McpTask[]>
  mcpTaskCancel(request: McpTaskIdRequest): Promise<boolean>
  mcpTaskAnswer(request: McpTaskAnswerRequest): Promise<boolean>
  integrationConnectionList(): Promise<IntegrationConnection[]>
  integrationConnectStart(request: IntegrationConnectStartRequest): Promise<IntegrationConnectStartResult>
  integrationConnectSubmit(request: IntegrationConnectSubmitRequest): Promise<{ submitted: true }>
  integrationConnectCancel(request: IntegrationConnectCancelRequest): Promise<{ cancelled: boolean }>
  integrationDisconnect(request: IntegrationIdRequest): Promise<{ disconnected: boolean }>
  integrationCliSetup(request: AtlassianCliSetupRequest): Promise<AtlassianCliSetup>
  agentProfileRead(): Promise<AgentProfileCopy>
  agentProfileApply(copy: AgentProfileCopy): Promise<AgentProfileStatus>
  agentProfilePull(): Promise<AgentProfileStatus>
  agentProfileStatus(): Promise<AgentProfileStatus>
  agentProfileDocumentGet(): Promise<HostAgentProfileDocument>
  agentProfileDocumentPatch(change: AgentProfileDocumentPatch): Promise<HostAgentProfileDocument>
  personalSettingsGet(): Promise<HostPersonalSettings>
  personalSettingsPatch(change: PersonalSettingsPatch): Promise<PersonalSettingsPatchResult>
  personalSettingsChanged(): Promise<HostPersonalSettings>
  personalSettingsSyncSet(syncSettings: boolean): Promise<HostPersonalSettings>
  presenceSnapshot(): Promise<PresenceSnapshotResult>
  presenceSetFocus(request: PresenceSetFocusRequest): Promise<void>
  presenceSetComposing(request: PresenceSetComposingRequest): Promise<void>
  presenceSetEditing(request: PresenceSetEditingRequest): Promise<void>
  vaultKeyStatus(ref: VaultKeyRef): Promise<VaultKeyStatus>
  vaultKeySave(input: VaultKeySave): Promise<void>
  vaultKeyDisconnect(ref: VaultKeyRef): Promise<void>
  vaultList(): Promise<VaultState>
  vaultItemSave(request: VaultItemSaveRequest): Promise<VaultItem>
  vaultItemDelete(id: string): Promise<void>
  vaultItemReveal(request: VaultItemRevealRequest): Promise<string>
  vaultOnePasswordConnect(request: VaultOnePasswordConnectRequest): Promise<VaultState>
  vaultOnePasswordDisconnect(): Promise<VaultState>
  vaultOnePasswordItems(): Promise<OnePasswordItemSummary[]>
  vaultImport(request: VaultImportRequest): Promise<VaultImportResult>
  configGet(): Promise<HostConfigSnapshot>
  environmentNameSet(name: string | null): Promise<void>
  configUpdate(patch: HostConfigPatch): Promise<HostConfigSnapshot>
  textGenerationSettingsGet(): Promise<TextGenerationSettingsSnapshot>
  otelSettingsGet(): Promise<OtelSettingsSnapshot>
  discoverServers(): Promise<DiscoveredServer[]>
  setProjectsBaseDirectory(path: string): Promise<Pick<HostCapabilities, 'projectsBaseDirectory' | 'projectsBaseDirectoryIsSet'>>
  setupInstallAgentCli(args: { agent: SetupAgent; installation?: 'native' | 'existing' }): Promise<SetupStepResult>
  setupCheckAgentAuth(args: { agent: SetupAgent }): Promise<SetupAgentAuthCheckResult>
  setupListGithubRepos(): Promise<SetupGithubReposResult>
  setupCloneProject(args: SetupCloneProjectRequest): Promise<SetupCloneProjectResult>
  setupSyncProject(args: SetupSyncProjectRequest): Promise<SetupAdoptProjectResult>
  setupAdoptProject(args: { path: string; cloneUrl?: string }): Promise<SetupAdoptProjectResult>
  setupCreateProject(args: { name: string; parent?: string }): Promise<SetupAdoptProjectResult>
  setupHostReadiness(): Promise<HostReadiness>
  setupInstallGit(): Promise<SetupStepResult>
  setupInstallGh(): Promise<SetupStepResult>
  setupSetGitIdentity(args: GitCommitIdentity): Promise<GitCommitIdentity>
  setupCheckSshAccess(args: { host?: string }): Promise<SetupSshAccessResult>
  setupAuthorizeGhCli(): Promise<{ ok: true }>
  setupInstallGitCredentialHelper(): Promise<{ ok: true }>

  hostUpdateStatus(): Promise<HostUpdateStatus>
  hostCheckForUpdates(): Promise<HostUpdateStatus>
  hostInstallUpdate(): Promise<HostUpdateStatus>
  hostCancelUpdate(): Promise<HostUpdateStatus>

  modelProfilesStatus(): Promise<ModelProfilesStatus>
  modelProfilesRefresh(): Promise<ModelProfilesStatus>
  modelProfilesCheck(): Promise<ModelProfilesStatus>

  listAttention(): Promise<AttentionEntry[]>
  notificationsCapability(): Promise<NotificationsCapability>
  notificationsList(request: NotificationListRequest): Promise<NotificationPage>
  notificationsEvents(request: NotificationEventsRequest): Promise<NotificationEvents | null>
  notificationsCount(): Promise<NotificationCount>
  notificationsSetRead(request: NotificationSetRead): Promise<NotificationStateResult>
  notificationsSetDone(request: NotificationSetDone): Promise<NotificationStateResult>
  notificationsRunAction(request: NotificationRunAction): Promise<NotificationRunActionResult>

  forkSessionFromResponse(request: { sessionId: string; sourceThreadId: string; targetSessionId: string; pointId: string }): Promise<SessionRecord>
  createHeadlessSession(request: HeadlessSessionRequest): Promise<{ sessionId: string; agentSessionId: string }>
  promptHeadlessSession(request: HeadlessPromptRequest): Promise<import('./types').HeadlessPromptResult>
  readSessionExchanges(sessionId: string, exchangeIds: string[]): Promise<import('./session-exchange').ExchangeUpdate[]>
  answerSessionRequest(sessionId: string, questionId: string, answer: import('./session-exchange').SessionRequestAnswer): Promise<boolean>
  releaseSessionRateLimit(sessionId: string): Promise<boolean>
  sessionRequestRemind(sessionId: string, questionId: string): Promise<boolean>
  decidePendingPlan(sessionId: string, decision: 'approve' | 'request_changes', comment?: string): Promise<import('./session-exchange').PlanDecision>
  decideSessionPlan(ctx: IpcContext, targetSessionId: string, decision: 'approve' | 'request_changes', comment?: string): Promise<boolean>
  stopSession(sessionId: string): Promise<boolean>
  stopSessionTurn(sessionId: string, expectedTurnId?: string): Promise<string | null>
  stopBackgroundTasks(sessionId: string): Promise<boolean>
  stopSessionSubagent(sessionId: string, toolId: string): Promise<boolean>
  continueSetupLocally(sessionId: string): Promise<boolean>

  providerStatus(ctx: IpcContext): Promise<AuthStatus>
  providerConnect(ctx: IpcContext): Promise<AuthStatus>
  providerCancelConnect(ctx: IpcContext): Promise<void>
  providerDisconnect(ctx: IpcContext): Promise<void>
  githubExportCredential(): Promise<GithubDelegatedCredential>
  providerViewer(ctx: IpcContext): Promise<ProviderViewer>
  providerRepositories(providerId: ProviderId): Promise<ProviderRepository[]>


  prList(ctx: IpcContext, filter?: PrFilter, page?: number, cursor?: string): Promise<PrListPage>
  prListStats(repo: RepoRef, revisions: PrListRevision[]): Promise<PrListStat[]>
  prListProjects(ctx: IpcContext, projectRoots: string[], filter?: PrFilter, after?: PrProjectCursor[]): Promise<PrProjectListing[]>
  prFilterOptions(ctx: IpcContext, field: PrFilterField, query: string): Promise<PrFilterChoice[]>
  prSetInterest(repo: RepoRef, interests: PrInterest[], checkout?: IpcContext): Promise<PrSyncChange>
  prRepository(ctx: IpcContext): Promise<RepoRef>
  prGuideMetadata(ctx: IpcContext, request: PrGuideMetadataRequest): Promise<PrGuideMetadata | null>
  prOpenReview(pr: PrRef): Promise<PrReviewTarget>
  prGetDiff(request: PrDiffRequest): Promise<PrDiffSlice>
  prGetDiffFileContents(request: PrDiffFileContentsRequest): Promise<PrDiffFileContents>
  prPrepareCheckout(ctx: IpcContext, target: PrReviewTarget): Promise<PrCheckoutContext>
  prGetDetail(pr: PrRef): Promise<PullRequest>
  prUpdate(pr: PrRef, patch: PullRequestUpdate, sessionId?: string): Promise<PullRequest>
  prReact(pr: PrRef, targetId: string | null, content: PrReactionContent, add: boolean): Promise<PrReactions>
  prGetOverview(pr: PrRef, options?: { includeCommits?: boolean }): Promise<PullRequestOverview>
  prChangedFiles(pr: PrRef): Promise<ChangedFileStat[]>
  prListThreads(pr: PrRef): Promise<ReviewThread[]>
  prListComments(pr: PrRef): Promise<PrConversationItem[]>
  prListCommits(pr: PrRef): Promise<PrCommit[]>
  prGetStack(pr: PrRef): Promise<PrStack | null>
  prListReviewers(pr: PrRef): Promise<PrReviewer[]>
  prListReviewerCandidates(pr: PrRef): Promise<PrReviewerCandidate[]>
  prRequestReviewers(pr: PrRef, logins: string[]): Promise<PrReviewer[]>
  prRemoveRequestedReviewer(pr: PrRef, reviewerId: string, kind?: PrReviewerKind): Promise<PrReviewer[]>
  prListLabelCandidates(pr: PrRef): Promise<PrLabel[]>
  prSetLabels(pr: PrRef, names: string[]): Promise<PullRequest>
  prUpdateLifecycle(pr: PrRef, action: PrStateAction, expectedHeadSha: string): Promise<PullRequest>
  prSubmitReview(pr: PrRef, review: DraftReview, checkout?: IpcContext): Promise<void>
  prAddIssueComment(pr: PrRef, body: string): Promise<void>
  prDeleteIssueComment(pr: PrRef, commentId: string): Promise<void>
  prListArtifacts(pr: PrRef): Promise<PrArtifact[]>
  prReadArtifact(pr: PrRef, artifactNumber: number): Promise<PrArtifactContent>
  prPublishWorkArtifact(pr: PrRef, work: PrWorkArtifact): Promise<PrArtifactPublished>
  prDeleteArtifact(pr: PrRef, name: string): Promise<void>
  prInterdiff(ctx: IpcContext, pr: PrReviewContext): Promise<import('@solus/contracts/types').PrInterdiffResult>
  prReplyThread(pr: PrRef, threadId: string, body: string): Promise<ReviewComment>
  prResolveThread(pr: PrRef, threadId: string): Promise<void>
  prUnresolveThread(pr: PrRef, threadId: string): Promise<void>
  prGenerateGuides(ctx: IpcContext, numbers: number[]): Promise<void>
  prRefresh(repo: RepoRef): Promise<void>
  prMerge(pr: PrRef, method: MergeMethod, expectedHeadSha: string): Promise<PrMergeResult>
  prEnableAutoMerge(pr: PrRef, method: MergeMethod, expectedHeadSha: string): Promise<PullRequest>
  prSetMergeQueue(pr: PrRef, action: 'enqueue' | 'dequeue', expectedHeadSha: string): Promise<PullRequest>
  prDisableAutoMerge(pr: PrRef): Promise<PullRequest>
  prUpdateBranch(pr: PrRef, expectedHeadSha: string): Promise<PullRequest>
  prRevert(pr: PrRef): Promise<PrRevertResult>
  prMergeStack(request: PrStackMergeRequest): Promise<PrStackMergeResult>
  prEnableStackAutoMerge(request: PrStackMergeRequest): Promise<PrStackMergeResult>
  prDisableStackAutoMerge(pr: PrRef, stackNumber: number): Promise<PullRequest>
  prMediaUrl(ctx: IpcContext | undefined, githubMediaUrl: string, repository?: string): Promise<AssetCreateUrlResult>
  prPendingWorkflowRuns(pr: PrRef): Promise<PrPendingWorkflowRuns>
  prApproveWorkflowRuns(pr: PrRef, expectedHeadSha: string): Promise<PrWorkflowApprovalResult>
  prViewedFiles(pr: PrRef): Promise<PrViewedFiles>
  prSetFilesViewed(pr: PrRef, changes: PrViewedFileChange[]): Promise<void>
  prPrepareConflictResolution(ctx: IpcContext, number: number): Promise<PrConflictResolutionResult>
  prChecks(repo: RepoRef, numbers?: number[]): Promise<PrChecksSnapshot>

  usageLimits(options?: UsageLimitsReadOptions): Promise<AgentUsageLimits[]>
  usageWatch(): Promise<AgentUsageLimits[]>
  usageUnwatch(): Promise<void>

  hostResources(): Promise<HostResources>
  hostLoadWatch(): Promise<HostLoad>
  hostLoadUnwatch(): Promise<void>
  runningServersList(): Promise<RunningServer[]>
  runningServersWatch(checkoutPaths?: string[]): Promise<RunningServer[]>
  runningServersCheckoutRoots(paths: string[]): Promise<{ path: string; root: string | null }[]>
  runningServersUnwatch(): Promise<void>
  runningServerTunnel(serverId: string, endpointId: string): Promise<RunningServerTunnel>
  portForwardTunnel(port: number): Promise<RunningServerTunnel>
  runningServerStop(serverId: string): Promise<StopRunningServerResult>
  hostTelemetrySubscribe(): Promise<HostTelemetry>
  hostTelemetryUnsubscribe(): Promise<void>
  hostDiagnostics(): Promise<HostDiagnostics>
  hostCpuProfile(seconds: number): Promise<HostCpuProfile>

  metricsQuery(spec: MetricsQuerySpec): Promise<MetricsQueryResult>
  metricsRunSql(sql: string, runId?: string): Promise<MetricsQueryResult>
  metricsTurnPage(request: MetricsTurnPageRequest): Promise<MetricsTurnPageResult>
  metricsTurnListingSummary(filter: MetricsTurnFilter): Promise<MetricsTurnListingSummary>
  metricsValidateSql(sql: string): Promise<MetricsSqlValidation>
  metricsCompileNl(ctx: IpcContext, question: string, runId?: string): Promise<MetricsNlCompileResult>
  metricsStopRun(runId: string): Promise<boolean>
  metricsSchema(): Promise<MetricsSchema>
  metricsDistinctValues(column: string): Promise<MetricsValue[]>
  metricsListSavedQueries(): Promise<SavedMetricsQuery[]>
  metricsSaveQuery(query: SavedMetricsQuery): Promise<SavedMetricsQuery[]>
  metricsDeleteQuery(id: string): Promise<SavedMetricsQuery[]>
  logFilePath(): Promise<string>
  metricsSessionSummary(sessionId: string): Promise<MetricsSessionSummary>
  metricsTurnTrace(traceId: string): Promise<MetricsTurnTrace>
  metricsListTurnFlags(): Promise<TurnFlag[]>
  metricsSetTurnFlag(flag: { traceId: string; kind: TurnFlagKind; note: string }): Promise<TurnFlag[]>
  metricsClearTurnFlag(traceId: string): Promise<TurnFlag[]>

  getReviewContext(ctx: IpcContext): Promise<ReviewContext | null>
  generateGuide(ctx: IpcContext, opts?: ReviewGuideRequestOptions): Promise<{ key: string; guide: ReviewGuide; persisted: boolean; outdated?: boolean } | null>
  requestReviewGuide(ctx: IpcContext, opts?: ReviewGuideRequestOptions): Promise<ReviewGuideStatusEvent | null>
  reviewGuideStatus(ctx: IpcContext, opts?: Pick<ReviewGuideRequestOptions, 'target' | 'scope'>): Promise<ReviewGuideStatusEvent | null>
  prGuideStatuses(ctx: IpcContext, requests: PrGuideStatusRequest[]): Promise<(ReviewGuideStatusEvent | null)[]>
  cancelGenerateGuide(ctx: IpcContext, opts?: Pick<ReviewGuideRequestOptions, 'target' | 'scope'>): Promise<boolean>
  readGuide(ctx: IpcContext, key: string, target?: ReviewGuideTarget): Promise<ReviewGuide | null>
  readReviewState(ctx: IpcContext, key: string, pullRequest?: import('./review').PrReviewDraftScope): Promise<ReviewState | null>
  writeReviewState(ctx: IpcContext, state: ReviewState, pullRequest?: import('./review').PrReviewDraftScope): Promise<boolean>

  readReviewLens(ctx: IpcContext, target: ReviewTarget): Promise<ReviewLensSnapshot | null>
  prLensRevisions(ctx: IpcContext, targets: Extract<ReviewTarget, { kind: 'pr' }>[]): Promise<number[]>
  requestReviewLens(ctx: IpcContext, request: ReviewLensGenerateRequest): Promise<ReviewLensSnapshot | null>
  editReviewLens(ctx: IpcContext, request: ReviewLensEditRequest): Promise<ReviewLensSnapshot | null>
  cancelReviewLens(ctx: IpcContext, target: ReviewTarget): Promise<boolean>
  restoreReviewLens(ctx: IpcContext, target: ReviewTarget): Promise<ReviewLensSnapshot | null>
  updateReviewLensComments(ctx: IpcContext, target: ReviewTarget, change: ReviewLensCommentChange): Promise<ReviewLensCommentsResult>
  postReviewLensComment(ctx: IpcContext, target: ReviewTarget, commentId: string): Promise<ReviewLensCommentsResult>
  retractReviewLensComment(ctx: IpcContext, target: ReviewTarget, commentId: string): Promise<ReviewLensCommentsResult>

  createWork(title: string, type: WorkType, content: string | undefined, preview: string | undefined, sessionId: string | undefined, agentProvider: AgentId, cwd?: string, id?: string): Promise<Work>
  saveWork(id: string, updates: Partial<Pick<Work, 'title' | 'preview' | 'content'>>, base: Pick<Work, 'updatedAt' | 'contentVersion'>): Promise<Work>
  loadWork(id: string): Promise<Work | null>
  listWorks(): Promise<WorkListingMeta[]>
  deleteWork(id: string): Promise<void>
  duplicateWork(id: string): Promise<Work>
  linkWorkSession(id: string, sessionId: string): Promise<void>
  worksExport(request: WorkExportRequest): Promise<WorkExportResult>
  loadWorkAnnotations(workId: string): Promise<WorkAnnotations | null>
  applyWorkComment(workId: string, command: WorkCommentCommand): Promise<WorkAnnotations>
  markWorkCommentRead(workId: string, commentId: string): Promise<WorkAnnotations>
  agentSaveWork(id: string, updates: Partial<Pick<Work, 'title' | 'preview' | 'content'>>, expectedContentVersion: number): Promise<Work>
  loadWorkRevisions(workId: string): Promise<WorkRevisionSummary[]>
  loadWorkRevision(workId: string, revisionId: number): Promise<WorkRevision>
  restoreWorkRevision(workId: string, revisionId: number, expectedContentVersion: number): Promise<Work>
  workReviewGet(workId: string): Promise<WorkReview>
  workReviewRequest(workId: string, request: WorkReviewRequest): Promise<WorkReview>
  workReviewRemove(workId: string, reviewerId: string): Promise<WorkReview>
  workReviewDecide(workId: string, decide: WorkReviewDecide): Promise<WorkReview>
  workReviewInbox(): Promise<WorkReviewInboxItem[]>
  workReviewStates(): Promise<WorkReviewStateEntry[]>
  workLiveOpen(request: WorkLiveOpenRequest): Promise<WorkLiveOpenResult>
  workLivePush(request: WorkLivePushRequest): Promise<WorkLivePushResult>
  workLiveAwareness(request: WorkLiveAwarenessRequest): Promise<void>
  workLiveClose(request: WorkLiveCloseRequest): Promise<void>
  setWorkPinned(id: string, pinned: boolean): Promise<void>

  getPluginCommands(workingDirectory: string, ctx?: IpcContext): Promise<PluginCommandsResult>

  issuesList(request?: IssueListRequest): Promise<IssueList>
  issuesSourceOptions(): Promise<IssueSourceOptions>
  issuesSearch(sources: IssueSource[], query: string, involvement?: TaskInvolvement): Promise<IssueSummary[]>
  issuesSearchComments(query: IssueCommentSearchQuery): Promise<IssueCommentHit[]>
  issuesGet(id: string, read?: TaskDetailsRead): Promise<IssueDetails>
  issuesGet(id: string, read: TaskProviderRead): Promise<TaskProviderData>
  issuesGet(id: string, read?: TaskReadOptions): Promise<IssueDetails | TaskProviderData>
  issuesReact(id: string, targetId: string, content: TaskReactionContent, add: boolean): Promise<void>
  issuesTemplates(source: IssueSource): Promise<TaskTemplate[]>
  issuesResolve(url: string, options?: { detailsOnly?: boolean }): Promise<TaskExternalIssue>
  issuesAttachments(id: string): Promise<IssueAttachments>
  issuesCreate(input: IssueCreateInput): Promise<Issue>
  issuesPrepareForSession(input: PrepareSessionIssueRequest): Promise<PrepareSessionIssueResult>
  issuesSnapshot(taskId: string): Promise<IssueSnapshot>
  issuesUpdate(id: string, patch: IssueUpdatePatch): Promise<Issue>
  issuesMove(id: string, target: IssueMoveTarget): Promise<Issue>
  issuesDelete(id: string): Promise<boolean>
  issuesMarkRead(id: string, read: boolean): Promise<Issue>
  issuesComment(id: string, input: IssueCommentInput): Promise<IssueDetails>
  issuesRetryComment(id: string, commentId: string): Promise<IssueDetails>
  issuesDeleteComment(id: string, commentId: string): Promise<IssueDetails>
  issuesListAssigneeCandidates(target: { issueId: string } | { source: IssueSource; query?: string }): Promise<IssueAssigneeCandidate[]>
  issuesLinkSession(
    taskId: string,
    sessionId: string,
    role?: IssueSessionRole,
    execution?: SessionExecutionHost | null,
  ): Promise<void>
  issuesUnlinkSession(taskId: string, sessionId: string): Promise<void>
  issuesOfSession(sessionId: string): Promise<IssueForSessionResult[]>
  issuesLink(taskId: string, input: IssueLinkInput): Promise<IssueAttachments>
  issuesUnlink(taskId: string, kind: IssueLinkKind, targetKey: string, targetScope?: string): Promise<IssueAttachments>
  linkedSessions(target: import('./linked-sessions').LinkedSessionTarget): Promise<import('./linked-sessions').LinkedSession[]>
  issuesLinkedTo(targets: IssueLinkTarget[]): Promise<IssueLinkedIssue[]>
  issuesAttachArtifact(taskId: string, workId: string): Promise<IssueDetails>

  outboxList(): Promise<OutboxOp[]>
  outboxAck(appliedIds: string[], failures?: Array<{ id: string; error: string }>): Promise<void>
  outboxApply(ops: OutboxOp[]): Promise<OutboxApplyResult>

  automationCreate(name: string, action: AutomationAction, enabled?: boolean, trigger?: AutomationTrigger, executionPreferences?: ExecutionPreferences): Promise<Automation>
  automationList(): Promise<Automation[]>
  automationRead(id: string): Promise<Automation | null>
  automationUpdate(id: string, patch: { archived?: boolean; name?: string; enabled?: boolean; favorite?: boolean; action?: Partial<AutomationAction>; trigger?: AutomationTrigger; executionPreferences?: ExecutionPreferences }): Promise<Automation | null>
  automationDelete(id: string): Promise<boolean>
  automationSetEnabled(id: string, enabled: boolean): Promise<Automation | null>
  automationRun(id: string): Promise<AutomationRun | null>
  automationCancel(id: string): Promise<boolean>
  automationListRuns(id: string): Promise<AutomationRun[]>
  automationRecentRuns(perAutomation: number): Promise<AutomationRunPoint[]>
  automationReadRun(automationId: string, runId: string): Promise<AutomationRun | null>

  webhookList(): Promise<Webhook[]>
  webhookRead(id: string): Promise<Webhook | WebhookWithUrl | null>
  webhookCreate(input: WebhookCreateInput): Promise<WebhookWithUrl>
  webhookUpdate(id: string, patch: WebhookUpdateInput): Promise<Webhook | null>
  webhookDelete(id: string): Promise<boolean>
  webhookRotate(id: string): Promise<WebhookWithUrl | null>
  webhookListDeliveries(id: string, query?: WebhookDeliveryQuery): Promise<WebhookDeliverySummary[]>
  webhookReadDelivery(id: string, deliveryId: string): Promise<WebhookDelivery | null>
  webhookReplay(id: string, deliveryId: string, actionId?: string): Promise<WebhookDeliverySummary>
  webhookSendTest(id: string): Promise<WebhookDeliverySummary>
  webhookDryRun(request: WebhookDryRunRequest): Promise<WebhookDryRunResult>
  hostWebhookSettingsRead(): Promise<HostWebhookSettings>
  hostWebhookSettingsUpdate(patch: HostWebhookSettingsPatch): Promise<HostWebhookSettings>
  secretRequestAnswer(sessionId: string, questionId: string, values: (SecretAnswerValue | null)[]): Promise<boolean>
  secretStorePasted(ctx: IpcContext, value: string): Promise<{ file: string }>
  secretStoreFromVault(ctx: IpcContext, request: VaultSecretRequest): Promise<{ file: string }>
  webhookAdminList(organizationId: string): Promise<WebhookAdminOutcome<WebhookAdminList>>
  webhookAdminPause(ref: WebhookAdminRef): Promise<WebhookAdminOutcome<null>>
  webhookAdminResume(ref: WebhookAdminRef): Promise<WebhookAdminOutcome<null>>

  skillsList(): Promise<import('./skill-types').SkillListResult>
  skillsRead(path: string): Promise<import('./skill-types').SkillPreviewResult>
  skillsRemove(name: string): Promise<import('./skill-types').SkillRemoveResult>
  skillsSearch(query: string): Promise<RemoteSkill[]>
  skillsFromSource(source: string, operationId?: string, githubToken?: string): Promise<import('./skill-types').SourceSkillsResult>
  skillsPopular(): Promise<RemoteSkill[]>
  skillsPreview(id: string, url: string, githubToken?: string): Promise<import('./skill-types').SkillPreviewResult>
  skillsInstall(id: string, operationId?: string, githubToken?: string): Promise<SkillInstallResult>

  pinnedSessionsList(): Promise<PinnedSession[]>
  togglePinnedSession(session: PinnedSession): Promise<PinnedSession[]>
  reportSessionReadAction(sessionId: string, action: import('./session-state').SessionReadAction): Promise<void>
  personHistoryRecord(entries: PersonHistoryEntry[]): Promise<void>
  personHistoryList(): Promise<PersonHistoryEntry[]>
  activityLease(foreground: boolean): Promise<{ ok: boolean }>
  liveActivityRegister(registration: LiveActivityRegistration): Promise<void>
  liveActivityUnregister(pushToken: string): Promise<void>

  worktreeListProject(ctx: IpcContext): Promise<WorktreeEntry[]>
  managedWorktreesList(): Promise<ManagedWorktree[]>
  managedWorktreeRemove(worktreePath: string, options?: { force?: boolean }): Promise<ManagedWorktreeRemoveResult>
  managedWorktreeSizes(worktreePaths: string[]): Promise<ManagedWorktreeSize[]>
  diff(ctx: IpcContext, request: DiffRequest): Promise<DiffResult | null>
  diffFileContents(ctx: IpcContext, request: DiffFileContentsRequest): Promise<DiffFileContentsResult | null>
  diffStats(ctx: IpcContext, request: DiffRequest): Promise<ChangedFileStat[]>
  diffStatsBatch(ctx: IpcContext, requests: DiffRequest[]): Promise<ChangedFileStat[][]>
  listTurnSnapshots(ctx: IpcContext, repositoryPath?: string): Promise<TurnSnapshot[]>
  gitRunAction(ctx: IpcContext, request: GitActionRequest): Promise<GitActionResult>
  gitCancelAction(actionId: string): Promise<boolean>
  gitDiscard(ctx: IpcContext): Promise<GitDiscardResult>
  gitSync(ctx: IpcContext): Promise<GitSyncResult>
  gitCheckoutBranch(ctx: IpcContext, branch: string, options?: { create?: boolean; remoteOnly?: boolean }): Promise<GitCheckoutBranchResult>
  gitBranchPage(input: import('./git-types').GitBranchPageInput): Promise<import('./git-types').GitBranchPage>
  worktreeBranches(ctx: IpcContext, options?: { remoteOnly?: boolean; skipFetch?: boolean }): Promise<BranchRef[]>
  worktreeRestore(ctx: IpcContext, worktreePath: string): Promise<GitCheckout | null>
  continueInWorktree(ctx: IpcContext, namePrompt?: string): Promise<GitCheckoutBranchResult>
  decideWorktreeOffer(ctx: IpcContext, offerId: string, decision: 'switch' | 'keep'): Promise<WorktreeOfferResolution>
  checkoutSnapshot(paths: string[]): Promise<CheckoutSnapshot>
  gitRefreshState(cwd: string, options?: GitStateOptions): Promise<GitState | null>
  gitIdentity(cwd: string): Promise<GitIdentity | null>
  gitRegisterEnvironment(ctx: IpcContext, cwd: string, gitContext: GitCheckout | null): Promise<void>
  gitRepositoryStatus(cwd: string, options?: { checkout: 'summary' | 'full' }): Promise<GitRepositoryStatus>
  gitInitRepository(cwd: string): Promise<GitInitRepositoryResult>
  githubPublishRepository(ctx: IpcContext, request: GithubPublishRepositoryRequest): Promise<GithubPublishRepositoryResult>
  projectConfigLoad(cwd: string): Promise<ProjectConfig | null>
  projectConfigSave(cwd: string, config: ProjectConfig): Promise<ProjectConfig>
  listFolders(): Promise<FolderEntry[]>
  listProjectIdentities(): Promise<ProjectIdentity[]>
  agentHistoryProjects(): Promise<AgentHistoryProject[]>
  resolveDispatchHistoryRoots(repoKeys: string[]): Promise<DispatchHistoryRoot[]>
  deleteProject(projectPath: string): Promise<void>
  untrackProject(projectPath: string): Promise<void>
  isVisible(ctx?: IpcContext): Promise<boolean>
  getAppGlobalShortcuts(): Promise<AppGlobalShortcuts>
  setAppGlobalShortcuts(shortcuts: AppGlobalShortcuts): Promise<SetAppGlobalShortcutsResult>
  restartApp(): Promise<void>
  getPlatform(): string
  getLocalConnection(): Promise<LocalConnectionInfo | null>

  updateAgentFiles(ctx: IpcContext, text: string): Promise<{ success: boolean; files?: string[]; err?: string }>


  getPathForFile(file: File): string

  setQuoteContext(tabId: string | null): void
  onQuoteSelection(callback: (text: string, sourceTabId: string) => void): () => void
  onAskSelectionInNewSession(callback: (text: string, sourceTabId: string) => void): () => void

  onOpenSelectedLink(callback: (url: string, sourceTabId: string) => void): () => void

  browserRuntimeStatus(): Promise<BrowserRuntimeStatus>
  browserRuntimeInstall(): Promise<BrowserRuntimeStatus>
  browserListTargets(ctx?: IpcContext): Promise<BrowserDiscoveredTarget[]>
  browserListPages(): Promise<BrowserPage[]>
  browserOpen(request: BrowserOpenRequest): Promise<BrowserPage>
  browserSetControl(browserPageId: string, action: 'take' | 'release', generation: number): Promise<void>
  browserClose(browserPageId: string, force?: boolean): Promise<BrowserCloseResult>
  browserNavigate(browserPageId: string, op: BrowserNavigateOp): Promise<void>
  browserSetViewport(browserPageId: string, request: BrowserViewportRequest): Promise<void>
  browserSetAppearance(browserPageId: string, appearance: BrowserAppearance): Promise<void>
  browserSetZoom(browserPageId: string, zoomFactor: number): Promise<void>
  browserAnswerBasicAuth(browserPageId: string, answer: BrowserBasicAuthAnswer): Promise<boolean>
  browserAnswerDialog(browserPageId: string, answer: BrowserDialogAnswer): Promise<BrowserPageDialog | null>
  browserFileUploadToken(browserPageId: string, request: AttachmentUploadTokenRequest): Promise<AttachmentUploadTokenResult>
  browserAnswerFileChooser(browserPageId: string, hostPaths: string[] | null): Promise<void>
  browserSnapshot(browserPageId: string, options?: BrowserSnapshotOptions): Promise<BrowserSnapshot>
  browserInteract(browserPageId: string, op: BrowserInteractOp): Promise<BrowserInteractResult>
  browserAttachSurface(browserPageId: string, webContentsId: number): Promise<void>
  browserDetachSurface(browserPageId: string, reason?: BrowserDetachReason): Promise<void>
  browserReportSurface(browserPageId: string, report: BrowserSurfaceReport): Promise<void>
  browserClearProfile(projectRoot: string | undefined, profileId: string): Promise<void>
  browserSubscribeFrames(browserPageId: string, caps?: BrowserFrameCaps): Promise<void>
  browserUnsubscribeFrames(browserPageId: string): Promise<void>
  browserSetFrameCaps(browserPageId: string, caps: BrowserFrameCaps): Promise<void>
  browserCaptureEvidence(request: BrowserCaptureRequest): Promise<BrowserEvidence>
  browserAttachCapture(sessionId: string, assetId: string, token: string): Promise<BrowserCaptureAttachment>
  browserRecordingStart(browserPageId: string, sessionId?: string): Promise<BrowserRecordingState>
  browserRecordingStop(request: BrowserRecordingStopRequest): Promise<BrowserRecordingResult>
  browserEvidenceOptions(browserPageId: string): Promise<BrowserEvidenceOptions>
  browserOpenDevTools(browserPageId: string): Promise<void>
  browserSetAnnotationTool(browserPageId: string, tool: BrowserAnnotationTool | null): Promise<BrowserAnnotationState>
  browserAnnotationState(browserPageId: string): Promise<BrowserAnnotationState>
  browserAnnotate(browserPageId: string, op: BrowserAnnotateOp): Promise<BrowserAnnotationState>

  deviceState(): Promise<DeviceState>
  deviceList(): Promise<DeviceState>
  deviceToolInspect(): Promise<DeviceState>
  deviceDetail(target: DeviceTarget): Promise<DeviceDetail>
  deviceConfigure(request: DeviceConfigureRequest): Promise<DeviceState>
  deviceHostSave(config: DeviceHostConfig): Promise<DeviceState>
  deviceHostRemove(deviceHostId: string): Promise<DeviceState>
  deviceHostTest(config: DeviceHostConfig): Promise<DeviceHostTestResult>
  deviceToolUpdate(request: DeviceToolUpdateRequest): Promise<DeviceState>
  deviceHostRetry(deviceHostId: string): Promise<DeviceState>
  devicePair(target: DeviceTarget): Promise<DeviceState>
  deviceOpen(request: DeviceOpenRequest): Promise<DevicePreview>
  deviceClose(request: DeviceCloseRequest): Promise<void>
  deviceShutdown(request: DeviceShutdownRequest): Promise<void>
  deviceAction(request: DeviceActionRequest): Promise<DeviceDetail>
  deviceStreamUrl(target: DeviceTarget): Promise<DeviceStreamUrl>
  deviceScreenshot(request: DeviceScreenshotRequest): Promise<DeviceScreenshotResult>
  deviceControlAcquire(request: DeviceControlRequest): Promise<DeviceControlResult>
  deviceControlRelease(target: DeviceTarget): Promise<void>
  deviceControlResume(target: DeviceTarget): Promise<void>
  deviceInstall(request: DeviceInstallRequest): Promise<DeviceBuild>
  deviceBuildRemove(buildId: string): Promise<void>
  deviceProjectDetect(projectPath: string): Promise<DeviceProjectInfo>
  deviceSigningTeams(): Promise<DeviceSigningTeam[]>
  deviceRunStart(request: DeviceRunStartRequest): Promise<DeviceRun>
  deviceRunCancel(runId: string): Promise<void>
  deviceRunLog(runId: string): Promise<DeviceRunLog>

  browserBookmarkSources(request: import('./browser-library').BookmarkImport): Promise<import('./browser-library').BookmarkSources>
  browserSitePermissions(pageId: string, change?: import('./browser-types').SiteChange): Promise<import('./browser-types').SitePermissions | null>
  browserPasswords(request: import('./browser-passwords').BrowserPasswordRequest): Promise<import('./browser-passwords').BrowserAccounts>
  browserLibrary(request: import('./browser-library').LibraryRequest): Promise<import('./browser-library').LibraryResult>
  browserListProfiles(projectRoot?: string): Promise<BrowserProfileSet>
  browserCreateProfile(projectRoot: string | undefined, name: string): Promise<BrowserProfileSet>
  browserRenameProfile(projectRoot: string | undefined, profileId: string, name: string): Promise<BrowserProfileSet>
  browserDeleteProfile(projectRoot: string | undefined, profileId: string): Promise<BrowserProfileSet>
  browserSetDefaultProfile(projectRoot: string | undefined, profileId: string): Promise<BrowserProfileSet>
  browserListCookieSources(): Promise<BrowserCookieSourceScan>
  browserRequestCookieAccess(sourceId: string): Promise<void>
  browserImportCookies(request: BrowserCookieImportRequest): Promise<BrowserCookieImportResult>

}

export type SettingsRequestFailure =
  | { kind: 'signed-out' }
  | { kind: 'offline' }
  | { kind: 'error'; code: string; message: string | null }

export type AccountSettingsResult =
  | { kind: 'ok'; settings: AccountSettingsResponse }
  | { kind: 'conflict' }
  | SettingsRequestFailure

export type AccountAgentProfileResult =
  | { kind: 'ok'; profile: AccountAgentProfileResponse }
  | { kind: 'conflict' }
  | SettingsRequestFailure

export type AccountVaultResult =
  | { kind: 'ok'; connections: VaultConnection[] }
  | SettingsRequestFailure
export type AccountVaultConnectResult =
  | { kind: 'ok'; start: VaultConnectResult }
  | { kind: 'refused'; message: string }
  | SettingsRequestFailure

export type PolicyApiResult<Value> =
  | { kind: 'ok'; value: Value }
  | { kind: 'conflict' }
  | { kind: 'rejected'; reason: 'policy_invalid' | 'host_owned_by_other_organization'; issues: string[] }
  | { kind: 'forbidden' }
  | SettingsRequestFailure

export type OrganizationInsightsResult<Value> =
  | { kind: 'ok'; value: Value }
  | { kind: 'forbidden' }
  | SettingsRequestFailure

export interface GuestShortcut {
  code: string
  alt: boolean
  shift: boolean
  meta: boolean
  ctrl: boolean
}

export interface NativeContextMenuItem {
  id: string
  label: string
  submenu?: NativeContextMenuItem[]
}

export interface NativeSolusAPI {
  downloadHostAsset(url: string): Promise<boolean>
  showLocalFileCopy(name: string, data: ArrayBuffer, action: import('./local-file-copy').LocalFileCopyAction): Promise<import('./local-file-copy').LocalFileCopyResult>
  serverForwardStart(request: NativeServerForwardRequest): Promise<NativeServerForward>
  serverForwardStop(forwardId: string): Promise<void>
  serverForwardList(): Promise<NativeServerForward[]>
  getPlatform(): string
  getLocalConnection(): Promise<LocalConnectionInfo | null>
  databaseUpgradeProgress(): Promise<import('./database-upgrade').DatabaseUpgrade | null>
  refreshLocalSessionToken(): Promise<string>
  setLocalHostEnabled(enabled: boolean): Promise<void>
  openExternal(url: string, options?: { hideAppAfterOpen?: boolean }): Promise<boolean>
  setNeedsYouBadge(count: number): Promise<void>
  showSystemAlert(alert: SystemAlert): Promise<boolean>
  onSystemAlertClick(callback: (target: SystemAlertTarget) => void): () => void
  logShareDialog(row: ShareDialogLog): void
  rendererReady(): void
  rendererMounted(): void
  getPathForFile(file: File): string
  prepareFileDrag?(name: string, data: ArrayBuffer): Promise<string | null>
  startFileDrag?(token: string): Promise<boolean>
  setZoomFactor(factor: number): void
  allowSessionWindow?(name: string): Promise<boolean>
  revealSessionWindow?(name: string | null): Promise<void>
  writeClipboardText?(text: string): Promise<boolean>
  readPastedClipboardImage?(): Promise<Uint8Array | null>
  setQuoteContext(tabId: string | null): void
  onQuoteSelection(callback: (text: string, sourceTabId: string) => void): () => void
  onAskSelectionInNewSession(callback: (text: string, sourceTabId: string) => void): () => void
  onOpenSelectedLink(callback: (url: string, sourceTabId: string) => void): () => void
  setContextMenuItems?(items: NativeContextMenuItem[]): void
  onContextMenuItem?(callback: (id: string) => void): () => void
  onThemeChange(callback: (isDark: boolean) => void): () => void
  onWindowShown(callback: () => void): () => void
  onWindowHidden(callback: () => void): () => void
  onTrackpadScroll(callback: (phase: 'begin' | 'end') => void): () => void
  setGuestShortcuts(shortcuts: GuestShortcut[]): void
  onGuestShortcut(callback: (shortcut: GuestShortcut) => void): () => void
  accountState(): Promise<AccountState>
  accountSignIn(): Promise<SignInEnd>
  accountCancelSignIn(): void
  accountSignOut(): Promise<void>
  accountRetryVerify(): Promise<void>
  onAccountStateChange(callback: (state: AccountState) => void): () => void
  cloudAddress(): Promise<CloudAddressState>
  setCloudAddress(address: string | null): Promise<CloudAddressChange>
  onCloudAddressChange(callback: (address: CloudAddressState) => void): () => void
  uplinkListDirectory(): Promise<UplinkDirectory | null>
  accountAccessToken(resource: ConnectionTokenResource, options?: { refused?: string }): Promise<string | null>
  uplinkOrganizationDirectory(organizationId: string): Promise<OrganizationDirectory | null>
  uplinkStartManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  uplinkStopManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  uplinkRestartManagedHost(hostId: string): Promise<ManagedHostLifecycle | null>
  uplinkUpdateManagedHostSpec(hostId: string, change: ManagedHostSpecChangeRequest): Promise<boolean>
  uplinkCreateManagedHost(organizationId: string, options: { label?: string; spec?: ManagedHostSpecRequest }): Promise<CreateManagedHostOutcome>
  uplinkReadAccount(): Promise<AccountResponse | null>
  uplinkRemoveHost(hostId: string): Promise<boolean>
  uplinkRenameHost(hostId: string, label: string): Promise<boolean>
  uplinkKeepHost(hostId: string): Promise<boolean>
  accountSettingsGet(): Promise<AccountSettingsResult>
  accountSettingsPatch(version: string, request: AccountSettingsPatchRequest): Promise<AccountSettingsResult>
  accountSettingsDelete(): Promise<AccountSettingsResult>
  accountAgentProfileGet(): Promise<AccountAgentProfileResult>
  accountAgentProfilePatch(version: string, request: AgentProfileEntriesWrite): Promise<AccountAgentProfileResult>
  accountAgentProfileDelete(): Promise<AccountAgentProfileResult>
  accountDocument(request: AccountDocumentRequest): Promise<AccountDocumentResult>
  accountVault(): Promise<AccountVaultResult>
  accountVaultConnect(request: VaultConnectRequest): Promise<AccountVaultConnectResult>
  accountVaultSaveKey(request: VaultSaveKeyRequest): Promise<AccountVaultResult>
  accountVaultDisconnect(credentialKey: string): Promise<AccountVaultResult>
  organizationPolicyGet(organizationId: string): Promise<PolicyApiResult<OrganizationPolicyResponse>>
  organizationPolicyPut(organizationId: string, version: string, request: PolicyWriteRequest): Promise<PolicyApiResult<OrganizationPolicyResponse>>
  hostPoliciesGet(organizationId: string): Promise<PolicyApiResult<HostPolicyList>>
  organizationHostsGet(organizationId: string): Promise<PolicyApiResult<PolicyHostList>>
  hostPolicyCreate(organizationId: string, request: HostPolicyCreateRequest): Promise<PolicyApiResult<HostPolicySummary>>
  hostPolicyPut(organizationId: string, policyId: string, version: string, request: PolicyWriteRequest): Promise<PolicyApiResult<HostPolicySummary>>
  hostPolicyDelete(organizationId: string, policyId: string): Promise<PolicyApiResult<void>>
  hostPolicyAssign(organizationId: string, hostId: string, request: HostPolicyAssignRequest): Promise<PolicyApiResult<PolicyHost>>
  hostPolicyUnassign(organizationId: string, hostId: string): Promise<PolicyApiResult<void>>
  organizationGet(organizationId: string): Promise<PolicyApiResult<OrganizationResponse>>
  organizationPatch(organizationId: string, version: string, request: UpdateOrganizationRequest): Promise<PolicyApiResult<OrganizationResponse>>
  organizationInsightsSummary(organizationId: string, filter: OrganizationInsightsFilter): Promise<OrganizationInsightsResult<OrganizationInsightsSummary>>
  organizationInsightsTurns(organizationId: string, request: OrganizationInsightsPageRequest): Promise<OrganizationInsightsResult<OrganizationInsightsPage>>
  organizationInsightsTurn(organizationId: string, turnId: string): Promise<OrganizationInsightsResult<OrganizationInsightsTurnDetail>>
  updateStatus(): Promise<DesktopUpdateStatus>
  checkForUpdate(): Promise<void>
  downloadUpdate(): Promise<void>
  restartToUpdate(): void
  setUpdateAutoDownload(enabled: boolean): Promise<void>
  onUpdateStatusChange(callback: (status: DesktopUpdateStatus) => void): () => void
  appShortcuts(): Promise<import('./app-shortcuts').AppShortcutView[]>
  addAppShortcut(request: import('./app-shortcuts').AppShortcutRequest): Promise<void>
  removeAppShortcut(target: import('./app-shortcuts').AppShortcutTarget): Promise<import('./app-shortcuts').AppShortcutRemoval>
  openAppWindow(request: import('./app-shortcuts').AppWindowRequest): Promise<void>
  onAppShortcutOffer(callback: (offer: import('./app-shortcuts').AppShortcutOffer) => void): () => void
  requestWorkspace(request: import('./app-shortcuts').AppWindowWorkspaceRequest): void
  onWorkspaceRequest(callback: (request: import('./app-shortcuts').AppWindowWorkspaceRequest) => void): () => void
  setAppMenuBarPage(page: import('./apps').AppMenuBarPage | null): void
  setAppWindowIcon(png: Uint8Array): void
  onAppShortcutsChanged(callback: () => void): () => void
  appDesktopCall(operation: string, args: import('./app-desktop').AppDesktopValue): Promise<import('./app-desktop').AppDesktopResult>
  onAppDesktopEvent(callback: (event: import('./app-desktop').AppDesktopEvent) => void): () => void
  appPermissions(): Promise<import('./app-desktop').AppPermissionsView[]>
  setAppPermission(change: import('./app-desktop').AppPermissionChange): Promise<void>
  forgetApp(target: import('./app-shortcuts').AppShortcutTarget): Promise<void>
  onAppPermissionsChanged(callback: () => void): () => void
}
