import { HostPairings } from './host/host-pairings'
import { registerHostPairingHandlers } from './transport/handlers/host-pairing-handlers'
import { registerPairApprovalHandlers } from './transport/handlers/pair-approval-handlers'
import { PairApprovals } from './admission/pair-approvals'
import { forgetSeatModels, refreshReportedModels, refreshSeatModels } from './execution/agents/reported-models'
import { setHostPairingTools } from './execution/agents/tools/host-pairing-tools'
import { setHostDiscovery } from './execution/agents/tools/host-tools'
import { setCloudMachineTools } from './execution/agents/tools/cloud-machine-tools'
import { initRunningServers } from './host/running-servers/registry'
import { registerRunningServerHandlers } from './transport/handlers/running-server-handlers'
import { onHostRecordRemoved, readHostList } from './host/host-list'
import type { VoiceTranscriptionOptions } from '@solus/contracts/voice-dictionary'
import { configureOtel } from './otel'
import { getHostConfig } from './host/settings'
import { startManagedWorktreeCleanup } from './execution/sessions/managed-worktree-cleanup'
import { startWorkStorage } from './sync/works/work-storage-runtime'
import { SessionArchiveWriter, startSessionRepositorySweep } from './sync/sessions/session-archive-writer'
import { SessionPusher } from './sync/sessions/session-push'
import { DelegatedSessionRemoteAccess } from './sync/sessions/session-remote-access'
import { sessionCloudIdentity } from './sync/sessions/session-cloud-identity'
import { SessionRepositories } from './sync/sessions/session-repository'
import { SessionBundleTransfers } from './sync/sessions/session-bundle-transfers'
import { SessionBundleReceipts } from './sync/sessions/session-bundle-receipts'
import { SessionContinuations, continuationActivity, continuationTargets } from './execution/sessions/session-continuations'
import { registerSessionContinuationHandlers } from './transport/handlers/session-continuation-handlers'
import { setContinueOnHostTool } from './execution/agents/tools/continue-on-host-tool'
import { AGENT_BIN } from '@solus/contracts/types'
import { findOnPath, warmCliPath } from './cli-env'
import { detectTerminalEditors } from './platform/terminal-editors'
import { installWorkspaceToolOperations, type RemoteToolOperations } from './data/workspace/tool-context'
import { solusApiSettings } from './host/solus-api-settings'
import { createWorkspaceOperations } from './data/workspace/service'
import type { AppActionRunner } from './data/notifications/run-action'
import { refreshingSessionIndexOnList } from './transport/solus-api/session-index-refresh'
import { AccountReads, PresentedTokens, useAccountReads } from './connection-credentials/account-reads'
import { useConnectionCredentials, ConnectionCredentials } from './connection-credentials/connection-credentials'
import { ANY_ORGANIZATION, INTERNAL_PRINCIPAL, recordScopeOf, scopeAdmits, type Principal } from './admission/principal'
import type { ShareResource } from '@solus/contracts/sharing'
import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { workOrganizationId } from './data/works/works'
import { publishedDestination } from './sync/mirror/transcript-mirror'
import { appendDelivery, deliveryBacklog, dropQueuedFor, retryUnsupportedKinds } from './sync/delivery-queue'
import { RemoteUpdateService } from './updates/remote-update-service'
import { serverArchiveName, type ServerUpdateSupport, type SupervisorMessage } from '@solus/contracts/server-update'
import { antigravityBinaryOverride, providerUpdateStatusFor } from './updates/antigravity-update-status'
import { UpdateStatusService } from './updates/update-status-service'
import { ModelProfilesService, downloadModelProfiles } from './updates/model-profiles-service'
import { ModelPricesService, downloadLiteLlmPrices } from './updates/model-prices-service'
import { detectInstallKind } from './updates/install-kind'
import { fetchLatestRelease } from './updates/release-sources'
import { rmSync } from 'fs'
import { basename, join } from 'path'
import { CHAT_ROOT_NAME, isChat } from '@solus/contracts/chat'
import { z } from 'zod'
import { createServer as createNodeHttpServer, type IncomingMessage, type Server as HttpServer } from 'http'
import { SolusServer } from './transport/server'
import { buildHttpServer } from './transport/http'
import { listenWithRetries } from './transport/listen'
import { answerSocketRequest } from './transport/solus-api/router'
import { AccessTokenVerifier, type TokenVerdict } from './admission/access-tokens'
import { CloudflaredConnector, resolveCloudflaredBinary } from './transport/uplink/connector'
import { HostUptime } from './host/host-uptime'
import { createHostSelfTest, probeAddress } from './transport/uplink/self-test'
import { UplinkLinkError, UplinkLinkManager, type WebhookDrainReason } from './transport/uplink/link'
import { HostRegistrar, HostRegistrationError, enrollAtBoot, readStoredCloudMachine, readStoredRegistration } from './host/host-registration'
import { moveHostFilesToSolusDir } from './host/host-files-repair'
import { createWebhookServices } from './execution/webhooks/webhook-runtime'
import { RunAdmission } from './execution/service-runs/run-admission'
import { RunWorkspaces } from './execution/service-runs/run-workspace'
import { RunHost } from './execution/service-runs/run-host'
import { PersonRuns } from './execution/service-runs/person-runs'
import { ServiceRuns } from './execution/service-runs/service-runs'
import { createWebhookService } from './execution/webhooks/webhook-service'
import { onWebhookChanged, onWebhookDelivery } from './execution/webhooks/webhook-events'
import { registerWebhookHandlers } from './transport/handlers/webhook-handlers'
import { setWebhookToolServices } from './execution/agents/tools/webhook-tools'
import { takeSecretRef } from './execution/sessions/secret-requests'
import { readDelivery } from './data/webhooks/webhook-store'
import { sweepExpiredReceipts } from './data/receipts/operation-receipts'
import { mirrorWebhook, mirrorWebhookDelivery } from './sync/mirror/webhook-mirror'
import { RunnerDelivery } from './sync/runner-delivery'
import { unattendedOrganizationRefusal, type TurnOrganizationDeps } from './execution/sessions/turn-organization'
import { Delegations, presentable, type PresentToken } from './sync/delegations'
import { remoteWorkspaceOperations } from './sync/remote-operations'
import { applyRunnerDelivery } from './sync/runner-intake'
import { insightsEligible, useInsightsPolicy } from './sync/mirror/insight-mirror'
import { HostOrganizations } from './host/organizations'
import { HostPolicyStore, PolicyRefusedError, hostPolicies, useHostPolicyStore } from './host/policy/host-policy-store'
import { startClaudeManagedSettings } from './execution/agents/claude/claude-managed-settings'
import { loadMachinePolicy } from './host/policy/mdm-policy'
import { removeDepartedMembers } from './host/departed-members'
import { ManagedHostActivity } from './host/managed-host-activity'
import { LiveActivityRelay } from './host/live-activity-relay'
import { activityLeases } from './execution/activity-leases'
import { adoptRegistration, cloudOrganizationId, hasManagedCompute, machineKind } from './host/machine-kind'
import { getInsightsOptIn, hostUserSettings } from './host/settings'
import { followHostAccountLinks } from './host/host-user-rows'
import { registerOrganizationHandlers } from './transport/handlers/organization-handlers'
import { TranscriptMirror, listOwnInterruptedSessions, listUnmirroredCloudSessions } from './sync/mirror/transcript-mirror'
import { mirrorTurnDiff } from './sync/mirror/turn-diff-mirror'
import { applyApiMode, isApiMode, apiModeConfig } from './host/api-mode'
import type { HostCredential } from './host/host-credential'
import { workspaceInsightQuerySchema } from '@solus/contracts/solus-api/queries'
import { SOLUS_API_AUDIENCE, hostAudience, type HostKind, type HostRegistration } from '@solus/contracts/uplink'
import { registerUplinkHandlers } from './transport/handlers/uplink-handlers'
import { registerSharingHandlers } from './transport/handlers/sharing-handlers'
import { registerCloudUploadHandlers } from './transport/solus-api/cloud-uploads'
import { ShareManager, type ShareChange } from './sharing/share-manager'
import { GUEST_VISIT_TTL_MS } from './admission/doors'
import { profileTargetFor, registerSeatHandlers } from './transport/handlers/seat-handlers'
import { registerIntegrationHandlers } from './transport/handlers/integration-handlers'
import { AtlassianCliSetups } from './integrations/atlassian-cli/atlassian-cli-setup'
import { cliConnectionStore } from './integrations/atlassian-cli/cli-connections'
import { hostEnvironment } from './integrations/atlassian-cli/cli-home'
import { registerMcpAppHandlers } from './transport/handlers/mcp-app-handlers'
import { registerMcpTaskHandlers } from './transport/handlers/mcp-task-handlers'
import { McpTasks } from './integrations/mcp-tasks'
import { McpTaskStore } from './integrations/mcp-task-store'
import { registerResourceWatchHandlers } from './transport/handlers/resource-watch-handlers'
import { ResourceWatches } from './integrations/resource-watches'
import { ResourceWatchStore } from './integrations/resource-watch-store'
import { registerAppHandlers } from './transport/handlers/app-handlers'
import { Apps } from './apps/apps'
import { AppDeployments } from './apps/deployments/app-deployments'
import { AppServiceApi } from './apps/deployments/app-service-api'
import { SolusCloudApps, workerMachines, type CloudMachines } from './apps/deployments/cloud-machines'
import { ConnectedHostPlatform } from './apps/deployments/connected-host-platform'
import { DockerPlatform } from './apps/deployments/docker-platform'
import { HostedAppContainers } from './apps/deployments/hosted-app-containers'
import { SolusCloudPlatform } from './apps/deployments/solus-cloud-platform'
import { tailscaleAuthKey } from './apps/deployments/tailscale-key'
import { HostAppBuilder } from './apps/app-builder'
import { hostConnections } from './apps/app-connections'
import { AppModelCalls } from './apps/app-model-calls'
import { modelCallLog } from './apps/app-observability'
import { onAppActivity, onAppDataChanged, onAppSignalOccurred, onAppsChanged } from './apps/app-events'
import { AppFiles } from './apps/app-files'
import { AppRepositories } from './apps/app-repository'
import { AppRunners } from './apps/app-runners'
import { AppSchedules } from './apps/app-schedules'
import { AppDeployPreflights } from './apps/app-deploy-preflight'
import { appNotificationActions } from './apps/app-notification-actions'
import { appSignalDeps } from './apps/app-signal-runtime'
import { setAppTelemetry } from './apps/app-telemetry'
import { otelAppTelemetry } from './execution/observability/app-emitter'
import { AppSignals } from './apps/app-signals'
import { AppStorage } from './apps/app-storage'
import { AppWebhooks, webhookInput } from './apps/app-webhooks'
import { AppWorkflows } from './apps/app-workflows'
import { failInterruptedBuilds, failInterruptedCalls } from './data/apps/app-store'
import { unlinkAppFromSessions } from './data/sessions/session-links'
import { sessionUseByPerson } from './data/sessions/session-use'
import { useAppsForTools } from './execution/agents/tools/app-tools'
import { IntegrationApps } from './integrations/mcp-apps'
import { ClaudeAppProcesses, useClaudeAppCapture } from './execution/agents/claude/claude-mcp-apps'
import { IntegrationStore } from './integrations/integration-store'
import { IntegrationCatalog } from './integrations/catalog'
import { installAddMcpServerTool } from './integrations/add-mcp-server-tool'
import { installConnectIntegrationTool } from './integrations/connect-integration-tool'
import { installMcpServerTools } from './integrations/mcp-server-tools'
import { IntegrationWrites } from './integrations/integration-create'
import { FoundServers } from './integrations/found-servers'
import { ConfigWrites } from './integrations/found/config-writes'
import { LocalMcpServers } from './integrations/local-servers'
import type { Integration } from '@solus/contracts/integration-types'
import { IntegrationGateway } from './integrations/gateway'
import { ServerFactsStore } from './integrations/server-facts-store'
import { integrationIcons } from './integrations/integration-icons'
import { hostIntegrationClients, IntegrationConnectionStore } from './integrations/connection-store'
import { IntegrationConnections } from './integrations/connections'
import { IntegrationOAuth, type IntegrationConnectionEvents } from './integrations/oauth'
import { setIntegrationGateway } from './integrations/integration-tools'
import { installProjectServers, onProjectServersChanged } from './integrations/project-servers'
import { mcpStartup } from './integrations/mcp-startup'
import { cliSkipLog } from './integrations/cli-skips'
import { AgentProfileManager, hostProfileHomes, type AgentProfileTarget } from './execution/seats/agent-profile'
import { antigravityProfileFilesHome } from './execution/agents/acp/antigravity-skills'
import { profileIntegrations } from './integrations/profile-integrations'
import { listInstalledSkills } from './skills/skills-provider'
import { RegistrySkillCache } from './skills/registry-skill-cache'
import { publishPresenceRoom, registerPresenceHandlers } from './transport/handlers/presence-handlers'
import { PresenceManager } from './presence/presence-manager'
import { SeatManager, memberHomeDirectory, seatKey } from './execution/seats/seat-manager'
import { CodexBackend } from './execution/agents/codex/codex-backend'
import { getCodexAppServerClient } from './execution/agents/codex/codex-agent'
import { ActingIdentities, hostSecretFilesFolder, identityFor, removeMemberSecretFiles, useActingIdentities, withHostScope } from './execution/seats/acting-identity'
import { actorFor, ownerKeyOf, HOST_ACTOR, memberSeat, seatFor, type Actor } from './admission/actor'
import { hostUserKey, isHostUserKey, useHostUser } from './host/host-user'
import { account } from './host/account'
import type { HostAccountConnection } from '@solus/contracts/host-account'
import { parseUserKey } from '@solus/contracts/user'
import { MemberFolders, useMemberFolders } from './host/member-folders'
import { memberUsers as installedMemberUsers, WorkspacePreparingError } from './host/member-users'
import { useMemberSwitch } from './cli-env'
import { solusPluginsDir, syncBundledPlugins } from './execution/agents/plugins'
import { setupProjectsRoot } from './workspace'
import { fetchLogin } from './providers/github/auth'
import { githubCredentials } from './providers/github/credentials'
import { withUserScope } from './connection-credentials/acting-scope'
import { solusGitHelper } from './providers/github/git-credential'
import { SeatConnector } from './execution/seats/seat-connect'
import { AgentAuthFlows } from './execution/seats/agent-auth'
import { attentionVisibleTo, eventVisibleTo } from './sharing/event-audience'
import { getDb } from './db'
import { closeDatabaseForShutdown, getDatabase } from './db/database'
import { announceSessionRecordChanged, assignSessionOrganization, markOwnRunningSessionRecordsInterrupted, onSessionRecordChanged, onSessionRecordDeleted, ownPublishedSessionIds, useSessionIndexState } from './data/sessions/session-records'
import { sessionSettings } from './execution/sessions/session-settings'
import { sessionIndexComplete } from './db/session-indexer'
import { assertRpcAccess, RECORD_READS_DECIDED_IN_QUERY } from './admission/access-policy'
import { LOCAL_ORGANIZATION_ID } from './admission/principal'
import { resolveRoles, type SolusRole } from './host/roles'
import { hostOperatingSystem } from './platform/host-operating-system'
import { watchEnvironmentName } from './host/environment-name'
import { hostDisplayName, machineDisplayName } from './platform/host-display-name'
import { effectiveRemoteAccess, effectiveTrustLocalNetwork, getServerSettings, setAccountConnection, setAddressSharing, setRemoteAccess, setTrustLocalNetwork, setTailscaleServe, assertTailscaleServeAllowed, isTailscaleFunnelAllowed, isTailscaleServeDenied } from './host/settings'
import { TailscaleServe } from './host/tailscale-serve'
import { AddressSharing, shareableAddressOf } from './host/address-sharing'
import { capabilityDeniedMessage } from '@solus/contracts/policy'
import type { HostStanding } from './host/organizations'
import { isLoopbackHost, resolveEffectiveServerOptions } from './transport/bind-policy'
import { isTrustedRequesterAddress } from './transport/trusted-requesters'
import { remoteAddressAdmission } from './transport/private-network-access'
import type { RemoteAccessMode, TailscaleServeStatus } from '@solus/contracts/host-api'
import { readBootLinkCode } from './host/boot-link-code'
import { attachWebSocketTransport, isHostSocketPath } from './transport/websocket'
import { refuseUpgrade } from './transport/upgrade-refusal'
import { ResponseReceiptBudget } from './transport/response-receipt-cache'
import { ClientEventRegistry } from './transport/events/client-event-registry'
import { renameSession } from './execution/sessions/session-rename'
import { HostEventPublisher } from './transport/events/host-event-publisher'
import { BrowserFrameChannel } from './browser/browser-frame-channel'
import { configureDevices, initDeviceDomain } from './devices/device-domain'
import { runDeviceCommand } from './devices/device-process'
import { spawnHelper } from './devices/device-helpers'
import { SshDeviceHost, sshDeviceTarget } from './devices/ssh-device-host'
import { SshClient } from './platform/ssh'
import { registerDeviceHandlers } from './transport/handlers/device-handlers'
import type { SessionRuntime } from './execution/session-runtime'
import { watchSessionCommandCleanup } from './execution/sessions/session-command-cleanup'
import { setAgentToolEndpointUrl } from './execution/agents/tools/agent-tool-endpoint'
import { installAppAccessChecks } from './admission/app-sign-in'
import { LOCAL_POLICY_ORGANIZATION_ID } from '@solus/contracts/policy'

const MEMBER_ACCESS_CHECK_MS = 5 * 60 * 1000
import type { AgentMetadata, NormalizedEvent, EnrichedError, SessionIndexUpdatedEvent } from '@solus/contracts/types'
import type { HostEventMap } from '@solus/contracts/host-events'
import type { AgentId, IpcContext } from '@solus/contracts/types'
import { DEFAULT_SERVER_PORT, isSessionBusyStatus, projectScopeOf } from '@solus/contracts/types'
import { registerWindowHandlers, type WindowDeps } from './transport/handlers/window-handlers'
import { enrichAgentMetadata, registerSessionHandlers, type SessionDeps } from './transport/handlers/session-handlers'
import { registerSessionRepositoryHandlers } from './transport/handlers/session-repository-handlers'
import { SessionSync, SessionSyncError } from './execution/sessions/session-sync'
import { fetchSessionBundle } from './execution/sessions/session-bundle-source'
import { chooseSessionRepositorySource, fetchSessionArtifacts, type SessionCodeReadUrl, type SessionReadAccess } from './execution/sessions/session-artifacts-source'
import { sessionCloudSyncDecision } from './host/policy/host-policy-store'
import { insightsAccountOf } from './admission/actor'
import { getSessionRecord, hasSessionRecords, heldSessionCheckoutMoves, sessionIdsLastActiveBetween, sessionRecordsIndexing } from './data/sessions/session-records'
import { readSessionStorage } from './data/sessions/session-storage'
import { registerWorktreeHandlers } from './transport/handlers/worktree-handlers'
import { registerGitPublishHandlers } from './transport/handlers/git-publish-handlers'
import { registerProjectFolderHandlers } from './transport/handlers/project-folder-handlers'
import { registerFilesystemHandlers } from './transport/handlers/filesystem-handlers'
import { registerCodeIntelHandlers } from './transport/handlers/code-intel-handlers'
import { CodeIntelManager } from './code-intel/code-intel-manager'
import { registerHistoryHandlers } from './transport/handlers/history-handlers'
import { registerSessionLineageHandlers } from './transport/handlers/session-lineage-handlers'
import { ensureBackgroundSessionTitle, type BackgroundSessionTitleRequest } from './execution/sessions/background-session-title'
import { registerFolioHandlers } from './transport/handlers/folio-handlers'
import { registerReviewHandlers } from './transport/handlers/review-handlers'
import { ReviewGuideJobs } from './review/guide-jobs'
import { publishGuideStatus } from './review/guide-events'
import { localGuideSource, prGuideSource } from './review/guide-sources'
import { registerAutomationHandlers } from './transport/handlers/automation-handlers'
import { startAutomationScheduler, stopAutomationScheduler } from './execution/automations/automation-scheduler'
import { connectAutomationTargets, hasAutomationWork, setAutomationUpdatesPaused, setAutomationBackgroundSessionDispatcher, setAutomationStandingReader, setAutomationWorktreeCreator } from './execution/automations/automation-runner'
import { listRuns, nextAutomationDueAt, onAutomationsChanged, pauseAutomationsOf } from './data/automations/automations-store'
import { connectRemoteHost, setRemoteHosts, setSessionController, setSessionOrchestration, type ReachCaller } from './execution/agents/tools/session-tools'
import { RemoteHosts, reachOfPrincipal } from './execution/orchestration/remote-hosts'
import { organizationApisOf } from './execution/orchestration/remote-session-read'
import { hostMesh } from './execution/orchestration/host-mesh'
import { LocalClientDoor, type LocalClient } from './transport/local-client'
import { IntroducedHosts } from './execution/orchestration/introduced-hosts'
import type { AccountReach, ReachActor, ReachRequest } from './execution/orchestration/remote-hosts'
import { advertisedRoutes, discoverNearbyServers, listReachableEndpoints, readTailscaleExitNode, readTailscaleStatus } from './transport/endpoints'
import { HostAddresses } from './transport/host-addresses'
import { setOwnMagicDnsName } from './transport/web-page-requests'
import { orchestrateSessions } from './execution/orchestration/orchestrate-sessions'
import { onAnnotationsChanged } from './annotations/annotation-events'
import { onWorkDeleted, onWorksChanged } from './data/works/work-events'
import { onWorkReviewsChanged } from './data/works/work-reviews'
import { registerWorkReviewHandlers } from './transport/handlers/work-review-handlers'
import { registerNotificationHubHandlers } from './transport/handlers/notification-hub-handlers'
import { publishNotificationChanges } from './notifications/hub-events'
import { PersonConnections } from './transport/events/person-connections'
import { publishSessionViewChanges } from './transport/events/session-view-events'
import { StreamedProse } from './transport/events/streamed-prose'
import { hostSessionNotifications } from './notifications/session-notifications'
import { registerWorkLiveHandlers } from './transport/handlers/work-live-handlers'
import { WorkLiveManager } from './work-live/work-live-manager'
import { installWorkLiveBridge } from './data/works/work-live-bridge'
import { registerConnectionsHandlers } from './transport/handlers/connections-handlers'
import { registerRemoteMachinesHandlers } from './transport/handlers/remote-machines-handlers'
import { ForwardedHosts } from './remote-machines/forwarded-hosts'
import { installPlaceFromEnv, SshProvisioner } from './remote-machines/ssh-provisioner'
import { listWslDistros, machineClient, WslClient } from './remote-machines/wsl'
import { registerAuthHandlers } from './transport/handlers/auth-handlers'
import { registerSettingsHandlers } from './transport/handlers/settings-handlers'
import { isLanDiscoveryDisabled, startLanDiscoveryService, type LanDiscoveryService } from './transport/lan-discovery'
import { installPullRequestToolHost } from './execution/agents/tools/pull-request-tools'
import { installPullRequestGuideToolHost } from './execution/agents/tools/pull-request-guide-tools'
import { registerProviderHandlers } from './transport/handlers/provider-handlers'
import { registerPrArtifactHandlers } from './transport/handlers/pr-artifact-handlers'
import { PrSync } from './prs/pr-sync'
import { liveCheckouts, sessionFolderCheckouts } from './prs/pr-sync-interest'
import { PrWatcher } from './prs/pr-watcher'
import { PullRequestEvents } from './prs/pull-request-events'
import { isPullRequestMergeWake, SessionWake } from './execution/sessions/session-wake'
import { registerAtlassianHandlers } from './transport/handlers/atlassian-handlers'
import { registerKeyConnectionHandlers } from './transport/handlers/key-connection-handlers'
import { registerVaultHandlers } from './transport/handlers/vault-handlers'
import { OnePasswordConnection, watchOnePassword } from './vault/one-password'
import { useVault, Vault } from './vault/vault'
import { appsBindingItems, appVaultBindings, forgetVaultValues } from './apps/app-secrets'
import { setOAuthCompletedListener as setAtlassianOAuthCompletedListener } from './atlassian/oauth'
import { reportIntegrationConnection, setConnectionConnectNeededListener } from './connections/connection-tools'
import { setConfigToolHost } from './execution/agents/tools/config-tools'
import { PersonalRequests } from './transport/events/agent-personal-requests'
import { registerBrowserHandlers } from './transport/handlers/browser-handlers'
import { registerChecksHandlers } from './transport/handlers/checks-handlers'
import { registerUsageHandlers } from './transport/handlers/usage-handlers'
import { privateProviderInstances } from './execution/seats/provider-instances'
import { registerHostResourceHandlers } from './transport/handlers/host-resource-handlers'
import { HostResourceReader } from './host/host-resources'
import { ResourceMonitor, resolveResourceMonitorPath } from './host/resource-monitor'
import { ResourceTelemetry } from './host/resource-telemetry'
import { hostCpuProfiler } from './host/event-loop-stalls'
import { ProcessDiagnostics } from './host/process-diagnostics'
import { HostLoadWatch } from './host/host-load'
import { registerSkillsHandlers } from './transport/handlers/skills-handlers'
import { registerPinnedSessionsHandlers } from './transport/handlers/pinned-sessions-handlers'
import { registerHostListHandlers } from './transport/handlers/host-list-handlers'
import { registerSessionReadStateHandlers, publishSessionReadStates } from './transport/handlers/session-read-state-handlers'
import { registerPersonHistoryHandlers } from './transport/handlers/person-history-handlers'
import { publishPersonHistoryChanges } from './transport/events/person-history-events'
import { publishPersonalDocumentChanges } from './transport/events/personal-document-events'
import { loadPersonSettings, startPersonSettingsPulls, usePersonSettingsAccount } from './execution/person-settings'
import { registerLiveActivityHandlers } from './transport/handlers/live-activity-handlers'
import { registerSessionDirectoryHandler } from './transport/handlers/session-directory-handler'
import { registerTerminalHandler } from './transport/handlers/terminal-handler'
import { registerSessionShellHandler, sessionShellReads } from './transport/handlers/session-shell-handler'
import { SessionShell } from './transport/events/session-shell'
import { onPinnedSessionChanged } from './data/sessions/pinned-sessions'
import { HistoryPrewarm } from './execution/sessions/history-prewarm'
import { registerProjectConfigHandlers } from './transport/handlers/project-config-handlers'
import { registerProjectHandlers } from './transport/handlers/project-handlers'
import { registerProjectSetupHandlers } from './transport/handlers/project-setup-handlers'
import { KeptFolders } from './execution/projects/kept-folders'
import { ProjectCheckouts } from './execution/projects/project-checkouts'
import { projectsFor, onProjectsChanged } from './data/projects/projects'
import { onSharedProjectsChanged } from './data/shared-projects/copies'
import { SHARED_PROJECTS_MAX_AGE_MS, SharedProjects } from './sync/shared-projects/shared-projects'
import { registerSharedProjectHandlers } from './transport/handlers/shared-project-handlers'
import { listFolders, onFoldersChanged } from './project-config/projects-manifest'
import { registerTasksHandlers } from './transport/handlers/tasks-handlers'
import { setVoiceModelStatusListener } from './model-downloader'
import { createLogger, isDebugEnabled } from './logger'
import { acquireLock } from './host/server-lock'
import { getHostId, issueSessionToken, revokeDevice } from './admission/auth'
import { hostIdentity } from './host/host-identity'
import { probeHostCapabilities, projectsVisibleTo, registerSetupHandlers } from './transport/handlers/setup-handlers'
import packageJson from '../../../package.json'
import { appVersion, dataDir, solusDir } from './platform/paths'
import { onTasksChanged } from './data/tasks/task-store'
import { onTaskSourcesChanged, stopTaskSourcePolling } from './data/tasks/task-sources'
import { emitIssueSessionsChanged, emitSessionTasksChanged, onSessionIssuesChanged } from './data/tasks/task-sessions'
import { onSessionPullRequestsChanged } from './data/sessions/session-pull-requests'
import { emitSessionArtifactsChanged, onSessionArtifactsChanged } from './data/sessions/session-artifacts'
import { onPullRequestWatchesChanged, stopSessionPullRequestWatches } from './data/sessions/pull-request-watches'
import { onSessionStateChanged } from './data/sessions/session-lifecycle'
import { onSessionReadStateChanged, onSessionViewChanged } from './data/sessions/session-states'
import { onOutboxChanged } from './sync/outbox/outbox-store'
import { registerOutboxHandlers } from './transport/handlers/outbox-handlers'
import { registerTaskOutboxApplier } from './data/tasks/task-applier'
import { registerWorkOutboxApplier } from './data/works/work-applier'
import { agentTargetFromMetadata } from './execution/agents/agent-targets'
import { registerAttachmentHandlers } from './transport/handlers/attachment-handlers'
import { registerSuggestionHandlers } from './transport/handlers/suggestion-handlers'
import { SessionSuggestions } from './sharing/session-suggestions'
import { registerAssetHandlers } from './transport/handlers/asset-handlers'
import { registerCapabilityHandlers } from './transport/handlers/capability-handlers'
import { registerObservabilityHandlers } from './transport/handlers/observability-handlers'
import { InsightPull } from './sync/insight-pull'
import { startMetricsRollover, stopMetricsRollover } from './data/insights/rollover'
import { onTurnRowWritten } from './data/insights/span-table'
import { projectSessionEvent, serializedBytes } from './data/sessions/result-projection'
import { activityFor } from './data/activity/activity'
import { WorktreeMover } from './execution/sessions/worktree-move'
import { moveWorkspaceAtTurnEnd, replacementFolder } from './execution/sessions/session-workspace'
import { WorktreeOffers } from './execution/sessions/worktree-offers'
import { SessionExecutionRecorder } from './execution/sessions/session-execution-recorder'
import { interruptOwnSessionExecutions } from './data/sessions/session-executions'
import { SessionDigests } from './execution/sessions/session-digests'
import { emitSessionDigestChanged, onSessionDigestChanged, readSessionDigests, writeSessionDigest } from './data/sessions/session-digests'
import { onTurnCheckpointed, onTurnSnapshotsChanged } from './git/turn-checkpoints'
import { setFolderToolHost } from './execution/agents/tools/folder-tools'
import { sessionReadsFor } from './transport/handlers/session-reads'
import { setProjectToolHost } from './execution/agents/tools/project-tools'
import { setWorktreeMover } from './execution/agents/tools/worktree-tools'
import { installToolAccess, requireToolPrincipal, toolCallActor } from './admission/workspace-tool-authority'

const log = createLogger('main', 'server-boot')

export interface BootOptions {
  sessionRuntime: SessionRuntime
  sessionReadAccess?: SessionReadAccess
  windowDeps?: WindowDeps
  registerHostHandlers?: (server: SolusServer, services: { forwardedHosts: ForwardedHosts }) => void | Promise<void>
  agentIdFromContext: (ctx?: IpcContext) => AgentId
  requireAuth?: boolean
  host?: string
  port?: number
  staticDir?: string
  updateSupervisor?: {
    support: ServerUpdateSupport
    send(message: SupervisorMessage): void
    subscribe(listener: (message: SupervisorMessage) => void): () => void
    shutdown(): void
  }
  transcribeAudio?: (samples: Float32Array, options?: VoiceTranscriptionOptions) => Promise<{ error: string | null; transcript: string | null }>
  startupEnrollment?: Promise<HostRegistration | null>
  startupPage?: import('./transport/database-upgrade').DatabaseUpgradePage
  mdmPolicy?: Awaited<ReturnType<typeof loadMachinePolicy>>
}

interface HostStandingSource {
  registration: () => HostRegistration | null
  credential: () => HostCredential | null
  registrationRefused: () => void
}

export interface BootedServer {
  server: SolusServer
  events: HostEventPublisher
  http: HttpServer
  host: string
  port: number
  localClient: LocalClient
  shutdown(options?: { isRestarting?: boolean }): Promise<void>
}

export const WEB_UI_PORT = parseInt(process.env.SOLUS_PORT ?? '') || DEFAULT_SERVER_PORT
export const DEFAULT_TUNNEL_LISTENER_PORT = parseInt(process.env.SOLUS_TUNNEL_PORT ?? '') || 34118

async function adoptStartupRegistration(startupEnrollment?: Promise<HostRegistration | null>): Promise<HostRegistration | null> {
  if (startupEnrollment) {
    const enrolled = await startupEnrollment
    adoptRegistration(enrolled ?? readStoredRegistration())
    return enrolled
  }
  const code = readBootLinkCode()
  if (isApiMode()) return null
  adoptRegistration(readStoredCloudMachine())
  const enrolled = code
    ? await enrollAtBoot({ code, machine: { hostId: getHostId(), label: machineDisplayName(), os: hostOperatingSystem() }, proxiedPort: DEFAULT_TUNNEL_LISTENER_PORT, holdsWork: hasSessionRecords })
    : null
  adoptRegistration(enrolled ?? readStoredRegistration())
  return enrolled
}

function resolveHostKind(apiMode: boolean): HostKind {
  return apiMode ? 'api' : machineKind()
}

function resolveServerRoles(apiMode: boolean): ReadonlySet<SolusRole> {
  return apiMode ? new Set<SolusRole>(['collaboration']) : resolveRoles()
}

function tokenVerifierFor(registration: HostRegistration | null): AccessTokenVerifier | null {
  if (!registration) return null
  const verifier = new AccessTokenVerifier({
    issuer: registration.issuer,
    jwksUrl: registration.jwksUrl,
    audience: hostAudience(registration.hostId),
    cachePath: join(solusDir(), 'jwks-cache.json'),
  })
  verifier.prewarm()
  return verifier
}

function workspaceTokenVerifier(apiMode: boolean): AccessTokenVerifier | null {
  return apiMode ? new AccessTokenVerifier({ ...apiModeConfig(), audience: SOLUS_API_AUDIENCE }) : null
}

function startRunnerCloud(deps: {
  registrar: HostRegistrar
  delegations: Delegations
  hostOrganizations: HostOrganizations
  owner: () => string | null
  transcriptMirror: TranscriptMirror
  interruptSweep: Promise<string[] | void>
}): RunnerDelivery {
  const delivery = new RunnerDelivery({
    registration: () => deps.registrar.current(),
    delegations: deps.delegations,
    owner: deps.owner,
    freshStanding: () => deps.hostOrganizations.fresh(),
    onRefused: (userId) => {
      deps.delegations.release(userId, [])
      void deps.hostOrganizations.refresh()
    },
  })
  void deps.interruptSweep.then(ownPublishedSessionIds).then((sessionIds) => delivery.reportStoredSessions(sessionIds)).catch((error) => {
    log.warn('session_records_boot_report_failed', { error: String(error) })
  })
  void deps.interruptSweep.then(() => delivery.reportCloudCopies()).catch((error) => {
    log.warn('personal_sessions_boot_report_failed', { error: String(error) })
  })
  void deps.interruptSweep.then(listOwnInterruptedSessions).then((sessions) => {
    for (const session of sessions) deps.transcriptMirror.touch(session.sessionId, session)
  }).catch((error) => {
    log.warn('transcript_mirror_interrupted_sweep_failed', { error: String(error) })
  })
  void deps.interruptSweep.then(listUnmirroredCloudSessions).then(async (sessions) => {
    for (const session of sessions) {
      deps.transcriptMirror.touch(session.sessionId, session)
      await deps.transcriptMirror.flushNow(session.sessionId)
    }
  }).catch((error) => {
    log.warn('transcript_mirror_cloud_copy_sweep_failed', { error: String(error) })
  })
  return delivery
}

const SHUTDOWN_STEP_SLOW_MS = 2_000

async function shutdownStep<Result>(step: string, work: () => Result): Promise<void> {
  const startedAt = Date.now()
  const waiting = setTimeout(() => log.warn('server_shutdown_step_waiting', { step, waitedMs: Date.now() - startedAt }), SHUTDOWN_STEP_SLOW_MS)
  try {
    await work()
  } finally {
    clearTimeout(waiting)
    const durationMs = Date.now() - startedAt
    if (durationMs >= SHUTDOWN_STEP_SLOW_MS) log.warn('server_shutdown_step_slow', { step, durationMs })
  }
}

async function closeHttpServer(server: HttpServer, name: string): Promise<void> {
  const openConnections = await new Promise<number>((resolve) => server.getConnections((error, count) => resolve(error ? 0 : count)))
  if (openConnections > 0) log.info('server_shutdown_open_connections', { server: name, openConnections })
  const closed = new Promise<void>((resolve) => server.close(() => resolve()))
  server.closeAllConnections()
  await closed
}

async function bindTunnelListener(tunnelHttp: HttpServer, tunnelListenerPort: number): Promise<number> {
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        tunnelHttp.off('listening', onListening)
        reject(err)
      }
      const onListening = () => {
        tunnelHttp.off('error', onError)
        resolve()
      }
      tunnelHttp.once('error', onError)
      tunnelHttp.once('listening', onListening)
      tunnelHttp.listen(tunnelListenerPort, '127.0.0.1')
    })
    log.info('tunnel_listener_bound', { port: tunnelListenerPort })
    return tunnelListenerPort
  } catch (err) {
    log.error('tunnel_listener_failed', { port: tunnelListenerPort, error: err instanceof Error ? err.message : String(err) })
    return 0
  }
}

function cloudMachinesOf(account: CloudMachines): CloudMachines {
  const url = process.env.SOLUS_CLOUD_APPS_URL
  const token = process.env.SOLUS_CLOUD_APPS_TOKEN
  if (!url || !token) return account
  return workerMachines({ url, token, name: (appId) => process.env.SOLUS_CLOUD_APPS_NAME || `app-${appId.toLowerCase()}` })
}

export async function bootServer(opts: BootOptions): Promise<BootedServer> {
  const bootStartedAt = performance.now()
  const phaseDone = (phase: 'db_opened' | 'host_handlers_registered' | 'domain_handlers_registered' | 'update_services_ready'): void => {
    log.info('server_boot_phase', { phase, elapsedMs: Math.round(performance.now() - bootStartedAt) })
  }
  moveHostFilesToSolusDir()
  const enrolledAtBoot = await adoptStartupRegistration(opts.startupEnrollment)
  applyApiMode()
  const apiMode = isApiMode()
  const apiSettings = solusApiSettings(apiMode, getHostId())
  const hostKind = () => resolveHostKind(apiMode)
  const credentialAlwaysRequired = () => hostKind() !== 'personal'
  let standingSource: () => HostStanding | null = () => null
  const policyStore = new HostPolicyStore({ mdm: opts.mdmPolicy ?? await loadMachinePolicy(), standing: () => standingSource() })
  useHostPolicyStore(policyStore)
  const stopClaudeManagedSettings = startClaudeManagedSettings()
  const remoteBindOptions = () => {
    const rule = hostPolicies().hostSetting('remoteAccess')
    return effectiveRemoteAccess() === 'off'
      ? { remoteAllowed: false, refusal: rule ? capabilityDeniedMessage(rule.source, 'remote access').replace(/\.$/, '') : 'Remote access is off' }
      : {}
  }
  const initial = resolveEffectiveServerOptions({ host: opts.host, requireAuth: opts.requireAuth, remoteAccess: effectiveRemoteAccess(), ...remoteBindOptions() })
  const allowRemoteAddress = remoteAddressAdmission(effectiveRemoteAccess)
  let host = initial.host
  let boundRemoteAccess = effectiveRemoteAccess()
  let requireAuth = initial.requireAuth
  const isCredentialRequired = () => requireAuth || credentialAlwaysRequired()
  const port = opts.port ?? WEB_UI_PORT
  let actualPort = port
  let tunnelPort = 0
  const tailscaleServe = new TailscaleServe()
  let isShuttingDown = false
  if (hostKind() !== 'cloud') {
    void readTailscaleStatus()
      .then((status) => { if (!isShuttingDown) setOwnMagicDnsName(status?.Self?.DNSName ?? null) })
      .catch((error) => log.warn('tailscale_status_boot_failed', { error: error instanceof Error ? error.message : String(error) }))
    if (isTailscaleServeDenied() || (effectiveRemoteAccess() === 'off' && !getServerSettings().tailscaleServe.enabled)) {
      void tailscaleServe.removeMappingsToPort(port)
        .catch((error) => log.warn('tailscale_serve_cleanup_failed', { error: error instanceof Error ? error.message : String(error) }))
    }
  }

  const server = new SolusServer()
  const roles = resolveServerRoles(apiMode)
  server.useRoles(roles)
  const shares = new ShareManager({
    db: getDatabase(),
    sessionExists: (sessionId) => opts.sessionRuntime.isKnownSession(sessionId),
    assignOrganization: async (resource, organizationId) => {
      switch (resource.kind) {
        case 'session': return (await assignSessionOrganization(resource.id, organizationId))?.organizationId ?? null
        case 'work': return workOrganizationId(resource.id)
      }
    },
    membersReachable: () => apiMode || registrar.current() !== null,
  })
  installToolAccess((principal, resource) => shares.roleFor(principal, resource), shares)
  server.useResourceAccess(shares, RECORD_READS_DECIDED_IN_QUERY)
  const mirrorShareRows = async (resource: ShareResource): Promise<void> => {
    const destination = await publishedDestination(resource.id)
    if (!destination) return
    appendDelivery(destination, 'shares', [{ key: `${resource.kind}:${resource.id}`, payload: { resource, rows: await shares.mirroredRows(resource) } }])
  }
  const runAppAction: AppActionRunner = (actor, run) => appNotificationActions({ apps, deployments: appDeployments })(actor, run)
  const workspaceOperations = createWorkspaceOperations(shares, runAppAction)
  let remoteToolOperations: RemoteToolOperations | undefined
  const stopWorkspaceToolOperations = installWorkspaceToolOperations(workspaceOperations, apiSettings.serviceId, (run) => remoteToolOperations?.(run) ?? null)
  useSessionIndexState(sessionIndexComplete)
  const hostOrganizationsDeps: HostStandingSource = { registration: () => null, credential: () => null, registrationRefused: () => {} }
  const hostOrganizations = new HostOrganizations({
    registration: () => hostOrganizationsDeps.registration(),
    credential: () => hostOrganizationsDeps.credential(),
    onRegistrationRefused: () => hostOrganizationsDeps.registrationRefused(),
    cachePath: join(solusDir(), 'organization-standing.json'),
  })
  standingSource = () => hostOrganizations.current()
  policyStore.standingChanged()
  hostOrganizations.onChanged(() => policyStore.standingChanged())
  useInsightsPolicy({
    syncAllInsights: (organizationId) => hostPolicies().forWork(organizationId).syncsAllInsights(),
    optedIn: (organizationId) => getInsightsOptIn().includes(organizationId),
    attached: (organizationId) => hostOrganizations.organization(organizationId)?.shared === true,
  })
  const seats = new SeatManager({ db: getDb() })
  const memberUsers = installedMemberUsers()
  const memberUserOf = (seat: Parameters<typeof seatKey>[0]) => {
    const user = memberUsers?.userOf(seatKey(seat))
    if (!user) throw new WorkspacePreparingError()
    return user
  }
  const identities = new ActingIdentities({
    memberToken: () => githubCredentials().accountToken(),
    fetchLogin: async (accessToken) => (await fetchLogin(accessToken)).login,
    memberHome: (seat) => memberUsers ? memberUserOf(seat).home : memberHomeDirectory(seats.seatsRoot, seat),
    memberSecrets: memberUsers ? (seat) => memberUserOf(seat).secrets : undefined,
    gitHelper: () => solusGitHelper(['--member-home']),
    memberUser: memberUsers ? (seat) => ({ uid: memberUserOf(seat).uid }) : undefined,
    now: Date.now,
  })
  useActingIdentities(identities)
  rmSync(join(dataDir(), 'git-credentials'), { recursive: true, force: true })
  rmSync(hostSecretFilesFolder(), { recursive: true, force: true })
  removeMemberSecretFiles(seats.seatsRoot, memberUsers?.all() ?? null)
  useMemberFolders(new MemberFolders({ db: getDb(), roots: () => [setupProjectsRoot(), join(seats.seatsRoot, 'claude'), join(seats.seatsRoot, 'codex'), join(seats.seatsRoot, 'home')] }))
  void withHostScope(() => opts.sessionRuntime.taskFolders.sweepUnnamed())
  const interruptSweep = markOwnRunningSessionRecordsInterrupted().catch((error) => {
    log.warn('session_records_interrupt_sweep_failed', { error: String(error) })
  })
  await loadPersonSettings()
  phaseDone('db_opened')
  const transcriptMirror = new TranscriptMirror({
    loadSession: (provider, sessionId, projectPath) => opts.sessionRuntime.history.loadSession(provider, sessionId, projectPath),
    loadSessionGrowth: (provider, sessionId, projectPath, since) => opts.sessionRuntime.history.loadSessionGrowth(provider, sessionId, projectPath, since),
    shareRows: (sessionId) => shares.mirroredRows({ kind: 'session', id: sessionId }),
  })
  const touchTranscript = (sessionId: string): void => {
    const source = opts.sessionRuntime.sessionTranscriptSource(sessionId)
    if (source) transcriptMirror.touch(sessionId, source)
  }
  opts.sessionRuntime.useSeats(seats)
  const codexBackend = opts.sessionRuntime.getBackendIds().includes('codex') ? opts.sessionRuntime.backendFor('codex') : null
  if (codexBackend instanceof CodexBackend) codexBackend.useReaderSeats(seats)
  const seatConnector = new SeatConnector({ seats })
  const agentAuth = new AgentAuthFlows({ seats })
  const principalOf = (clientId: string): Principal | null => ws?.principalOf(clientId) ?? null
  const clientEvents = new ClientEventRegistry((clientId, event) => {
    const principal = principalOf(clientId)
    return !!principal && eventVisibleTo(principal, event, shares)
  })
  const events = new HostEventPublisher(clientEvents)
  const workLive = new WorkLiveManager({ publish: (clientIds, type, payload) => { void events.publishToRoom({ kind: 'work', id: payload.workId }, clientIds, type, payload) } })
  const workStorageRuntime = await startWorkStorage({ database: getDatabase, cloud: apiMode, flushLive: workId => workLive.flushPersisted(workId) })
  const sessionRepositories = new SessionRepositories(join(dataDir(), 'sessions', 'repositories'))
  const sessionBundleTransfers = new SessionBundleTransfers(sessionRepositories)
  const sessionBundleReceipts = new SessionBundleReceipts(join(dataDir(), 'sessions', 'received-bundles'))
  let sessionPusher: SessionPusher | null = null
  let sessionRemoteAccess: DelegatedSessionRemoteAccess | null = null
  const sessionArchive = new SessionArchiveWriter({
    repositories: sessionRepositories,
    onCommit: sessionId => sessionPusher?.committed(sessionId),
    turnDiff: mirrorTurnDiff,
    threadFiles: async (provider, threadId, projectPath) => await opts.sessionRuntime.backendFor(provider).threadFiles?.(threadId, projectPath) ?? [],
    sessionPlace: async (sessionId) => {
      const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
      if (!record) return null
      const checkout = opts.sessionRuntime.sessionCheckouts.getGitContext(sessionId)
      const workTree = checkout?.worktreePath ?? record.cwd ?? null
      const chatFolder = !checkout && record.cwd && isChat(record.cwd) && basename(record.cwd) !== CHAT_ROOT_NAME ? record.cwd : null
      return { organizationId: record.organizationId, workTree, chatFolder, folders: opts.sessionRuntime.sessionFolders.checkpointTargets(sessionId) }
    },
  })
  opts.sessionRuntime.useSessionArchive(sessionArchive)
  sessionArchive.resume()
  const stopSessionRepositorySweep = startSessionRepositorySweep(sessionArchive, () => getHostConfig().config.sessionRepositoryRetentionDays)
  const presence = new PresenceManager({ describeSession: (sessionId) => opts.sessionRuntime.watchers.sessionActivityFor(sessionId) })
  const publishHostPresence = (organizationId?: string): void => {
    const rooms = organizationId ? [organizationId] : presence.organizations()
    for (const room of rooms) void publishPresenceRoom(presence, events, room)
  }
  const publishSessionPresence = (sessionId: string): void => {
    const watchers = opts.sessionRuntime.watchers.clientsWatching(sessionId)
    if (!watchers.length) return
    events.publishToRoom({ kind: 'session', id: sessionId }, watchers, 'session.presenceChanged', presence.sessionSnapshot(sessionId, watchers, opts.sessionRuntime.watchers.activeTurnFor(sessionId)))
  }
  const browserFrames = new BrowserFrameChannel()
  const ssh = new SshClient({ run: runDeviceCommand, spawn: spawnHelper })
  const machines = machineClient(ssh, new WslClient({ run: runDeviceCommand, spawn: spawnHelper }))
  const installPlace = installPlaceFromEnv(process.env.SOLUS_SSH_INSTALL_PLACE)
  const sshProvisioner = new SshProvisioner(machines, installPlace)
  const wslProvisioner = new SshProvisioner(machines, { ...installPlace, version: installPlace.version ?? appVersion() })
  const forwardedHosts = new ForwardedHosts({
    ssh: machines,
    remotePort: (target, authSecret) => sshProvisioner.remotePort(target, authSecret),
    onChange: (hosts) => events.broadcast('host.forwardedHostsChanged', { hosts }),
  })
  const devices = initDeviceDomain({
    publish: (state) => events.broadcast('device.stateChanged', { state }),
    surfaceRequested: (payload) => events.broadcast('device.surfaceRequested', payload),
    makeSshHost: (config) => new SshDeviceHost(config, { run: runDeviceCommand, spawn: spawnHelper }),
    isLocalSshTarget: (config) => ssh.resolvesToThisMachine(sshDeviceTarget(config)),
  })
  const codeIntel = new CodeIntelManager()
  const personConnections = new PersonConnections(() => clientEvents.routableClientIds(), principalOf)
  const domainEventUnsubscribes = [
    watchEnvironmentName(solusDir(), () => events.broadcast('host.environmentNameChanged', {})),
    codeIntel.onStatusChanged((status) => events.broadcast('codeIntel.statusChanged', status)),
    onAutomationsChanged((event) => events.broadcast('automation.changed', event)),
    onWebhookChanged((event) => events.broadcast('webhook.changed', event)),
    onWebhookDelivery((delivery) => events.broadcast('webhook.delivery', delivery)),
    onAnnotationsChanged((change) => events.broadcast('annotations.changed', change)),
    onWorksChanged((change) => events.broadcast('works.changed', change)),
    onWorkDeleted((change) => events.prepareBroadcast('works.changed', change)),
    onWorkReviewsChanged((change) => events.broadcast('workReviews.changed', change)),
    publishNotificationChanges(events, () => clientEvents.routableClientIds(), principalOf),
    publishSessionViewChanges(events, personConnections),
    publishPersonHistoryChanges(events, personConnections),
    publishPersonalDocumentChanges(events, personConnections),
    installWorkLiveBridge(workLive.bridge()),
    onWorkDeleted(async (change) => async () => { workLive.forget(change.workId); return 0 }),
    stopWorkspaceToolOperations,
    onSessionRecordChanged((record) => {
      if (record.organizationId !== LOCAL_ORGANIZATION_ID) void shares.followRecordOrganization({ kind: 'session', id: record.sessionId }, record.organizationId)
    }),
    onTasksChanged((taskId) => {
      events.forgetRoomAdmissions()
      void events.broadcast('issues.invalidated', taskId ? { issueId: taskId } : {})
      if (taskId) {
        void emitIssueSessionsChanged(taskId).catch((error) => {
          log.warn('task_issue_sessions_notify_failed', { taskId, error: String(error) })
        })
      }
    }),
    onSessionIssuesChanged((sessionId) => {
      events.broadcast('session.issuesChanged', { sessionId })
      void emitSessionArtifactsChanged(sessionId)
    }),
    onTaskSourcesChanged((sourceKeys) => { void events.broadcast('issues.sourcesChanged', { sourceKeys }) }),
    stopTaskSourcePolling,
    watchSessionCommandCleanup(opts.sessionRuntime),
    onSessionStateChanged((sessionId, state) => events.broadcast('session.stateChanged', { sessionId, state })),
    publishSessionReadStates(events, personConnections),
    onPullRequestWatchesChanged((sessionId) => {
      events.broadcast('session.pullRequestsChanged', { sessionId })
      void emitSessionArtifactsChanged(sessionId)
      void opts.sessionRuntime.goalHolds.watchesChanged(sessionId).catch((error) => {
        log.warn('goal_hold_update_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
      })
    }),
    onSessionPullRequestsChanged((sessionId) => {
      events.broadcast('session.pullRequestsChanged', { sessionId })
      void emitSessionArtifactsChanged(sessionId)
      void emitSessionTasksChanged(ANY_ORGANIZATION, sessionId).catch((error) => {
        log.warn('session_pull_request_tasks_notify_failed', { sessionId, error: String(error) })
      })
    }),
    onSessionArtifactsChanged((sessionId) => events.broadcast('session.artifactsChanged', { sessionId })),
    onSessionDigestChanged((sessionId) => events.broadcast('session.digestChanged', { sessionId })),
    onProjectsChanged(() => events.broadcast('projects.changed', {})),
    onSharedProjectsChanged(() => events.broadcast('sharedProjects.changed', {})),
    onProjectServersChanged(() => events.broadcast('integration.changed', { change: 'list' })),
    onFoldersChanged(() => events.broadcast('folders.changed', {})),
    onTurnRowWritten((change) => events.broadcast('metrics.turnsChanged', change)),
    onOutboxChanged(() => events.broadcast('outbox.changed', {})),
  ]
  const isBusyForPullRequestSettlement = (sessionId: string) =>
    opts.sessionRuntime.statuses.isSessionBusy(sessionId)
    || opts.sessionRuntime.statuses.liveSessionStatus(sessionId) === 'background'
    || opts.sessionRuntime.scheduler.requestQueue.hasPromptMatching(sessionId, isPullRequestMergeWake)
  const prSync = new PrSync({
    publish: (change) => events.broadcast('pr.changed', change),
    isSessionBusy: isBusyForPullRequestSettlement,
    liveCheckouts: (now, ofLiveTasks) => liveCheckouts(now, ofLiveTasks, sessionFolderCheckouts(
      opts.sessionRuntime.sessionFolders.gitFolders().map(({ sessionId, folder }) => ({
        sessionId, path: folder.path, repositoryPath: folder.repositoryPath, branch: opts.sessionRuntime.checkouts.get(folder.path)?.checkout?.branch ?? null,
      })),
    )),
  })
  const sessionWake = new SessionWake({
    prompt: async (sessionId, text, origin) => {
      await opts.sessionRuntime.dispatch.promptSession(sessionId, text, 'queue', origin)
    },
  })
  const prWatcher = new PrWatcher({ sessionWake })
  const stopPullRequestEvents = new PullRequestEvents().start()
  const hasDesktopHandlers = !!opts.windowDeps && !!opts.registerHostHandlers

  if (opts.windowDeps) registerWindowHandlers(server, opts.windowDeps)

  const orchestrator = orchestrateSessions(opts.sessionRuntime)
  const turnAdmission: TurnOrganizationDeps = {
    freshStanding: () => hostOrganizations.fresh(),
    adoptSession: (sessionId, organizationId, ownerKey, options) => shares.adoptForOrganization({ kind: 'session', id: sessionId }, organizationId, ownerKey, options),
  }
  opts.sessionRuntime.dispatch.admission = turnAdmission
  const announceFork = (sessionId: string) => { void events.broadcast('session.forkCreated', { sessionId }) }
  const sessionDeps: SessionDeps = {
    sessionRuntime: opts.sessionRuntime,
    orchestrator,
    exchanges: { received: orchestrator.received, send: (clientId, update) => { void events.publish(clientId, 'exchange.updated', update) } },
    agentIdFromContext: opts.agentIdFromContext,
    seats,
    shares,
    clientEvents,
    onResponseForkCreated: announceFork,
  }
  const { startPromptTurn } = registerSessionHandlers(server, sessionDeps)
  registerSessionRepositoryHandlers(server, sessionBundleTransfers, opts.sessionRuntime, sessionArchive, sessionBundleReceipts)
  const antigravityOverrides = new Map<string, string | null>()
  let onUsageProviderInstancesChanged: (() => void) | null = null
  const broadcastProviderInstancesChanged = (): void => {
    events.broadcast('provider-instances.changed', {})
    antigravityOverrides.clear()
    publishProviderUpdateStatus(hostUpdates.status)
    onUsageProviderInstancesChanged?.()
  }
  opts.sessionRuntime.on('provider-instances-changed', broadcastProviderInstancesChanged)
  registerSettingsHandlers(server, {
    sessionRuntime: opts.sessionRuntime,
    onHostConfigChanged: (snapshot) => {
      publishHostConfig(snapshot)
      hostUpdates.refreshInstallations()
    },
    onProviderInstancesChanged: broadcastProviderInstancesChanged,
  })

  const sessionCheckouts = opts.sessionRuntime.sessionCheckouts
  const worktreeMover = new WorktreeMover({
    checkouts: opts.sessionRuntime.checkouts,
    getGitContext: (sessionId) => sessionCheckouts.getGitContext(sessionId),
    trackWorktreeMove: (sessionId, controller) => sessionCheckouts.trackWorktreeMove(sessionId, controller),
    moveSessionCheckout: (sessionId, directory, checkout) => sessionCheckouts.moveSessionCheckout(sessionId, directory, checkout),
    boundDirectories: () => sessionCheckouts.sessionCheckoutPaths.entries(),
    holdNextTurn: (sessionId, finish, move) => sessionCheckouts.holdNextTurn(sessionId, finish, move),
    storedHeldMoves: heldSessionCheckoutMoves,
    moveContext: (sessionId) => ({ actor: opts.sessionRuntime.actorOfSession(sessionId) ?? HOST_ACTOR, preferences: sessionSettings(sessionId)?.preferences }),
    continueSession: async (sessionId, prompt) => { await opts.sessionRuntime.dispatch.promptSession(sessionId, prompt, 'queue', { sender: { kind: 'agent', sessionId } }) },
    recordActivity: (subject, actor, kind) => opts.sessionRuntime.recordActivity(subject, actor, kind),
    nameWorktreeBranch: (...args) => sessionCheckouts.nameWorktreeBranch(...args),
    sessionProject: async (sessionId, actor) => {
      const projectId = await opts.sessionRuntime.sessionFolders.projectIdOf(sessionId)
      return projectId ? projectsFor(actor).get(projectId) : null
    },
    taskFolders: opts.sessionRuntime.taskFolders,
    workspaceFolder: async (folder, sessionId, actor) => {
      await assertRpcAccess('sessionWorkspace', actor.principal, [{ sessionId }], shares)
      return (await replacementFolder(folder)).cwd
    },
    moveWorkspace: (sessionId, from, folder, actor) => moveWorkspaceAtTurnEnd(opts.sessionRuntime, sessionId, from, folder, actor),
  })
  setWorktreeMover(worktreeMover, (sessionId) => opts.sessionRuntime.actorOfSession(sessionId))
  await worktreeMover.restoreHeldMoves().catch((error) => log.warn('held_checkout_moves_restore_failed', { error: String(error) }))
  setFolderToolHost(opts.sessionRuntime.sessionFolders, (sessionId) => opts.sessionRuntime.actorOfSession(sessionId) ?? HOST_ACTOR)
  const worktreeOffers = new WorktreeOffers({
    mover: worktreeMover,
    recordActivity: (sessionId, actor, kind) => opts.sessionRuntime.recordActivity({ kind: 'session', id: sessionId }, actor, kind),
    sessionActivity: (sessionId) => activityFor(ANY_ORGANIZATION, { kind: 'session', id: sessionId }),
    hostActor: HOST_ACTOR,
  })
  opts.sessionRuntime.on('event', (sessionId: string, event: NormalizedEvent, to?: { only?: string }) => {
    if (to) return
    worktreeOffers.observe(sessionId, event)
    if (event.type === 'turn_settled') worktreeMover.turnSettled(sessionId, event.outcome)
  })
  const executionRecorder = new SessionExecutionRecorder((sessionId, toolId, execution) => {
    events.broadcast('session.executionChanged', { sessionId, toolId: toolId || undefined, execution })
    if (!toolId) void announceSessionRecordChanged(sessionId, execution).catch((error) => {
      log.warn('session_execution_report_failed', { sessionId, error: String(error) })
    })
    void emitSessionDigestChanged(sessionId).catch((error) => {
      log.warn('session_execution_tree_announcement_failed', { sessionId, error: String(error) })
    })
  })
  const recordStatus = (event: HostEventMap['session.statusChanged']) => {
    const { sessionId, status } = event
    const resetsAt = status === 'rate_limited' ? opts.sessionRuntime.rateLimitPark.rateLimits.peek(sessionId)?.resetsAt : null
    const waitingForAgents = status === 'background' && orchestrator.isWaitingForAgents(sessionId)
    const turnId = opts.sessionRuntime.activeSessions.has(sessionId) ? opts.sessionRuntime.turns.current(sessionId)?.id : undefined
    executionRecorder.status(event, turnId, {
      ...(waitingForAgents && { waitingForAgents: true }),
      ...(resetsAt != null && { rateLimitResetsAt: resetsAt * 1000 }),
    })
  }
  opts.sessionRuntime.on('session-status', recordStatus)
  opts.sessionRuntime.on('session-question', recordStatus)
  const sessionDigests = new SessionDigests({
    subagentChanged: (sessionId, agent) => executionRecorder.subagent(sessionId, agent),
    load: async (sessionId) => (await readSessionDigests(ANY_ORGANIZATION, [sessionId])).get(sessionId) ?? null,
    write: writeSessionDigest,
    announce: (sessionId) => void emitSessionDigestChanged(sessionId),
  })
  const recordSessionEvent = (sessionId: string, event: NormalizedEvent, to?: { only?: string }) => {
    if (!to?.only && event.type === 'turn_settled') {
      executionRecorder.settle(sessionId, event.turnId, event.outcome, event.settledAt, event.failure)
    }
    sessionDigests.observe(sessionId, event, to)
  }
  opts.sessionRuntime.on('event', recordSessionEvent)
  domainEventUnsubscribes.push(() => {
    opts.sessionRuntime.off('session-status', recordStatus)
    opts.sessionRuntime.off('session-question', recordStatus)
    opts.sessionRuntime.off('event', recordSessionEvent)
  })
  domainEventUnsubscribes.push(onTurnCheckpointed((checkpoint) => sessionDigests.checkpointed(checkpoint)))
  domainEventUnsubscribes.push(onTurnSnapshotsChanged((sessionId) => events.broadcast('session.turnSnapshotsChanged', { sessionId })))
  domainEventUnsubscribes.push(opts.sessionRuntime.sessionEmitter.onTurnCost((cost) => sessionDigests.costed(cost)))
  registerWorktreeHandlers(server, { sessionRuntime: opts.sessionRuntime, events, worktreeMover, worktreeOffers, prSync })
  registerGitPublishHandlers(server, { sessionFolders: opts.sessionRuntime.sessionFolders })
  registerFilesystemHandlers(server)
  registerCodeIntelHandlers(server, { codeIntel })
  registerAttachmentHandlers(server)
  const linkExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const suggestions = new SessionSuggestions({ onChanged: (sessionId) => events.broadcast('session.suggestionsChanged', { sessionId }) })
  registerSuggestionHandlers(server, { suggestions, shares, startPromptTurn })
  registerAssetHandlers(server, shares)
  registerHistoryHandlers(server, {
    sessionRuntime: opts.sessionRuntime,
    events,
    agentIdFromContext: opts.agentIdFromContext,
    exchangeProgress: (exchangeId) => orchestrator.progressOf(exchangeId),
    resources: shares,
  })
  opts.sessionRuntime.on('session-started', (request: BackgroundSessionTitleRequest) => {
    void ensureBackgroundSessionTitle(opts.sessionRuntime, events, request).catch((error) => {
      log.warn('background_session_title_failed', { sessionId: request.sessionId, error: String(error) })
    })
  })
  await opts.registerHostHandlers?.(server, { forwardedHosts })
  if (!server.hasHandler('detectEditors')) {
    server.register('detectEditors', async () => ({
      editors: detectTerminalEditors(await warmCliPath()),
      terminals: [],
    }))
  }
  phaseDone('host_handlers_registered')
  registerFolioHandlers(server, { shares })
  registerWorkReviewHandlers(server, { shares })
  registerNotificationHubHandlers(server, { shares, runAppAction })
  registerWorkLiveHandlers(server, { live: workLive, shares })
  registerSharingHandlers(server, { shares })
  registerCloudUploadHandlers(server, { shares })
  const integrations = new IntegrationStore()
  const integrationGateway = new IntegrationGateway(integrations, undefined, { savedFacts: new ServerFactsStore(), icons: integrationIcons })
  const claudeAppProcesses = new ClaudeAppProcesses()
  const integrationApps = new IntegrationApps(integrationGateway, opts.sessionRuntime, claudeAppProcesses)
  integrationGateway.useAppCapture((call) => integrationApps.capture(call))
  integrationGateway.useTurnContext((sessionId, toolUseId) => opts.sessionRuntime.sessionEmitter.turnContextOf(sessionId, toolUseId))
  useClaudeAppCapture((sessionId, app) => integrationApps.captureClaude(sessionId, app))
  registerMcpAppHandlers(server, integrationApps)
  const mcpTasks = new McpTasks({
    store: new McpTaskStore(),
    gateway: integrationGateway,
    sessionWake,
    publish: (event) => { void events.broadcast('mcpTask.changed', event) },
    backgroundEnded: (sessionId) => opts.sessionRuntime.providerEvents.endBackgroundWait(sessionId),
  })
  integrationGateway.useMcpTasks(mcpTasks)
  opts.sessionRuntime.useMcpTaskHolds((sessionId) => mcpTasks.holdsSession(sessionId))
  registerMcpTaskHandlers(server, mcpTasks)
  mcpTasks.start()
  const resourceWatches = new ResourceWatches({
    store: new ResourceWatchStore(),
    gateway: integrationGateway,
    sessionWake,
    publish: (event) => { void events.broadcast('integration.resourceWatchChanged', event) },
    isSessionBusy: (sessionId) => opts.sessionRuntime.statuses.isSessionBusy(sessionId),
  })
  integrationGateway.useResourceWatches(resourceWatches)
  opts.sessionRuntime.on('session-status', (event: HostEventMap['session.statusChanged']) => resourceWatches.sessionStatusChanged(event.sessionId, event.status))
  domainEventUnsubscribes.push(
    onSessionRecordDeleted((sessionId) => {
      resourceWatches.sessionDeleted(sessionId)
      mcpTasks.sessionDeleted(sessionId)
    }),
    onSessionViewChanged((change) => {
      if (change.view.archivedAt === null) return
      resourceWatches.sessionArchived(change.sessionId, change.personKey)
      mcpTasks.sessionArchived(change.sessionId, change.personKey)
    }),
  )
  registerResourceWatchHandlers(server, resourceWatches)
  resourceWatches.start()
  setAppTelemetry(otelAppTelemetry)
  const appRunners = new AppRunners()
  const appStorage = new AppStorage()
  const appFiles = new AppFiles(appStorage)
  const appBuilder = new HostAppBuilder({ bundler: () => join(solusPluginsDir(), 'skills', 'visual-artifacts', 'scripts', 'bundle-artifact.mjs') })
  const appRepositories = new AppRepositories()
  const apps = new Apps({ gateway: integrationGateway, integrations, connections: hostConnections, storage: appStorage, runners: appRunners, repositories: appRepositories, builder: appBuilder, files: appFiles })
  const appRuntimeImage = () => process.env.SOLUS_APPS_RUNTIME_IMAGE || `ghcr.io/ashton-sidhu/solus-apps-runtime:${packageJson.version}`
  const cloudApps = new SolusCloudApps({
    isSignedIn: () => account.accountId() !== null,
    cloud: async () => {
      const userId = account.accountId()
      return userId ? accountReadsOfServer.cloud(userId, null) : { refused: 'NO_DELEGATION', message: 'Sign in to Solus on the host of the app.' }
    },
  })
  const tunnelOrigin = (): string | null => {
    const status = uplinkManager.status()
    return status.linked && status.state.observed === 'online' ? `https://${status.tunnel.hostname}` : null
  }
  const hostAddresses = new HostAddresses({
    tunnel: tunnelOrigin,
    serve: () => {
      const setting = getServerSettings().tailscaleServe
      return tailscaleServe.status(setting.enabled, setting.port, actualPort)
    },
    publicAddress: () => getHostConfig().config.publicAddress,
    endpoints: () => listReachableEndpoints(host, actualPort),
    cloudForwarder: () => {
      const registration = registrar.current()
      return registration && uplinkManager.forwarderSecret() ? { hostId: registration.hostId, origin: registration.directoryUrl } : null
    },
  })
  const appDeployments = new AppDeployments(apps, {
    runtimeImage: appRuntimeImage,
    platforms: [
      new DockerPlatform({ image: appRuntimeImage, tailscaleAuthKey }),
      new SolusCloudPlatform(cloudMachinesOf(cloudApps)),
    ],
    hasTailscaleKey: () => tailscaleAuthKey() !== null,
    signIn: cloudApps,
    solusUrl: async (platform, hostId) => {
      if (hostId !== null) return (await advertisedRoutes(host, actualPort))[0]?.url ?? ''
      return platform === 'docker' ? `http://host.docker.internal:${actualPort}` : process.env.SOLUS_CLOUD_SERVICE_URL || tunnelOrigin() || ''
    },
    connectedHosts: {
      list: async () => {
        const hosts = await remoteHosts.list(ownerReach())
        return 'error' in hosts ? [] : hosts.map((target) => ({ id: target.hostId, label: target.label }))
      },
      connect: async (hostId) => {
        const remote = await remoteHosts.connectTo(ownerReach(), hostId)
        if ('error' in remote) throw new Error(remote.error)
        return { id: remote.hostId, label: remote.label, platform: new ConnectedHostPlatform(remote.label, remote.api) }
      },
    },
  })
  const hostedAppContainers = new HostedAppContainers(new DockerPlatform({ image: appRuntimeImage, tailscaleAuthKey, namePrefix: 'solus-hosted-app-' }))
  apps.addLifecyclePart(appDeployments)
  const appSchedules = new AppSchedules(apps)
  const appWorkflows = new AppWorkflows(apps, appRunners)
  const appSignals = new AppSignals(apps, appSignalDeps(opts.sessionRuntime))
  apps.addLifecyclePart(appSchedules)
  apps.addLifecyclePart(appSignals)
  apps.addLifecyclePart(appWorkflows)
  const appPreflights = new AppDeployPreflights({ apps, builder: appBuilder, repositories: appRepositories })
  apps.addLifecyclePart(appPreflights)
  apps.useWorkflows(appWorkflows)
  apps.useSignals(appSignals)
  const appModelCalls = new AppModelCalls(apps, { dispatcher: opts.sessionRuntime, callLog: modelCallLog })
  apps.useModelCalls(appModelCalls)
  apps.addLifecyclePart(appModelCalls)
  const deploymentModelCalls = new AppModelCalls({
    record: (authority, idOrSlug) => apps.record(authority, idOrSlug),
    callOperation: (appId, operation, input, caller) => appDeployments.callOperation(appId, { operation, input, caller }),
  }, { dispatcher: opts.sessionRuntime, callLog: modelCallLog })
  apps.addLifecyclePart(deploymentModelCalls)
  void appModelCalls.recover().catch((error) => log.warn('app_model_calls_recover_failed', { error: error instanceof Error ? error.message : String(error) }))
  apps.addLifecyclePart({ activated: async () => {}, removed: (app) => unlinkAppFromSessions(app.id) })
  useAppsForTools({ apps, builder: appBuilder, workflows: appWorkflows, signals: appSignals, modelCalls: appModelCalls, deployments: appDeployments })
  domainEventUnsubscribes.push(
    onAppsChanged((event) => events.broadcast('apps.changed', event)),
    onAppDataChanged((event) => events.broadcast('apps.dataChanged', event)),
    onAppActivity((event) => events.broadcast('apps.activity', event)),
    onAppSignalOccurred((event) => events.broadcast('apps.signalOccurred', event)),
  )
  // The vault: the machine owner's credentials for agents and apps.
  const vaultOnePassword = new OnePasswordConnection()
  // The host's own reads, for "used by" and for the apps a changed item reloads (§7, §8.2).
  const appsOfHost = async () => (await apps.list({ principal: INTERNAL_PRINCIPAL, actor: actorFor(INTERNAL_PRINCIPAL) })).map((app) => ({ id: app.id, name: app.name }))
  const hostVault = new Vault({ onePassword: () => vaultOnePassword, bindings: async () => appVaultBindings(await appsOfHost()) })
  useVault(hostVault)
  registerVaultHandlers(server, { vault: hostVault, onePassword: vaultOnePassword })
  domainEventUnsubscribes.push(
    hostVault.onChange((event) => events.broadcast('vault.changed', event)),
    // A changed item reloads each app that binds it (its run signature changes) and pushes its deployment again (§8.2).
    hostVault.onChange((event) => {
      forgetVaultValues(event.itemIds)
      if (!event.itemIds.length) return
      void appsOfHost().then((list) => appDeployments.secretsChanged(appsBindingItems(list, event.itemIds)))
        .catch((error) => log.warn('vault_change_apps_failed', { error: error instanceof Error ? error.message : String(error) }))
    }),
    watchOnePassword(hostVault, vaultOnePassword),
  )
  setIntegrationGateway(integrationGateway)
  integrationGateway.onToolsChanged((integrationId) => { void events.broadcast('integration.changed', { integrationId, change: 'tools' }) })
  integrationGateway.onFactsChanged((integrationId) => { void events.broadcast('integration.changed', { integrationId, change: 'facts' }) })
  integrationIcons.onChanged((integrationId) => { void events.broadcast('integration.changed', { integrationId, change: 'updated' }) })
  mcpStartup.install(dataDir(), () => { void events.broadcast('integration.changed', { change: 'list' }) })
  cliSkipLog.onChanged((integrationId) => { void events.broadcast('integration.changed', { integrationId, change: 'facts' }) })
  integrationGateway.onConnectNeeded((request) => { void events.broadcast('integration.connectNeeded', request) })
  integrationGateway.onCustomServerNeeded((request) => { void events.broadcast('integration.customServerNeeded', request) })
  const integrationConnectionEvents: IntegrationConnectionEvents = {
    connectionChanged: (personKey, event) => {
      integrationGateway.invalidate(event.integrationId)
      if (event.connection?.status === 'connected') void integrationGateway.warmFor(event.integrationId, personKey)
      void events.publish(personConnections.of(personKey), 'integration.connectionChanged', event)
    },
    authFinished: (personKey, event) => { void events.publish(personConnections.of(personKey), 'host.integrationAuthFinished', event) },
  }
  const integrationConnectionStore = new IntegrationConnectionStore()
  const presentedTokens = apiMode ? new PresentedTokens() : null
  const accountReadsOfServer = new AccountReads({
    origin: () => apiMode ? apiModeConfig().issuer : hostOrganizationsDeps.registration()?.directoryUrl ?? null,
    delegations: () => delegations,
    ownToken: (userId) => presentedTokens?.tokenFor(userId) ?? null,
  })
  useAccountReads(accountReadsOfServer)
  const sharedProjects = new SharedProjects({
    reads: accountReadsOfServer,
    owner: () => {
      const userId = account.accountId()
      return userId ? { userId, organizationIds: account.organizationsOf(userId) } : null
    },
    now: Date.now,
  })
  registerSharedProjectHandlers(server, sharedProjects)
  usePersonSettingsAccount({
    userFor: (personKey) => {
      const id = parseUserKey(personKey)
      const userId = isHostUserKey(personKey) ? account.accountId() : id.kind === 'account' ? id.accountId : null
      if (!userId) return null
      const holdsToken = presentedTokens?.tokenFor(userId) != null || account.person(userId) !== null
      return holdsToken ? userId : null
    },
    reads: accountReadsOfServer,
  })
  const connectionCredentials = new ConnectionCredentials({
    reads: accountReadsOfServer,
    onMcpRemoved: (integrationId, personKey) => integrationOAuth.refreshSchedule.cancel(integrationId, personKey),
  })
  useConnectionCredentials(connectionCredentials)
  const integrationOAuth = new IntegrationOAuth({
    tokenRenewed: (integrationId, personKey) => integrationGateway.tokenRenewed(integrationId, personKey),
    connections: integrationConnectionStore, integrations, credentials: connectionCredentials, clients: hostIntegrationClients, events: integrationConnectionEvents,
    recordRegisteredClient: (integration, clientId) => integrationWrites.recordRegisteredClient(integration, clientId),
  })
  const atlassianCliSetups = new AtlassianCliSetups({
    dataDirectory: dataDir(),
    platform: process.platform,
    arch: process.arch,
    fetch,
    solusVersion: appVersion(),
    host: hostEnvironment(),
    connections: cliConnectionStore({ credentials: connectionCredentials, rows: integrationConnectionStore, integrations, events: integrationConnectionEvents }),
    publish: (personKey, setup) => { void events.publish(personConnections.of(personKey), 'integration.cliSetupChanged', { setup }) },
    needsSignIn: (personKey) => integrations.list(ANY_ORGANIZATION, personKey)
      .some((integration) => integration.auth.kind === 'cli' && integrationConnectionStore.get(integration.id, personKey)?.status === 'needs-sign-in'),
  })
  const integrationConnections = new IntegrationConnections({
    store: integrationConnectionStore, integrations, credentials: connectionCredentials, clients: hostIntegrationClients, oauth: integrationOAuth, events: integrationConnectionEvents,
    cliSetups: atlassianCliSetups,
    firstPartyCredential: async (_client, personKey) => {
      const token = await withUserScope(personKey, () => githubCredentials().accountToken())
      return token ? { token: token.accessToken, label: token.login ?? null } : null
    },
  })
  integrationGateway.useCredentials(integrationConnections)
  const registrySkills = new RegistrySkillCache(join(dataDir(), 'registry-skills'))
  const profileSeat = (target: AgentProfileTarget): Seat => target.kind === 'owner' ? HOST_LOGIN_SEAT : memberSeat(target.userId, target.name)
  const profiles = new AgentProfileManager({
    sourceHomes: hostProfileHomes,
    homeFor: (target, provider) => {
      const seat = profileSeat(target)
      if (provider === 'antigravity') return antigravityProfileFilesHome(seats.homeFor(seat, provider))
      if (memberUsers && seat.kind === 'user') return join(memberUserOf(seat).home, provider === 'claude-code' ? '.claude' : '.codex')
      return seats.homeFor(seat, provider)
    },
    processUserFor: (target) => identityFor(profileSeat(target)).processUser(),
    now: Date.now,
    skills: { list: () => listInstalledSkills(), files: (entry) => registrySkills.files(`${entry.source}@${entry.skillId}`, entry.name) },
    integrations: profileIntegrations({ store: integrations, gateway: integrationGateway, connections: integrationConnections, events }),
    integrationOwnerFor: (target) => target.kind === 'member'
      ? { organizationId: target.organizationId, ownerKey: target.userId }
      : { organizationId: cloudOrganizationId() ?? LOCAL_ORGANIZATION_ID, ownerKey: hostUserKey() },
    account: {
      reads: accountReadsOfServer,
      userFor: (target) => target.kind === 'member' ? target.userId : account.accountId(),
      reconcile: (owner, cloudConnections) => integrationConnections.reconcile(owner, cloudConnections).then(() => undefined),
    },
  })
  registerSeatHandlers(server, { seats, connector: seatConnector, profiles, agentAuth, providerInstancesChanged: broadcastProviderInstancesChanged })
  const memberProfileTarget = (userId: string): AgentProfileTarget | null => {
    const organizationId = account.organizationsOf(userId)[0]
    return organizationId ? { kind: 'member', userId, organizationId } : null
  }
  const integrationCatalog = new IntegrationCatalog()
  const integrationProfile = {
    saved: async (principal: Principal, integration: Integration) => {
      const target = profileTargetFor(principal)
      if (target) await profiles.integrationSaved(target, integration).catch((error) => log.warn('agent_profile_publish_failed', { error: error instanceof Error ? error.message : String(error) }))
    },
    removing: async (principal: Principal, integration: Integration) => {
      const target = profileTargetFor(principal)
      if (target) await profiles.integrationRemoving(target, integration)
    },
  }
  const integrationWrites = new IntegrationWrites({ store: integrations, events, profile: integrationProfile, gateway: integrationGateway, connections: integrationConnections, oauth: integrationOAuth })
  installProjectServers({ store: integrations, writes: integrationWrites })
  installConnectIntegrationTool({
    catalog: integrationCatalog,
    create: (principal, owner, request) => integrationWrites.addServer(principal, owner, request),
  })
  installMcpServerTools({ store: integrations, writes: integrationWrites, askToConnect: (integration, sessionId) => reportIntegrationConnection(integration, sessionId) })
  const localMcpServers = new LocalMcpServers({
    integrations: () => integrations.listAnyOwner(ANY_ORGANIZATION),
    gateway: integrationGateway,
    factsChanged: (integrationId) => { void events.broadcast('integration.changed', { integrationId, change: 'facts' }) },
  })
  const foundServers = new FoundServers({
    store: integrations,
    writes: integrationWrites,
    connections: integrationConnections,
    codexLayers: codexBackend ? async (cwd) => (await getCodexAppServerClient().request('config/read', { includeLayers: true, cwd })).layers ?? [] : undefined,
    local: localMcpServers,
    configWrites: new ConfigWrites({
      codexWrite: codexBackend ? async (keyPath, value, filePath) => { await getCodexAppServerClient().request('config/value/write', { keyPath, value, mergeStrategy: 'replace', filePath }) } : undefined,
    }),
  })
  installAddMcpServerTool({
    found: foundServers,
    start: (integrationId, starter) => integrationGateway.startProcess(integrationId, starter),
    askToConnect: (integration, sessionId) => reportIntegrationConnection(integration, sessionId, { added: true }),
  })
  registerPresenceHandlers(server, { presence, onHostChanged: (clientId) => publishHostPresence(presence.organizationOf(clientId)), onSessionChanged: publishSessionPresence })
  const guides = new ReviewGuideJobs((event) => publishGuideStatus(events, event), { pr: prGuideSource, local: localGuideSource })
  registerReviewHandlers(server, opts.sessionRuntime, events, guides)
  registerAutomationHandlers(server)
  connectAutomationTargets(opts.sessionRuntime)
  setAutomationBackgroundSessionDispatcher(({ automationId, automationName, runId, ...o }) => opts.sessionRuntime.dispatch.startUnattendedSession({ ...o, startedBy: { kind: 'automation', automationId, runId }, automationName }))
  setAutomationStandingReader(() => hostOrganizations.fresh())
  setAutomationWorktreeCreator((prompt, cwd, abortSignal, preferences, organizationId, skipModelNaming) => (
    skipModelNaming
      ? opts.sessionRuntime.checkouts.create(cwd, undefined, { signal: abortSignal, naming: preferences.worktreeBranchNaming })
      : opts.sessionRuntime.checkouts.createNamed(cwd, prompt, opts.sessionRuntime, abortSignal, preferences, organizationId)
  ))
  setSessionOrchestration(orchestrator)
  const introducedHosts = new IntroducedHosts(fetch, Date.now, {
    name: hostDisplayName,
    urls: async () => (await advertisedRoutes(host, actualPort)).map((route) => route.url),
    issueToken: issueSessionToken,
    revokeDevice,
    identityKey: () => hostIdentity().publicKey(),
  })
  const localClient = new LocalClientDoor({
    hostId: () => registrar.current()?.hostId ?? null,
    needsRegistration: () => !apiMode && registrar.needsRegistration(),
    register: async (request) => { await registrar.register(request) },
    verify: (token) => verifyHostAccessToken(token),
    delegations: () => apiMode ? null : delegations,
  })
  const accountReach = (actor: ReachActor): AccountReach | null => {
    const held = delegations
    if (apiMode || !held) return null
    return {
      hosts: async () => {
        const cloud = await accountReadsOfServer.cloud(actor.userId, actor.organizationId)
        if ('refused' in cloud) return null
        const directory = await cloud.getHostDirectory()
        return directory.kind === 'ok' ? directory.value.hosts : null
      },
      accessToken: async (hostId) => {
        try {
          return await held.accessToken(actor.userId, actor.organizationId, { kind: 'host', hostId })
        } catch (error) {
          log.info('host_reach_token_unavailable', { hostId, error: error instanceof Error ? error.message : String(error) })
          return null
        }
      },
    }
  }
  const ownerReach = (): ReachRequest => {
    const owner = account.accountId()
    return { account: owner ? { userId: owner, organizationId: null } : null, isOwner: true }
  }
  const reachOf = (principal: Principal): ReachRequest | null => reachOfPrincipal(principal, ownerReach)
  const reachingPrincipal = (caller: ReachCaller): Principal | null => {
    if ('principal' in caller) return caller.principal
    const actor = opts.sessionRuntime.activeRunRequests.get(caller.sessionId)?.actor
    return actor?.user ? actor.principal : null
  }
  const hostPairings = new HostPairings(hostDisplayName, fetch, Date.now, undefined,
    (hostId) => introducedHosts.credential(hostId))
  const pairApprovals = new PairApprovals()
  domainEventUnsubscribes.push(registerPairApprovalHandlers(server, pairApprovals, { broadcast: (topic, payload) => events.broadcast(topic, payload) }))
  setHostPairingTools(hostPairings)
  setCloudMachineTools({
    reads: accountReadsOfServer,
    people: () => apiMode ? [] : account.everyone(),
    owner: () => account.accountId(),
    ssh,
    accountOrigin: () => hostOrganizationsDeps.registration()?.directoryUrl ?? null,
  })
  const remoteHosts = new RemoteHosts(accountReach, introducedHosts, () => lanDiscovery.discoverServers(), forwardedHosts, fetch, hostPairings, readHostList)
  const hostIntroductionsAllowed = () => introducedHosts.automatic && !hostPolicies().capabilityDenial('remoteAccess', 'host introductions')
  const mesh = hostMesh({
    self: () => ({
      hostId: getHostId(),
      label: hostDisplayName(),
      api: {
        hostIntroductionsList: async () => introducedHosts.list(),
        hostIntroductionIssue: (forHost) => introducedHosts.issue(forHost),
        hostIntroductionAccept: async ({ introduction, grantedDeviceId }) => {
          await introducedHosts.accept(introduction, grantedDeviceId)
          remoteHosts.disconnect(introduction.hostId)
          return { ok: true as const }
        },
      },
    }),
    targets: async () => {
      const targets = await remoteHosts.list({ account: null, isOwner: true })
      return 'error' in targets ? [] : targets
    },
    connect: (target) => remoteHosts.connect(target),
  })
  const meshHosts = () => { if (hostIntroductionsAllowed()) mesh.run() }
  registerHostPairingHandlers(server, hostPairings, remoteHosts, meshHosts)
  registerSessionLineageHandlers(server, opts.sessionRuntime, remoteHosts, reachOf)
  const continuationReach = (actor: Actor): ReachRequest => reachOf(actor.principal) ?? { account: null, isOwner: false }
  const sessionContinuations = new SessionContinuations({
    activity: (sessionId) => continuationActivity(opts.sessionRuntime, sessionId),
    checkpoint: (sessionId) => sessionArchive.checkpoint(sessionId),
    repository: (sessionId) => readSessionStorage(sessionId),
    bundles: sessionBundleTransfers,
    connect: (actor, targetHostId) => remoteHosts.connectTo(continuationReach(actor), targetHostId),
    runInput: async (sessionId) => (await opts.sessionRuntime.dispatch.unattendedRunInput(sessionId)).input,
    markNewerCopy: (sessionId, hostId) => opts.sessionRuntime.sessionSync?.markNewerCopy(sessionId, hostId),
    publish: (sessionId, continuation) => opts.sessionRuntime.publish(sessionId, { type: 'session_continuation', continuation }),
  })
  const continuationTargetsFor = async (sessionId: string, actor: Actor) => continuationTargets(
    remoteHosts, continuationReach(actor),
    opts.sessionRuntime.activeSessions.get(sessionId)?.backendId ?? (await opts.sessionRuntime.history.sessionInfoOrRecord(sessionId))?.provider ?? null,
  )
  opts.sessionRuntime.useSessionContinuations(sessionContinuations)
  registerSessionContinuationHandlers(server, sessionContinuations, continuationTargetsFor, (sessionId) => sessionArchive.stayingChangedFiles(sessionId))
  setContinueOnHostTool({ continuations: sessionContinuations, targets: continuationTargetsFor, actorOfSession: (sessionId) => opts.sessionRuntime.actorOfSession(sessionId) ?? HOST_ACTOR })
  domainEventUnsubscribes.push(onHostRecordRemoved(({ listing }) => remoteHosts.disconnect(listing.hostId)))
  setRemoteHosts(remoteHosts)
  const discoverNearby = () => discoverNearbyServers({ discoverLan: () => lanDiscovery.discoverServers(), boundPort: actualPort })
  setHostDiscovery(discoverNearby)
  registerIntegrationHandlers(server, {
    store: integrations,
    catalog: integrationCatalog,
    gateway: integrationGateway,
    events,
    connectionStore: integrationConnectionStore,
    connections: integrationConnections,
    oauth: integrationOAuth,
    getServerInfo: () => ({ host, port: actualPort }),
    writes: integrationWrites,
    found: foundServers,
    remote: { hosts: remoteHosts, reachOf },
    hostLabel: hostDisplayName,
    local: localMcpServers,
    cliSetups: atlassianCliSetups,
  })
  setSessionController({
    currentMessage: (sessionId) => {
      const message = opts.sessionRuntime.turnLog.get(sessionId)?.findLast((event) => event.type === 'user_message')
      const id = message && opts.sessionRuntime.eventCursor(message)
      return message && id ? { message, id } : undefined
    },
    fork: {
      runtime: opts.sessionRuntime,
      readsFor: (principal) => sessionReadsFor(server, { clientId: 'agent-tool', principal }),
      announce: announceFork,
    },
    providerUsage: {
      usage: opts.sessionRuntime.usageLimits,
      held: opts.sessionRuntime.rateLimitPark.rateLimits,
      providerOf: (sessionId) => opts.sessionRuntime.activeSessions.get(sessionId)?.backendId,
      actorOf: (sessionId) => opts.sessionRuntime.actorOfSession(sessionId),
    },
    permissionModeFor: (sessionId) => opts.sessionRuntime.activeSessions.get(sessionId)?.runInput?.permissionMode ?? opts.sessionRuntime.sessionPermissionModes.get(sessionId),
    projectIdFor: (sessionId) => opts.sessionRuntime.sessionFolders.projectIdOf(sessionId),
    reachRequestFor: (caller): ReachRequest | null => {
      const principal = reachingPrincipal(caller)
      return principal ? reachOf(principal) : ownerReach()
    },
    organizationApisFor: (caller) => {
      const held = delegations
      return held ? organizationApisOf(reachingPrincipal(caller), account.everyone(), account.accountId(), (userId, organizationId) => held.apiClient(userId, organizationId)) : []
    },
    refreshAgentTargets: async () => {
      const caller = { clientId: 'internal', principal: requireToolPrincipal() }
      const status = await server.handle('modelProfilesRefresh', [], caller)
      if (status.error) throw new Error(status.error)
      const projects = await server.handle('listFolders', [], caller)
      return projects.map(({ folderName, path }) => ({ name: folderName, path }))
    },
    listAgentTargets: async () => Promise.all(
      opts.sessionRuntime
        .getBackendIds()
        .map((id) => opts.sessionRuntime.getMetadataFor(id))
        .filter((metadata): metadata is AgentMetadata => metadata !== undefined)
        .map(async (metadata) => agentTargetFromMetadata(await enrichAgentMetadata(metadata, opts.sessionRuntime, seats))),
    ),
    getSessionInfo: (sessionId) => opts.sessionRuntime.history.sessionInfoOrRecord(sessionId),
    loadSessionTail: (provider, sessionId, projectPath, limit) => opts.sessionRuntime.history.loadSession(provider, sessionId, projectPath, limit),
    liveStatus: (sessionId) => opts.sessionRuntime.statuses.liveSessionStatus(sessionId),
    executedModel: (sessionId) => orchestrator.executedModelOf(sessionId),
    pendingInputEvents: (sessionId) => opts.sessionRuntime.inputRequests.pendingInputEventsForSession(sessionId),
    answerPendingQuestion: (sessionId, questionId, answers, agent) =>
      opts.sessionRuntime.inputRequests.respondToQuestion(sessionId, questionId, answers, toolCallActor() ?? HOST_ACTOR, agent),
    loadPlanContent: (provider, sessionId, projectPath, planToolUseId) =>
      opts.sessionRuntime.history.loadPlanContent(provider, sessionId, projectPath, planToolUseId),
    listPlans: (actor, provider, projectPath, allProjects) => opts.sessionRuntime.history.listPlans(actor, provider, projectPath, allProjects),
    invalidatePlanCaches: (sessionId) => opts.sessionRuntime.history.invalidatePlanCaches(sessionId),
    renameSession: (callerSessionId, sessionId, title) => {
      const actor = opts.sessionRuntime.actorOfSession(callerSessionId) ?? HOST_ACTOR
      return renameSession(opts.sessionRuntime, events, {
        sessionId, title, source: 'manual', publishEvent: true, actor, scope: recordScopeOf(actor.principal), via: { sessionId: callerSessionId },
      })
    },
    sessionQueue: (sessionId) => opts.sessionRuntime.scheduler.queueSnapshot(sessionId),
    changeSessionQueue: (callerSessionId, sessionId, mutation) =>
      opts.sessionRuntime.scheduler.changeSessionQueue(sessionId, mutation, opts.sessionRuntime.actorOfSession(callerSessionId) ?? HOST_ACTOR),
    awaitBackgroundTasks: (sessionId, taskIds, waiting, needsUserAction) => {
      const session = opts.sessionRuntime.activeSessions.get(sessionId)
      return session ? opts.sessionRuntime.backgroundTasks.markAwaited(sessionId, session.agentSessionId, taskIds, waiting, opts.sessionRuntime.backendFor(session.backendId), needsUserAction) : null
    },
  })
  server.register('decideSessionPlan', async (args, ctx) => {
    const [sessionCtx, targetSessionId, decision, comment] = args
    await assertRpcAccess('stopSession', ctx.principal, [targetSessionId], shares)
    opts.sessionRuntime.assertDecidesPlan(sessionCtx.session.sessionId, targetSessionId, ctx.actor)
    return orchestrator.decidePlan(sessionCtx.session.sessionId, targetSessionId, decision === 'approve' ? 'approve' : 'request_changes', ctx.actor, comment)
  })
  server.register('stopSession', async (args, ctx) => {
    const [sessionId] = args
    if (!sessionId.trim()) throw new Error('stopSession requires a session id')
    await stopSessionPullRequestWatches(sessionId)
    return opts.sessionRuntime.stopSession(sessionId, ctx.actor)
  })
  server.register('stopSessionTurn', async ([sessionId, expectedTurnId], ctx) => {
    if (expectedTurnId === undefined) return opts.sessionRuntime.stopTarget(sessionId)
    if (!z.string().min(1).safeParse(expectedTurnId).success) return null
    if (!opts.sessionRuntime.stopSession(sessionId, ctx.actor, undefined, expectedTurnId)) return null
    await stopSessionPullRequestWatches(sessionId)
    return expectedTurnId
  })
  server.register('stopBackgroundTasks', async (args) => {
    const [sessionId] = args
    if (!sessionId.trim()) throw new Error('stopBackgroundTasks requires a session id')
    return opts.sessionRuntime.stopBackgroundTasks(sessionId)
  })
  server.register('continueSetupLocally', async (args) => {
    const [sessionId] = args
    if (!sessionId.trim()) throw new Error('continueSetupLocally requires a session id')
    return opts.sessionRuntime.launcher.continueSetupLocally(sessionId)
  })
  startMetricsRollover(() => getServerSettings().metricsRetentionDays)
  let insightPull: InsightPull | null = null
  registerObservabilityHandlers(server, { sessionRuntime: opts.sessionRuntime, insightPull: () => insightPull })
  registerProjectConfigHandlers(server)
  const historyPrewarm = new HistoryPrewarm(opts.sessionRuntime)
  registerSessionDirectoryHandler(server, historyPrewarm)
  const sessionShell = new SessionShell({
    reads: sessionShellReads(server),
    publish: (clientId, changes) => { void events.publish(clientId, 'sessionShell.changed', changes) },
    hostFolders: listFolders,
    sessionsStartedBy: async (automationId) => (await listRuns(HOST_ACTOR, automationId)).flatMap(run => run.sessionId && !run.targetProvider ? [run.sessionId] : []),
    sessionsLastActiveBetween: sessionIdsLastActiveBetween,
  })
  const sessionShellIdleCheck = setInterval(() => { void sessionShell.checkIdleSessions() }, 60 * 60_000)
  sessionShellIdleCheck.unref?.()
  sessionShell.attentionChanged(opts.sessionRuntime.attention.list())
  domainEventUnsubscribes.push(
    events.observe((event) => sessionShell.observe(event)),
    onSessionRecordChanged((record) => sessionShell.sessionChanged(record.sessionId)),
    onSessionRecordDeleted((sessionId) => sessionShell.sessionChanged(sessionId)),
    onSessionViewChanged((change) => sessionShell.sessionChanged(change.sessionId)),
    onSessionReadStateChanged((change) => sessionShell.sessionChanged(change.sessionId)),
    onPinnedSessionChanged((change) => sessionShell.sessionChanged(change.sessionId)),
    () => clearInterval(sessionShellIdleCheck),
  )
  const terminals = registerTerminalHandler(server)
  registerSessionShellHandler(server, sessionShell, historyPrewarm)
  opts.sessionRuntime.on('session-status', (event: HostEventMap['session.statusChanged']) => {
    if (event.status === 'completed' || event.status === 'failed' || event.status === 'interrupted') historyPrewarm.afterTurn(event.sessionId)
  })
  registerProjectHandlers(server, opts.sessionRuntime.sessionFolders, opts.sessionRuntime.taskFolders)
  registerTasksHandlers(server, { resources: shares })
  registerOutboxHandlers(server)
  registerTaskOutboxApplier()
  registerWorkOutboxApplier(shares)
  registerAtlassianHandlers(server)
  registerKeyConnectionHandlers(server)
  setAtlassianOAuthCompletedListener((event) => events.broadcast('atlassian.oauthCompleted', event))
  setConnectionConnectNeededListener((request) => events.broadcast('connection.connectNeeded', request))
  const personalRequests = new PersonalRequests(personConnections, {
    sourceClientIdOf: (id) => opts.sessionRuntime.activeRunRequests.get(id)?.sourceClientId,
    actorOf: (id) => opts.sessionRuntime.actorOfSession(id),
  }, (clientId, event, payload, answer, timeoutMs) => ws.request(clientId, event, payload, answer, timeoutMs))
  setConfigToolHost({
    hostConfigChanged: (snapshot) => publishHostConfig(snapshot),
    projectsBaseDirectoryChanged: () => { void events.broadcast('host.projectsBaseDirectoryChanged', {}) },
    deviceManager: {
      settings: () => devices.manager.settings(),
      configure: (request) => configureDevices(devices, request),
      saveSshHosts: (hosts) => devices.manager.saveSshHosts(hosts),
    },
    personal: (sessionId, request) => personalRequests.send(sessionId, request),
  })
  registerProviderHandlers(server, {
    checkouts: opts.sessionRuntime.checkouts,
    dispatcher: opts.sessionRuntime,
    events,
    isWorktreeInUse: (path) => opts.sessionRuntime.sessionCheckouts.listGitContexts().some((context) => context.worktreePath === path),
    isSessionBusy: isBusyForPullRequestSettlement,
    prSync,
    guides,
    resources: shares,
  })
  registerPrArtifactHandlers(server, { resources: shares })
  installPullRequestToolHost({
    resources: shares,
    prSync,
    isSessionBusy: isBusyForPullRequestSettlement,
  })
  installPullRequestGuideToolHost({
    guides,
    dispatcher: opts.sessionRuntime,
    servesExecution: () => server.servesExecution(),
    projectOf: (sessionId) => {
      const run = opts.sessionRuntime.activeSessions.get(sessionId)?.runInput
      return run ? projectScopeOf(run) : undefined
    },
  })
  registerChecksHandlers(server)
  const clientsForSeat = (seat: Seat): string[] =>
    [...ws.sessions.values()].filter((session) => seatKey(seatFor(actorFor(session.principal))) === seatKey(seat)).map((session) => session.clientId)
  const usageWatches = registerUsageHandlers(server, {
    sessionRuntime: opts.sessionRuntime,
    events,
    seats,
    providerInstances: privateProviderInstances(),
    clientsForSeat,
  })
  onUsageProviderInstancesChanged = usageWatches.providerInstancesChanged
  const serverRegistry = initRunningServers((clientIds, servers, error) => { void events.publish(clientIds, 'runningServers.changed', { servers, error }) }, withHostScope)
  const serverTunnels = registerRunningServerHandlers(server, serverRegistry, (port) => port === actualPort || port === tunnelPort)
  let previewTunnelEnabled = getHostConfig().config.previewTunnelEnabled
  let worktreeCleanupUnavailable = getHostConfig().worktreeCleanupUnavailable
  let publicAddress = getHostConfig().config.publicAddress
  function publishHostConfig(snapshot: ReturnType<typeof getHostConfig>): void {
    previewTunnelEnabled = snapshot.config.previewTunnelEnabled
    worktreeCleanupUnavailable = snapshot.worktreeCleanupUnavailable
    serverTunnels.applyPolicy()
    events.broadcast('config.changed', snapshot)
    if (snapshot.config.publicAddress === publicAddress) return
    publicAddress = snapshot.config.publicAddress
    followHostAddress()
  }
  localMcpServers.follow(serverRegistry)
  const resourceTelemetry = new ResourceTelemetry({
    resolvePath: resolveResourceMonitorPath,
    createMonitor: (options) => new ResourceMonitor(options),
    publish: (clientIds, event) => { events.publish(clientIds, 'host.telemetry', event) },
    rootPid: process.pid,
    now: Date.now,
  })
  const hostLoad = new HostLoadWatch({ publish: (clientIds, load) => { events.publish(clientIds, 'host.loadChanged', load) } })
  const uptime = new HostUptime(join(dataDir(), 'host-uptime.json'))
  const processDiagnostics = new ProcessDiagnostics(hostCpuProfiler)
  registerHostResourceHandlers(server, { uptime, reader: new HostResourceReader(), telemetry: resourceTelemetry, load: hostLoad, diagnostics: processDiagnostics })
  registerSkillsHandlers(server, { sessionRuntime: opts.sessionRuntime, seats, events })
  registerPinnedSessionsHandlers(server)
  domainEventUnsubscribes.push(registerHostListHandlers(server, { broadcast: (topic, payload) => events.broadcast(topic, payload) }))
  const sessionReads = registerSessionReadStateHandlers(server)
  domainEventUnsubscribes.push(() => sessionReads.dispose())
  registerPersonHistoryHandlers(server, () => LOCAL_ORGANIZATION_ID)
  phaseDone('domain_handlers_registered')
  let serviceRuns: ServiceRuns | null = null
  let runHost: RunHost | null = null
  let personRuns: PersonRuns | undefined
  const updatesAllowed = () => hostPolicies().hostSetting('updates')?.value.mode !== 'off'
  const supervisor = opts.updateSupervisor
  function publishProviderUpdateStatus(status: UpdateStatusService['status']): void {
    const recipients = new Map<string | null, string[]>()
    const people = new Set<string>()
    for (const clientId of clientEvents.routableClientIds()) {
      const principal = principalOf(clientId)
      if (!principal) continue
      const actor = actorFor(principal)
      const person = ownerKeyOf(actor)
      if (person) {
        people.add(person)
        if (!antigravityOverrides.has(person)) antigravityOverrides.set(person, antigravityBinaryOverride(actor))
      }
      const path = person ? antigravityOverrides.get(person) ?? null : null
      const group = recipients.get(path)
      if (group) group.push(clientId)
      else recipients.set(path, [clientId])
    }
    for (const person of antigravityOverrides.keys()) if (!people.has(person)) antigravityOverrides.delete(person)
    for (const [path, clients] of recipients) void events.publish(clients, 'host.updateStatusChanged', providerUpdateStatusFor(status, path))
  }
  const hostUpdates = new UpdateStatusService({
    currentVersion: packageJson.version,
    install: hasManagedCompute() ? 'cloud' : detectInstallKind(),
    latest: () => fetchLatestRelease(packageJson.version, supervisor?.support.supported ? serverArchiveName(process.platform, process.arch) : undefined),
    stageServer: (version) => supervisor?.send({ type: 'solus:stage-update', version }),
    activateCodex: codexBackend instanceof CodexBackend ? (update) => codexBackend.activateRelease(update) : undefined,
    automaticUpdates: () => getServerSettings().hostConfig.agentAutoUpdates,
    canCheck: updatesAllowed,
    assertInstallAllowed: assertUpdatesAllowed,
    publish: publishProviderUpdateStatus,
  })
  let activeSetupSteps = 0
  server.setUpdateTrial(supervisor?.support.operation?.phase === 'restarting')
  const remoteUpdates = new RemoteUpdateService({
    status: () => hostUpdates.status,
    refresh: async () => { await hostUpdates.refreshServer(); assertUpdatesAllowed() },
    publish: (support) => hostUpdates.setServerUpdate(support),
    blockNewTurns: (blocked) => { opts.sessionRuntime.setUpdatePending(blocked); setAutomationUpdatesPaused(blocked) },
    hasWork: () => hostUpdates.isUpdatingAgents || activeSetupSteps > 0 || !!runHost?.hasOpenRuns() || hasAutomationWork() || opts.sessionRuntime.hasWorkForUpdate(),
    send: (message) => { if (!supervisor) throw new Error('No update supervisor.'); supervisor.send(message) },
  }, supervisor?.support ?? { supported: false, reason: 'Start a supported installation through solus start or solus-server to enable remote updates.', operation: null })
  let isStoppingForUpdate = false
  const stopSupervisor = supervisor?.subscribe((message) => {
    if (message.type === 'solus:update-status') {
      server.setUpdateTrial(message.support.operation?.phase === 'restarting')
      remoteUpdates.apply(message.support)
    }
    if (message.type === 'solus:stop-for-update' && remoteUpdates.canStop(message.operationId)) {
      isStoppingForUpdate = true
      supervisor.shutdown()
    }
  })
  phaseDone('update_services_ready')
  await interruptOwnSessionExecutions(Date.now())
  const interruptedSessions = await interruptSweep
  orchestrator.recover()
  void orchestrator.resumeRemote(async (senderSessionId, hostId) => {
    const host = await connectRemoteHost(hostId, senderSessionId ? { sessionId: senderSessionId } : null)
    return 'error' in host ? null : host
  })
  if (interruptedSessions) orchestrator.reportChildrenInterruptedByRestart(interruptedSessions)
  void Promise.all([failInterruptedCalls(Date.now()), failInterruptedBuilds()])
    .catch((err) => log.warn('app_calls_recovery_failed', { error: err instanceof Error ? err.message : String(err) }))
    .then(() => {
      if (isShuttingDown) return
      appSchedules.start()
      appWorkflows.start()
    })
  function assertUpdatesAllowed(): void {
    const rule = hostPolicies().hostSetting('updates')
    if (rule?.value.mode === 'off') throw new PolicyRefusedError('UPDATES_MANAGED', `${rule.source.document.organization.name} manages Solus updates.`)
  }
  server.register('hostInstallUpdate', async (_args, ctx) => { assertUpdatesAllowed(); await remoteUpdates.install(); return providerUpdateStatusFor(structuredClone(hostUpdates.status), antigravityBinaryOverride(ctx.actor)) })
  server.register('hostCancelUpdate', (_args, ctx) => { remoteUpdates.cancel(); return providerUpdateStatusFor(structuredClone(hostUpdates.status), antigravityBinaryOverride(ctx.actor)) })
  server.register('hostUpdateStatus', (_args, ctx) => providerUpdateStatusFor(structuredClone(hostUpdates.status), antigravityBinaryOverride(ctx.actor)))
  server.register('hostCheckForUpdates', async (_args, ctx) => { assertUpdatesAllowed(); return providerUpdateStatusFor(await hostUpdates.check(), antigravityBinaryOverride(ctx.actor)) })
  const modelProfiles = new ModelProfilesService({
    cachePath: join(solusDir(), 'model-profiles.json'),
    download: downloadModelProfiles,
    publish: (status) => { events.broadcast('host.modelProfilesChanged', status) },
    onProfilesChanged: () => { void hostUpdates.refreshProviders() },
  })
  for (const id of opts.sessionRuntime.getBackendIds()) {
    opts.sessionRuntime.backendFor(id).on('models-reported', () => { events.broadcast('host.modelProfilesChanged', modelProfiles.status) })
  }
  server.register('modelProfilesStatus', () => modelProfiles.status)
  const reportingBackends = () => opts.sessionRuntime.getBackendIds().map((id) => opts.sessionRuntime.backendFor(id))
  server.register('modelProfilesRefresh', async (_args, ctx) => {
    const refreshed = ctx.principal.kind === 'guest' ? null : refreshSeatModels(reportingBackends(), seats, seatFor(ctx.actor))
    const [status] = await Promise.all([modelProfiles.refresh(), refreshed])
    return { ...status, agentCatalogRefreshed: true }
  })
  server.register('modelProfilesCheck', () => modelProfiles.checkIfStale())
  modelProfiles.start()
  const modelPrices = new ModelPricesService({ cachePath: join(solusDir(), 'model-prices.json'), download: downloadLiteLlmPrices })
  const setup = registerSetupHandlers(server, { events, checkouts: opts.sessionRuntime.checkouts,
    agents: hostUpdates.agents,
    assertNewWorkAllowed: () => opts.sessionRuntime.assertNewWorkAllowed(),
    onActiveStepsChanged: (count) => { activeSetupSteps = count },
    seats,
  })
  setProjectToolHost({
    create: (request, caller) => server.handle('setupCreateProject', [request], caller),
    adopt: (sessionId, path, addToProject) => {
      return opts.sessionRuntime.sessionFolders.adoptCreated(sessionId, path, addToProject, opts.sessionRuntime.actorOfSession(sessionId) ?? HOST_ACTOR)
    },
    rpc: {
      listFolders: (args, caller) => server.handle('listFolders', args, caller),
      projectConfigLoad: (args, caller) => server.handle('projectConfigLoad', args, caller),
      projectConfigSave: (args, caller) => server.handle('projectConfigSave', args, caller),
      untrackProject: (args, caller) => server.handle('untrackProject', args, caller),
      projectList: (args, caller) => server.handle('projectList', args, caller),
      projectSave: (args, caller) => server.handle('projectSave', args, caller),
      projectMemberFolders: (args, caller) => server.handle('projectMemberFolders', args, caller),
      projectScanFolder: (args, caller) => server.handle('projectScanFolder', args, caller),
      sharedProjectDirectory: (args, caller) => server.handle('sharedProjectDirectory', args, caller),
      sharedProjectCreate: (args, caller) => server.handle('sharedProjectCreate', args, caller),
      sharedProjectUpdate: (args, caller) => server.handle('sharedProjectUpdate', args, caller),
      sharedProjectDelete: (args, caller) => server.handle('sharedProjectDelete', args, caller),
      projectSetUp: (args, caller) => server.handle('projectSetUp', args, caller),
      personalSettingsGet: (args, caller) => server.handle('personalSettingsGet', args, caller),
      shareGet: (args, caller) => server.handle('shareGet', args, caller),
      shareSet: (args, caller) => server.handle('shareSet', args, caller),
      shareSetLink: (args, caller) => server.handle('shareSetLink', args, caller),
      shareLinkOrigin: (args, caller) => server.handle('shareLinkOrigin', args, caller),
      hostSelfTest: (args, caller) => server.handle('hostSelfTest', args, caller),
      hostResources: (args, caller) => server.handle('hostResources', args, caller),
      hostDiagnostics: (args, caller) => server.handle('hostDiagnostics', args, caller),
      hostCpuProfile: (args, caller) => server.handle('hostCpuProfile', args, caller),
      serverGetCapabilities: (args, caller) => server.handle('serverGetCapabilities', args, caller),
      environmentNameSet: (args, caller) => server.handle('environmentNameSet', args, caller),
    },
  })
  opts.sessionRuntime.launcher.prepareDispatchCheckout = setup.prepareDispatchCheckout
  const projectCheckouts = new ProjectCheckouts(async (organizationId, sharedProjectId, repository) => {
    await sharedProjects.addRepository(sharedProjects.hostReader(organizationId), sharedProjectId, repository)
  })
  const settleCheckouts = () => {
    projectCheckouts.settle().catch((error) => log.warn('project_checkouts_settle_failed', { error: String(error) }))
  }
  const settleTimer = setInterval(settleCheckouts, SHARED_PROJECTS_MAX_AGE_MS)
  settleTimer.unref?.()
  domainEventUnsubscribes.push(() => clearInterval(settleTimer))
  const keptFolders = new KeptFolders({ sharedProjects, settle: settleCheckouts })
  opts.sessionRuntime.keptFolders = keptFolders
  registerProjectSetupHandlers(server, setup.prepareDispatchCheckout, keptFolders)
  registerProjectFolderHandlers(server, keptFolders)
  domainEventUnsubscribes.push(onProjectsChanged(settleCheckouts), onFoldersChanged(settleCheckouts))
  projectCheckouts.start().catch((error) => log.warn('project_checkouts_start_failed', { error: String(error) }))
  opts.sessionRuntime.useSessionSync(new SessionSync(opts.sessionRuntime, {
    repositories: sessionRepositories,
    providerInstalled: async (provider) => {
      const binary = AGENT_BIN[provider]
      return binary ? !!findOnPath(binary, await warmCliPath()) : false
    },
    // eslint-disable-next-line complexity
    fetchBundle: async (request) => {
      const { sessionId, sourceHostId, actor } = request
      const principal = actor.principal
      const reach: ReachRequest = reachOf(principal) ?? { account: null, isOwner: false }
      const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
      const account = insightsAccountOf(actor)
      const decision = sessionCloudSyncDecision(record?.organizationId ?? (principal.kind === 'org-member' ? principal.organizationId : 'local'), account?.id.kind === 'account' ? { accountId: account.id.accountId } : null)
      const storage = readSessionStorage(sessionId)
      const localPath = storage ? sessionRepositories.named(storage.repository).path : null
      const readAccess: SessionReadAccess | undefined = opts.sessionReadAccess ?? (sessionRemoteAccess ? async (readSessionId, readActor) => {
        const person = insightsAccountOf(readActor)
        if (person?.id.kind !== 'account') return null
        const localRecord = await getSessionRecord(ANY_ORGANIZATION, readSessionId)
        const answer = await sessionRemoteAccess!.remote(readSessionId, sessionCloudIdentity(localRecord, person.id.accountId), 'read')
        return answer.status === 'ready' ? answer.remote : null
      } : undefined)
      const codeUrl: SessionCodeReadUrl = async (code, readActor) => {
        const person = insightsAccountOf(readActor)
        if (!sessionRemoteAccess || person?.id.kind !== 'account') return null
        const localRecord = await getSessionRecord(ANY_ORGANIZATION, code.sessionId)
        const answer = await sessionRemoteAccess.codeUrl({ ...code, access: 'read' }, sessionCloudIdentity(localRecord, person.id.accountId))
        return answer.status === 'ready' ? answer.url : null
      }
      return chooseSessionRepositorySource(decision.allowed && readAccess
        ? cloudRequest => fetchSessionArtifacts(readAccess, codeUrl, localPath, { ...cloudRequest, have: sessionPusher?.refusedHead(sessionId) ? null : cloudRequest.have }) : null,
      async (hostRequest) => {
        if (!sourceHostId && !decision.allowed && decision.reason === 'person-not-signed-in') throw new SessionSyncError('not-signed-in', 'Sign in or connect to the last run host.')
        if (!sourceHostId) throw new SessionSyncError('no-repository', 'No session repository is available.')
        try { return await fetchSessionBundle(remoteHosts, reach, hostRequest) }
        catch (error) {
          if (error instanceof SessionSyncError && error.reason === 'source-offline' && decision.allowed) {
            throw new SessionSyncError('source-offline', `${sourceHostId} is offline and the cloud copy is behind the requested head.`)
          }
          throw error
        }
      }, request)
    },
    sessionNewerCopy: async (sourceHostId, sessionId, actor) => {
      const target = await remoteHosts.find(reachOf(actor.principal) ?? { account: null, isOwner: false }, sourceHostId)
      if ('error' in target) return
      const remote = remoteHosts.connect(target)
      if ('error' in remote) return
      await remote.call('session newer copy', () => remote.api.sessionNewerCopy({ sessionId, hostId: getHostId() }))
    },
    prepareCheckout: setup.prepareDispatchCheckout,
    claimSession: async (sessionId, principal, { isFromCloud, sharesWithOrganization }) => {
      await shares.claimSession(sessionId, principal, { shareWithOrganization: false })
      if (sharesWithOrganization) await shares.shareWithOrganization({ kind: 'session', id: sessionId }, principal)
      const organizationId = cloudOrganizationId()
      if (isFromCloud && organizationId) await assignSessionOrganization(sessionId, organizationId, { published: true, admittedAt: Date.now() })
    },
    adoptFolder: async (sessionId, path, actor) => { await opts.sessionRuntime.sessionFolders.adoptCreated(sessionId, path, true, actor) },
    receivedBundle: (transferId, sessionId) => sessionBundleReceipts.receivedBundlePath(transferId, sessionId),
  }))
  opts.sessionRuntime.launcher.dispatchCheckoutPathOf = setup.dispatchCheckoutPathOf
  registerDeviceHandlers(server, {
    domain: devices,
    testSshHost: async (config) => (await ssh.resolvesToThisMachine(sshDeviceTarget(config))
      ? { ok: false, isLocal: true, checks: [{ name: 'ssh', ok: false, detail: 'This target is this Solus host. Its devices already appear under This machine.' }] }
      : new SshDeviceHost(config, { run: runDeviceCommand, spawn: spawnHelper }).test()),
  })
  const browserRegistry = registerBrowserHandlers(server, {
    events,
    clients: {
      ids: () => clientEvents.routableClientIds(),
      principalOf,
    },
    frames: browserFrames,
    checkouts: opts.sessionRuntime.checkouts,
    resources: shares,
  })
  domainEventUnsubscribes.push(onSessionRecordDeleted((sessionId) => void browserRegistry.sessionAudienceChanged(sessionId)))
  opts.sessionRuntime.checkouts.onChange((change) => {
    void events.broadcast('git.checkoutChanged', change)
  })

  registerCapabilityHandlers(server, (principal) => probeHostCapabilities({
    headless: !opts.windowDeps,
    desktopHandlers: hasDesktopHandlers,
    version: packageJson.version,
    principal,
  }))

  server.register('listAttention', async (_args, ctx) => attentionVisibleTo(ctx.principal, opts.sessionRuntime.attention.list(), shares))

  let attentionDelivery = Promise.resolve()
  opts.sessionRuntime.attention.onChange((entries) => {
    sessionShell.attentionChanged(entries)
    attentionDelivery = attentionDelivery.then(() => Promise.all(clientEvents.routableClientIds().map(async (clientId) => {
      const principal = principalOf(clientId)
      if (!principal) return
      await events.publish(clientId, 'attention.snapshotChanged', { entries: await attentionVisibleTo(principal, entries, shares) })
    }))).then(() => {}, (error) => { log.warn('attention_publish_failed', { error: String(error) }) })
  })
  const sessionNotifications = hostSessionNotifications(opts.sessionRuntime)
  opts.sessionRuntime.attention.onSessionChange((change) => sessionNotifications.changed(change))
  sessionNotifications.resolveAfterRestart()
  domainEventUnsubscribes.push(onSessionReadStateChanged((change) => sessionNotifications.readStateChanged(change, opts.sessionRuntime)))
  domainEventUnsubscribes.push(onSessionRecordDeleted((sessionId) => sessionNotifications.sessionDeleted(sessionId)))
  setVoiceModelStatusListener((status) => events.broadcast('voice.modelStatusChanged', status))

  const streamedProse = new StreamedProse()
  opts.sessionRuntime.on('event', (sessionId: string, event: NormalizedEvent, to?: { only?: string }) => {
    if (!to && event.type !== 'git_status') touchTranscript(sessionId)
    if (!to && event.type === 'error') sessionNotifications.errorSeen(sessionId, event.message)
    const wireEvent = projectSessionEvent(event)
    if (!wireEvent) return
    let clients = opts.sessionRuntime.watchers.clientsWatching(sessionId)
    if (to?.only) clients = clients.filter((clientId) => clientId === to.only)
    const projectedEvent = streamedProse.project(sessionId, wireEvent, clients, !to)
    if (isDebugEnabled()) {
      const details = {
        sessionId,
        eventType: event.type,
        bytes: serializedBytes(projectedEvent),
      }
      if ('toolName' in event && event.toolName) Object.assign(details, { toolName: event.toolName })
      log.debug('session_event_bytes', details)
    }
    if (clients.length) {
      const cursor = opts.sessionRuntime.eventCursor(event)
      events.publishToRoom({ kind: 'session', id: sessionId }, clients, 'session.eventReceived', { sessionId, event: projectedEvent, ...(cursor && { cursor }) })
    }
  })
  opts.sessionRuntime.on('error', (sessionId: string, error: EnrichedError) => {
    sessionNotifications.errorSeen(sessionId, error.message)
    const clients = opts.sessionRuntime.watchers.clientsWatching(sessionId)
    if (clients.length) events.publishToRoom({ kind: 'session', id: sessionId }, clients, 'session.errorReceived', { sessionId, error })
  })
  opts.sessionRuntime.on('session-provider-changed', (event: HostEventMap['session.providerChanged']) => {
    events.broadcast('session.providerChanged', event)
  })
  opts.sessionRuntime.on('session-index-updated', (event: SessionIndexUpdatedEvent) => {
    events.broadcast('session.indexChanged', event)
  })
  opts.sessionRuntime.on('session-status', (event: HostEventMap['session.statusChanged']) => {
    events.broadcast('session.statusChanged', event)
    if (event.status === 'running') sessionPusher?.running(event.sessionId)
    publishSessionPresence(event.sessionId)
    if (presence.isSessionFocused(event.sessionId)) publishHostPresence()
    touchTranscript(event.sessionId)
    if (event.agentSessionId && !isSessionBusyStatus(event.status)) void transcriptMirror.flushNow(event.sessionId)
    if (event.status === 'completed' || event.status === 'background' || event.status === 'failed' || event.status === 'interrupted') {
      void prSync.turnEnded(event.sessionId).catch((error) => log.warn('pr_sync_turn_end_failed', { sessionId: event.sessionId, error: String(error) }))
    }
  })
  opts.sessionRuntime.on('session-question', (event: HostEventMap['session.statusChanged']) => {
    events.broadcast('session.statusChanged', event)
  })
  opts.sessionRuntime.on('session-activity', (event: HostEventMap['session.activityChanged']) => {
    events.broadcast('session.activityChanged', event)
  })
  opts.sessionRuntime.on('watchers-changed', (sessionId: string) => publishSessionPresence(sessionId))

  const isTunnelRequest = (incoming: IncomingMessage): boolean =>
    tunnelPort !== 0 && incoming.socket.localPort === tunnelPort
  let tokenVerifier: AccessTokenVerifier | null = workspaceTokenVerifier(apiMode)
  const verifyHostAccessToken = (token: string): Promise<TokenVerdict> => tokenVerifier
    ? tokenVerifier.verify(token)
    : Promise.resolve({ ok: false, reason: 'not-linked' })
  let runnerDelivery: RunnerDelivery | null = null
  let delegations: Delegations | null = null
  const memberAccessCache = new Map<string, number>()
  installAppAccessChecks({
    appDenial: (app, approver) => hostPolicies().forWork(approver.kind === 'member' ? approver.organizationId : LOCAL_POLICY_ORGANIZATION_ID).appDenial(app)?.message ?? null,
    memberHasAccess: async (approver) => {
      const key = `${approver.userId}:${approver.organizationId}`
      if ((memberAccessCache.get(key) ?? 0) > Date.now()) return true
      try {
        await delegations?.accessToken(approver.userId, approver.organizationId, { kind: 'api' })
        if (!delegations) return false
        memberAccessCache.set(key, Date.now() + MEMBER_ACCESS_CHECK_MS)
        return true
      } catch {
        memberAccessCache.delete(key)
        return false
      }
    },
  })
  const registrationKey = (registration: HostRegistration | null) => registration ? `${registration.hostId}:${registration.generation}` : null
  let registeredKey = registrationKey(readStoredRegistration())
  let uplinkManager: UplinkLinkManager
  const followRegistration = (registration: HostRegistration | null): void => {
    if (apiMode) return
    tokenVerifier = tokenVerifierFor(registration)
    adoptRegistration(registration)
    if (registrationKey(registration) !== registeredKey) {
      delegations?.clear()
      addressSharing.registrationChanged(registration)
    }
    registeredKey = registrationKey(registration)
    runnerDelivery?.registrationChanged()
    hostOrganizations.registrationChanged(registration?.hostId ?? null)
    uplinkManager?.registrationChanged(registration)
    localClient.registrationChanged()
    serviceRuns?.linkChanged()
  }
  let drainWebhooks: (reason: WebhookDrainReason) => void = () => {}
  const uplinkStatus = () => ({ registration: registrar.status(), link: uplinkManager.status() })
  const broadcastUplinkStatus = () => { if (uplinkManager) events.broadcast('host.uplinkStatusChanged', uplinkStatus()) }
  const registrar = new HostRegistrar({
    hostLabel: machineDisplayName,
    os: hostOperatingSystem,
    owner: () => hostOrganizations.owner(),
    onRegistrationChanged: followRegistration,
    onStatusChanged: broadcastUplinkStatus,
    isDesktopApp: () => detectInstallKind() === 'desktop',
    holdsWork: async () => {
      if (sessionRecordsIndexing()) throw new HostRegistrationError('register-rejected', 'This server is still reading its session history. Try again in a moment.')
      return hasSessionRecords()
    },
  })
  const addressSharing = new AddressSharing({
    answer: () => getServerSettings().addressSharing,
    saveAnswer: setAddressSharing,
    readAddress: async () => {
      if (isTailscaleServeDenied() || machineKind() !== 'personal') return { state: 'none' }
      const addresses = await hostAddresses.list()
      const shareable = effectiveRemoteAccess() === 'off' ? addresses.filter((address) => address.source === 'tailscale-serve') : addresses
      return shareableAddressOf(shareable, getServerSettings().tailscaleServe.enabled)
    },
    registration: () => registrar.current(),
    controlToken: () => registrar.controlToken(),
    onChanged: (state) => void events.broadcast('host.addressSharingChanged', state),
  })
  const followHostAddress = (): void => {
    if (!apiMode && machineKind() === 'personal') addressSharing.follow()
  }
  const uplinkConnector = new CloudflaredConnector({
    resolveBinary: resolveCloudflaredBinary,
    onObservation: (observation) => uplinkManager.handleConnectorObservation(observation),
  })
  uplinkManager = new UplinkLinkManager({
    registration: () => registrar.current(),
    controlToken: () => registrar.controlToken(),
    proxiedPort: () => tunnelPort,
    connector: uplinkConnector,
    onStatusChanged: broadcastUplinkStatus,
    onOnline: (reason) => drainWebhooks(reason),
  })
  hostOrganizationsDeps.registration = () => registrar.current()
  hostOrganizationsDeps.credential = () => registrar.credential()
  hostOrganizationsDeps.registrationRefused = () => { void registrar.check() }
  followRegistration(registrar.current())
  const managedHostActivity = new ManagedHostActivity({
    isBusy: () => opts.sessionRuntime.statuses.hasWorkToKeepAwake() || !!runHost?.hasOpenRuns(),
    isRunning: (now) => opts.sessionRuntime.statuses.hasRunningTurn(now),
    nextDueAt: nextAutomationDueAt,
    lastForegroundAt: () => activityLeases.lastForegroundAt(),
    sessionUse: sessionUseByPerson,
    registration: () => registrar.current(),
    credential: () => registrar.credential(),
  })
  const liveActivityRelay = new LiveActivityRelay({
    statusOf: (sessionId) => opts.sessionRuntime.statuses.liveActivityStatus(sessionId),
    registration: () => registrar.current(),
    credential: () => registrar.credential(),
    savePath: join(dataDir(), 'live-activities.json'),
  })
  registerLiveActivityHandlers(server, liveActivityRelay)
  const reportLiveActivityStatus = (event: HostEventMap['session.statusChanged']) => liveActivityRelay.sessionStatusChanged(event)
  opts.sessionRuntime.on('session-status', reportLiveActivityStatus)
  opts.sessionRuntime.on('session-question', reportLiveActivityStatus)
  if (!apiMode) {
    useHostUser(hostUserSettings())
    account.setConnection(getServerSettings().accountConnection)
    const hostDelegations = new Delegations({
      registration: () => registrar.current(),
      credential: () => registrar.credential(),
      controlToken: () => registrar.controlToken(),
      connected: () => machineKind() === 'cloud' || account.connectionAnswer() === 'connected',
      onJoined: () => {
        sessionPusher?.established()
        runnerDelivery?.reportCloudCopies()
        runnerDelivery?.retryWaiting()
        void hostOrganizations.refresh()
      },
      renew: (userId) => userId === hostOrganizations.owner()?.userId ? localClient.renew() : Promise.resolve(),
    })
    domainEventUnsubscribes.push(account.onRemoved(({ userId, organizationIds, left }) => {
      const sessions = hostDelegations.release(userId, organizationIds)
      void hostOrganizations.refresh()
      if (left) {
        queueMicrotask(() => localClient.standingChanged(hostOrganizations.owner()?.userId ?? null))
        connectionCredentials.forgetAll()
        void integrationGateway.close()
      }
      if (organizationIds.length > 0) identities.revoke(userId)
      for (const sessionId of sessions) opts.sessionRuntime.stopSession(sessionId, HOST_ACTOR)
      const dropped = organizationIds.reduce((total, organizationId) => total + dropQueuedFor({ organizationId, actorUserId: userId }), 0)
      void Promise.all(organizationIds.map((organizationId) => pauseAutomationsOf(userId, organizationId))).then((paused) => {
        log.info('delegation_revoked', { userId, left, organizationIds, stoppedSessions: sessions.length, droppedRows: dropped, pausedAutomations: paused.flat().length })
      })
    }))
    delegations = hostDelegations
    sessionRemoteAccess = new DelegatedSessionRemoteAccess(() => registrar.current(), hostDelegations)
    sessionPusher = new SessionPusher({ repositories: sessionRepositories,
      access: sessionRemoteAccess,
      onReported: (sessionId) => runnerDelivery?.reportPersonalSession(sessionId),
      hostId: () => registrar.current()?.hostId ?? null })
    opts.sessionRuntime.dispatch.refusedHead = sessionId => sessionPusher?.refusedHead(sessionId) ?? null
    sessionPusher.resume()
    memberUsers?.watch(({ added, removed, layoutChanged }) => {
      if (layoutChanged) {
        useMemberSwitch(memberUsers.layout()?.switch ?? null)
        void syncBundledPlugins()
      }
      for (const { userId } of added) events.broadcast('connection.memberWorkspaceReady', { userId })
      for (const { userId } of removed) {
        identities.revoke(userId)
        for (const organizationId of account.organizationsOf(userId)) {
          for (const sessionId of hostDelegations.sessionsActingFor(userId, organizationId)) opts.sessionRuntime.stopSession(sessionId, HOST_ACTOR)
        }
      }
    })
    insightPull = new InsightPull({
      userId: () => account.accountId(),
      organizations: () => {
        const userId = account.accountId()
        return userId ? account.organizationsOf(userId).filter(insightsEligible) : []
      },
      onChange: (state) => events.broadcast('metrics.insightPullChanged', state),
      source: async (userId, organizationId) => {
        const client = hostDelegations.apiClient(userId, organizationId)
        return {
          listInsights: (query) => client.listInsights({ query: workspaceInsightQuerySchema.parse(query) }),
          getInsight: (insightId) => client.getInsight({ path: { insightId } }),
        }
      },
    })
    runnerDelivery = startRunnerCloud({
      registrar,
      delegations: hostDelegations,
      hostOrganizations,
      owner: () => account.accountId(),
      transcriptMirror,
      interruptSweep,
    })
    const runAdmission = new RunAdmission({
      runtime: opts.sessionRuntime,
      readStanding: async () => { await Promise.all([hostDelegations.refresh(), hostOrganizations.fresh()]) },
      ownerUserId: () => hostOrganizations.owner()?.userId ?? null,
    })
    runHost = new RunHost({
      runtime: opts.sessionRuntime,
      exchanges: () => orchestrator.received,
      workspaces: new RunWorkspaces({
        runtime: opts.sessionRuntime,
        readProjects: (reader) => sharedProjects.directory(reader, { refresh: true }),
        prepareCheckout: setup.prepareDispatchCheckout,
        folderListFor: ({ principal }) => async () => projectsVisibleTo(principal, await listFolders()).map((project) => project.path),
        keptFolders,
      }),
    })
    personRuns = new PersonRuns({ runtime: opts.sessionRuntime, exchanges: () => orchestrator.received, admission: runAdmission, runs: runHost, resources: shares })
    runHost.recover()
    serviceRuns = new ServiceRuns({
      runtime: opts.sessionRuntime,
      exchanges: () => orchestrator.received,
      admission: runAdmission,
      runs: runHost,
      registration: () => registrar.current(),
      controlToken: () => registrar.controlToken(),
      isConnected: () => machineKind() === 'cloud' || account.connectionAnswer() === 'connected',
      verify: (token, hostId) => tokenVerifier?.verifyRun(token, hostId) ?? Promise.resolve({ ok: false, reason: 'not-linked' }),
    })
    domainEventUnsubscribes.push(followHostAccountLinks(getDatabase()))
    domainEventUnsubscribes.push(account.onChanged((state, previous) => {
      void events.broadcast('host.accountChanged', state)
      serviceRuns?.linkChanged()
      if (state.kind === 'signed-out') {
        if (previous) sessionPusher?.signedOut()
        githubCredentials().forgetOwnerAccountCopy()
        return
      }
      if (previous?.kind === 'signed-in' && previous.accountId === state.accountId) return
      sessionPusher?.established()
      runnerDelivery?.reportCloudCopies()
      runnerDelivery?.retryWaiting()
      void integrationConnections.recheckCloud(state.accountId)
      void profiles.pullQuietly({ kind: 'owner' })
    }))
    void hostDelegations.refresh()
    domainEventUnsubscribes.push(hostOrganizations.onChanged((standing) => {
      broadcastUplinkStatus()
      localClient.standingChanged(standing?.owner?.userId ?? null)
    }))
    turnAdmission.delegations = hostDelegations
    remoteToolOperations = (sessionId) => {
      const actor = hostDelegations.actorOf(sessionId)
      if (!actor) return null
      return remoteWorkspaceOperations(hostDelegations.apiClient(actor.userId, actor.organizationId))
    }
  }
  const presentToken: PresentToken | undefined = delegations?.present ?? (presentedTokens ? async (verdict, token) => {
    if (!verdict.ok || verdict.claims.act || !presentable(verdict.claims)) return false
    presentedTokens.keep(token)
    return true
  } : undefined)
  registerOrganizationHandlers(server, {
    hostOrganizations,
    policyStore,
    forgetResource: (resource) => shares.forget(resource),
    events,
    registeredHostId: () => registrar.current()?.hostId ?? null,
    apiUrl: () => registrar.current()?.apiUrl ?? null,
    delivery: () => ({ backlog: deliveryBacklog(), error: runnerDelivery?.currentStatus().error ?? null }),
  })

  const webhookFacts = {
    hostId: () => registrar.current()?.hostId ?? null,
    forwarderSecret: () => uplinkManager?.forwarderSecret() ?? null,
    isPausedByAdmin: (webhookId: string) => hostOrganizations.isWebhookPausedByAdmin(webhookId),
    organizationRefusal: (organizationId: string, work: { unverified: boolean }) => unattendedOrganizationRefusal(hostPolicies().forWork(organizationId), work.unverified)?.message ?? null,
    freshStanding: () => hostOrganizations.fresh(),
  }
  const webhooks = createWebhookServices(opts.sessionRuntime, webhookFacts, async ({ appId, operation, data, webhookId }) => {
    await apps.callOperation(appId, operation, webhookInput(data), { kind: 'webhook', webhookId }, null)
  })
  const webhookService = createWebhookService({
    ...webhookFacts,
    addresses: hostAddresses,
    takeSecretRef: (secretRef, sessionId) => takeSecretRef(secretRef, sessionId),
    onDeleted: (webhook) => mirrorWebhook(webhook, { deleted: true, registered: registrar.current() !== null }),
  })
  domainEventUnsubscribes.push(
    onWebhookChanged((event) => { if (event.kind === 'saved') mirrorWebhook(event.webhook, { registered: registrar.current() !== null }) }),
    onWebhookDelivery((summary) => {
      if (summary.outcome === 'pending') return
      void (async () => {
        const [webhook, delivery] = await Promise.all([webhookService.read(HOST_ACTOR, summary.webhookId), readDelivery(HOST_ACTOR, summary.id)])
        if (webhook && delivery) mirrorWebhookDelivery(webhook, delivery, { registered: registrar.current() !== null })
      })().catch((err) => log.warn('webhook_mirror_failed', { webhookId: summary.webhookId, deliveryId: summary.id, error: err instanceof Error ? err.message : String(err) }))
    }),
  )
  setWebhookToolServices({ webhooks: webhookService, actions: webhooks.actions })
  const appWebhooks = new AppWebhooks(apps, webhookService)
  apps.addLifecyclePart(appWebhooks)
  registerAppHandlers(server, { apps, schedules: appSchedules, webhooks: appWebhooks, workflows: appWorkflows, signals: appSignals, modelCalls: appModelCalls, deployments: appDeployments, hostedContainers: hostedAppContainers, preflights: appPreflights })
  registerWebhookHandlers(server, {
    actions: webhooks.actions,
    receiver: webhooks.receiver,
    webhooks: webhookService,
    link: {
      linked: () => !!uplinkManager?.currentTunnel(),
      holdWhileOffline: () => uplinkManager?.holdWebhooks() ?? null,
      setHoldWhileOffline: async (hold) => { await uplinkManager?.setHoldWebhooks(hold) },
    },
  })
  drainWebhooks = (reason) => {
    void uplinkManager?.drainWebhooks()
      .then(async (answer) => {
        if (answer?.kind === 'retry') {
          setTimeout(() => drainWebhooks(reason), answer.afterMs).unref()
          return
        }
        if (answer) await webhookService.recordLost(Object.entries(answer.lost).map(([webhookId, count]) => ({ webhookId, count })))
        log.info('webhook_drain_asked', { reason, answered: answer !== null })
      })
      .catch((err) => log.warn('webhook_drain_failed', { reason, error: err instanceof Error ? err.message : String(err) }))
  }
  const linkNow = uplinkManager?.status()
  if (linkNow?.linked && linkNow.state.observed === 'online') drainWebhooks('server_start')
  domainEventUnsubscribes.push(hostOrganizations.onRefreshed(() => retryUnsupportedKinds()))
  let pausedWebhooks = new Set<string>()
  hostOrganizations.onChanged(() => {
    const paused = new Set(hostOrganizations.pausedWebhookIds())
    for (const id of new Set([...paused, ...pausedWebhooks])) if (paused.has(id) !== pausedWebhooks.has(id)) void webhookService.announce(id)
    pausedWebhooks = paused
  })
  setInterval(() => {
    sweepExpiredReceipts(Date.now()).catch((err) => log.warn('operation_receipts_sweep_failed', { error: err instanceof Error ? err.message : String(err) }))
  }, 60 * 60 * 1000).unref()

  const wantsFunnel = (): boolean => getServerSettings().tailscaleServe.funnel && isTailscaleFunnelAllowed()
  const serveChanged = (status: TailscaleServeStatus): void => {
    hostAddresses.invalidate()
    void events.broadcast('host.tailscaleServeChanged', status)
    followHostAddress()
  }

  const wantsServe = (): boolean => hostKind() !== 'cloud' && getServerSettings().tailscaleServe.enabled && !isTailscaleServeDenied()

  async function publishServe(port: number, funnel: boolean): Promise<TailscaleServeStatus> {
    const status = await tailscaleServe.enable(port, actualPort, funnel && isTailscaleFunnelAllowed())
    return status.funnel && !isTailscaleFunnelAllowed() ? tailscaleServe.setFunnel(false, port, actualPort) : status
  }

  async function startServe(): Promise<void> {
    const setting = getServerSettings().tailscaleServe
    try {
      const status = await publishServe(setting.port, setting.funnel)
      if (wantsServe()) {
        tailscaleServe.startRepair(setting.port, actualPort, serveChanged, wantsFunnel)
        serveChanged(status)
        return
      }
      await tailscaleServe.removeMappingsToPort(actualPort)
    } catch (error) {
      log.warn('tailscale_serve_start_failed', { error: error instanceof Error ? error.message : String(error) })
    }
    hostAddresses.invalidate()
    followHostAddress()
  }

  async function enableServe(port: number) {
    assertTailscaleServeAllowed(true, port)
    const previous = getServerSettings().tailscaleServe
    const status = await publishServe(port, previous.enabled && previous.funnel)
    if (isTailscaleServeDenied()) await tailscaleServe.removeMappingsToPort(actualPort)
    if (previous.enabled && previous.port !== port) {
      try { await tailscaleServe.disable(previous.port, actualPort) }
      catch (error) {
        await tailscaleServe.disable(port, actualPort).catch(() => {})
        throw error
      }
    }
    setTailscaleServe(true, port, status.funnel)
    tailscaleServe.startRepair(port, actualPort, serveChanged, wantsFunnel)
    serveChanged(status)
    return status
  }

  async function setServeFunnel(enabled: boolean) {
    const setting = getServerSettings().tailscaleServe
    if (enabled) {
      assertTailscaleServeAllowed(true, setting.port)
      if (!isTailscaleFunnelAllowed()) throw new Error('Funnel makes this host public on the internet. Change Availability from Local only first.')
    }
    if (!setting.enabled) throw new Error('Turn on Tailscale HTTPS for this host first.')
    const status = await tailscaleServe.setFunnel(enabled, setting.port, actualPort)
    setTailscaleServe(true, setting.port, status.funnel)
    log.info('tailscale_funnel_changed', { funnel: status.funnel, port: setting.port })
    serveChanged(status)
    return status
  }

  const { server: http, requestListener, solusApiRouter, doors } = buildHttpServer({
    solusApi: {
      operations: refreshingSessionIndexOnList(
        workspaceOperations,
        () => opts.sessionRuntime.requestSessionIndexRefresh(),
        (sessionIds) => { void historyPrewarm.warm(sessionIds) },
      ),
      runs: personRuns,
      ...apiSettings,
    },
    isVerifyingUpdate: () => server.isVerifyingUpdate,
    host,
    port,
    staticDir: opts.staticDir,
    name: hostDisplayName,
    getHost: () => host,
    getPort: () => actualPort,
    requireAuth: isCredentialRequired,
    isTrustedRequester: isTrustedRequesterAddress,
    allowRemoteAddress,
    isTunnelRequest,
    deviceHub: devices.hubProxy,
    sessionBundles: sessionBundleTransfers,
    sessionBundleReceipts,
    pairingDisabled: credentialAlwaysRequired,
    pairApprovals,
    enableTailscaleServe: async (port) => ({ url: (await enableServe(port)).url }),
    isApiMode: apiMode,
    verifyAccessToken: verifyHostAccessToken,
    presentToken,
    resolveShareSecret: (secret) => shares.resolveLinkSecret(secret),
    runner: {
      deliver: (runner, request) => applyRunnerDelivery(runner, request, {
        shares,
        onTranscriptChanged: (sessionId) => events.broadcast('session.transcriptChanged', { sessionId }),
        onExecutionChanged: (sessionId, runnerHostId, execution) => events.broadcast('session.executionChanged', { sessionId, runnerHostId, execution }),
      }),
    },
    transcribeAudio: opts.transcribeAudio,
    completeIntegrationOAuth: (params) => integrationOAuth.complete(params),
    webhookReceiver: apiMode ? undefined : webhooks.receiver,
    appService: apiMode ? undefined : new AppServiceApi({ deployments: appDeployments, apps, signals: appSignals, modelCalls: deploymentModelCalls }),
  })
  if (solusApiRouter) server.register('solusApiRequest', ([request], ctx) => answerSocketRequest(solusApiRouter, request, ctx.principal))
  const responseReceiptBudget = new ResponseReceiptBudget()
  domainEventUnsubscribes.push(shares.onChanged((change) => {
    events.forgetRoomAdmissions()
    if (change.resource.kind === 'session') {
      void mirrorShareRows(change.resource)
      void browserRegistry.sessionAudienceChanged(change.resource.id)
    }
    void workLive.revalidate((principal, resource) => shares.roleFor(principal, resource))
    const { guestsRevoked, organizationId, organizationSharedBy, ...payload } = change
    if (organizationSharedBy && change.resource.kind === 'session') {
      void opts.sessionRuntime.recordActivity({ kind: 'session', id: change.resource.id }, organizationSharedBy, { kind: 'shared', with: 'organization' })
    }
    const recipients = clientEvents.routableClientIds().filter(clientId => {
      const principal = principalOf(clientId)
      return !!principal && scopeAdmits(recordScopeOf(principal), organizationId)
    })
    void events.publish(recipients, 'share.changed', payload)
    scheduleLinkExpiry(change)
    if (!guestsRevoked) return
    if (change.resource.kind === 'session') void suggestions.endGuestSuggestions(change.resource.id)
    ws.disconnectWhere((principal) => principal.kind === 'guest'
      && scopeAdmits(recordScopeOf(principal), organizationId)
      && principal.share.resource.kind === change.resource.kind
      && principal.share.resource.id === change.resource.id, 'share-link-revoked')
  }))
  function scheduleLinkExpiry(change: ShareChange): void {
    const key = `${change.resource.kind}:${change.resource.id}`
    clearTimeout(linkExpiryTimers.get(key))
    linkExpiryTimers.delete(key)
    const expiry = change.linkExpiry
    if (!expiry) return
    const delay = Math.max(0, expiry.expiresAt - Date.now())
    if (delay > GUEST_VISIT_TTL_MS) return
    const timer = setTimeout(() => {
      linkExpiryTimers.delete(key)
      void shares.linkEnded(change.resource, expiry.linkSecretHash).then((ended) => {
        if (!ended) return
        events.forgetRoomAdmissions()
        const ends = ws.disconnectWhere((principal) => principal.kind === 'guest'
          && principal.share.linkSecretHash === expiry.linkSecretHash
          && principal.share.resource.kind === change.resource.kind
          && principal.share.resource.id === change.resource.id, 'share-link-expired')
        log.info('share_link_expired', { kind: change.resource.kind, resourceId: change.resource.id, guests: ends })
        if (change.resource.kind === 'session') void suggestions.endGuestSuggestions(change.resource.id)
      })
    }, delay)
    timer.unref?.()
    linkExpiryTimers.set(key, timer)
  }
  domainEventUnsubscribes.push(seats.onChanged((event) => {
    events.publish(clientsForSeat(event.seat), 'host.seatChanged', event)
    if (event.state === 'connected' && opts.sessionRuntime.getBackendIds().includes(event.provider)) {
      void refreshReportedModels(opts.sessionRuntime.backendFor(event.provider), seats.connectedSeat(event.seat, event.provider) ?? undefined)
    }
    if (event.state === 'none' && opts.sessionRuntime.getBackendIds().includes(event.provider)) {
      forgetSeatModels(opts.sessionRuntime.backendFor(event.provider), seats, event.seat)
    }
    if (event.state === 'connected' && event.seat.kind === 'user' && event.seat.userId.kind === 'account') {
      const target = memberProfileTarget(event.seat.userId.accountId)
      if (target) void profiles.pullQuietly(target)
    }
  }))
  domainEventUnsubscribes.push(sharedProjects.startPeriodic())
  domainEventUnsubscribes.push(startPersonSettingsPulls(() => account.accountId() ? [hostUserKey()] : []))
  domainEventUnsubscribes.push(profiles.startPeriodic(() => {
    const targets: AgentProfileTarget[] = seats.memberUserIds().map(memberProfileTarget).filter((target) => target !== null)
    if (account.accountId()) targets.push({ kind: 'owner' })
    return targets
  }))
  domainEventUnsubscribes.push(agentAuth.onFinished((event) => {
    events.publish(clientsForSeat(event.seat), 'host.agentAuthFinished', event)
  }))
  const seatSweepTimer = setInterval(() => {
    if (!apiMode) seats.sweep().catch((err) => log.warn('seat_sweep_failed', { error: err instanceof Error ? err.message : String(err) }))
  }, 24 * 60 * 60_000)
  seatSweepTimer.unref()
  http.on('upgrade', (request, socket, head) => {
    if (!isHostSocketPath(request.url) && !allowRemoteAddress(request.socket.remoteAddress)) {
      refuseUpgrade(socket, 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    if (!isHostSocketPath(request.url) && !serverTunnels.handleUpgrade(request, socket, head) && !devices.hubProxy.handleUpgrade(request, socket, head)) socket.destroy()
  })
  let ws = attachWebSocketTransport(http, server, {
    clientEvents,
    browserFrames,
    verifyAccessToken: verifyHostAccessToken,
    doors,
    requireAuth: isCredentialRequired,
    isTrustedRequester: isTrustedRequesterAddress,
    allowRemoteAddress,
    isTunnelRequest,
    responseBudget: responseReceiptBudget,
    isVerifyingUpdate: () => server.isVerifyingUpdate,
    onClientConnected: ({ clientId }) => {
      handlePresenceConnected(clientId)
      opts.sessionRuntime.requestSessionIndexRefresh()
    },
    onClientDisconnected: ({ clientId }) => {
      terminals.disconnect(clientId)
      sessionShell.disconnected(clientId)
      prSync.dropConnection(clientId)
      handlePresenceDisconnected(clientId)
      workLive.disconnected(clientId)
      resourceTelemetry.unsubscribe(clientId)
      hostLoad.unwatch(clientId)
      serverRegistry.unwatch(clientId)
      usageWatches.clientDisconnected(clientId)
      serverTunnels.disconnect(clientId)
    },
    onClientExpired: ({ clientId }) => {
      opts.sessionRuntime.watchers.handleClientExpired(clientId)
      void browserRegistry.dropClient(clientId)
      devices.dropClient(clientId)
    },
  })
  domainEventUnsubscribes.push(hostOrganizations.onChanged((standing) => {
    removeDepartedMembers(standing, { seats, disconnectWhere: (predicate, reason) => ws.disconnectWhere(predicate, reason) })
      .catch((err) => log.warn('departed_members_failed', { error: err instanceof Error ? err.message : String(err) }))
  }))
  function handlePresenceConnected(clientId: string): void {
    const principal = ws.principalOf(clientId)
    if (!principal) return
    if (principal.kind === 'runner') return
    const deviceLabel = [...ws.sessions.values()].find((session) => session.clientId === clientId)?.deviceLabel ?? 'Web'
    const joined = presence.join(clientId, principal, deviceLabel)
    const room = presence.organizationOf(clientId)
    if (joined) publishHostPresence(room)
    else if (room !== undefined) void publishPresenceRoom(presence, events, room, [clientId])
    for (const sessionId of opts.sessionRuntime.watchers.sessionsWatchedBy(clientId)) publishSessionPresence(sessionId)
  }
  function handlePresenceDisconnected(clientId: string): void {
    void browserRegistry.releaseClientControl(clientId)
    sessionReads.disconnected(clientId)
    const room = presence.organizationOf(clientId)
    const left = presence.leave(clientId)
    if (!left) return
    publishHostPresence(room)
    const rooms = new Set(opts.sessionRuntime.watchers.sessionsWatchedBy(clientId))
    if (left.composingSessionId) rooms.add(left.composingSessionId)
    for (const sessionId of rooms) publishSessionPresence(sessionId)
  }
  const tunnelHttp = createNodeHttpServer(requestListener)
  tunnelHttp.on('upgrade', (request, socket, head) => {
    if (isHostSocketPath(request.url)) ws.handleUpgrade(request, socket, head)
    else if (!serverTunnels.handleUpgrade(request, socket, head) && !devices.hubProxy.handleUpgrade(request, socket, head)) socket.destroy()
  })
  let tunnelBinding: Promise<number> | null = null
  const prepareCloudRoute = async (preferredPort = DEFAULT_TUNNEL_LISTENER_PORT): Promise<void> => {
    if (tunnelPort) return
    tunnelBinding ??= bindTunnelListener(tunnelHttp, preferredPort)
    try {
      tunnelPort = await tunnelBinding
    } finally {
      tunnelBinding = null
    }
  }
  const hasOrgRegistration = !apiMode && Boolean(registrar.current()?.organizationId)
  const listening = listenWithRetries(http, host, port, opts.startupPage)
  if (hasOrgRegistration) {
    const [boundPort] = await Promise.all([
      listening,
      prepareCloudRoute(uplinkManager.currentTunnel()?.proxiedPort),
    ])
    actualPort = boundPort
  } else {
    actualPort = await listening
  }
  setAgentToolEndpointUrl(`http://127.0.0.1:${actualPort}/mcp`)
  if (wantsServe()) void startServe()
  else followHostAddress()

  if (actualPort !== port) {
    log.info('server_bound_fallback_port', { host, port: actualPort, defaultPort: port })
  }

  let lock = acquireLock(host, actualPort)
  if (!lock) {
    log.warn('lock_acquisition_failed')
  }

  const startAccountServices = () => {
    runnerDelivery?.start()
    hostOrganizations.start()
    managedHostActivity.start()
    serviceRuns?.start()
  }
  if (hasOrgRegistration) {
    if (uplinkManager.isReachedDirectly()) managedHostActivity.start()
    const resumeLink = () =>
      registrar.resumeUntilAnswered(async (remote, isRetrying) => {
        if (hostPolicies().hostSetting('cloudTunnel')?.value === false && !uplinkManager.isReachedDirectly()) return
        await uplinkManager.resume(remote, isRetrying)
      })
    if (enrolledAtBoot && uplinkManager.isReachedDirectly()) {
      uplinkManager.resumeDirectEnrolled()
      startAccountServices()
    } else {
      const bootLink = enrolledAtBoot && !uplinkManager.currentTunnel()
        ? (async () => {
          if (hostPolicies().hostSetting('cloudTunnel')?.value === false && !enrolledAtBoot.hasManagedCompute) return
          try {
            await uplinkManager.link()
          } catch (error) {
            if (error instanceof UplinkLinkError && error.code === 'control-plane-unreachable') {
              await resumeLink()
              return
            }
            uplinkManager.noteLinkFailure(error instanceof Error ? error.message : String(error))
          }
        })()
        : resumeLink()
      void bootLink.catch((err) => {
        log.warn('uplink_resume_failed', { error: err instanceof Error ? err.message : String(err) })
      }).finally(startAccountServices)
    }
  } else if (!apiMode) {
    void registrar.resumeUntilAnswered(async () => {}).finally(startAccountServices)
  }

  const noLanDiscovery: LanDiscoveryService = {
    discoverServers: async () => [],
    close: async () => {},
  }
  let lanDiscovery: LanDiscoveryService = noLanDiscovery
  let lanDiscoveryStarting: Promise<void> | null = null
  if (isLanDiscoveryDisabled() || effectiveRemoteAccess() === 'off') {
    log.info('lan_discovery_skipped')
  } else {
    lanDiscoveryStarting = startLanDiscoveryService(() => ({
      port: actualPort,
      name: hostDisplayName(),
      hostId: getHostId(),
      isReachable: !isLoopbackHost(host),
    })).then((started) => {
      if (isShuttingDown) return started.close()
      lanDiscovery = started
    }).catch((err) => {
      log.warn('lan_discovery_unavailable', { error: err instanceof Error ? err.message : String(err) })
    })
  }

  let wasServeDenied = isTailscaleServeDenied()
  async function rebind(remoteAccess: RemoteAccessMode): Promise<void> {
    const isServeDenied = isTailscaleServeDenied()
    const isNewlyDenied = isServeDenied && !wasServeDenied
    const isDenialLifted = !isServeDenied && wasServeDenied
    wasServeDenied = isServeDenied
    if (isServeDenied) {
      tailscaleServe.stopRepair()
      await tailscaleServe.removeMappingsToPort(actualPort)
    }
    const next = resolveEffectiveServerOptions({ host: opts.host, requireAuth: opts.requireAuth, remoteAccess, ...remoteBindOptions() })
    const nextRequireAuth = next.requireAuth
    // A new denial always rebinds: that closes the sockets that came in through Tailscale Serve.
    if (next.host === host && nextRequireAuth === requireAuth && remoteAccess === boundRemoteAccess && !isNewlyDenied) {
      if (isDenialLifted && wantsServe()) void startServe()
      return
    }
    host = next.host
    requireAuth = nextRequireAuth
    boundRemoteAccess = remoteAccess
    lock?.release()
    prSync.dropClients()
    try { ws.close() } catch (err) { log.warn('ws_close_failed_during_rebind', { error: err instanceof Error ? err.message : String(err) }) }
    await new Promise<void>((resolve) => http.close(() => resolve()))
    actualPort = await listenWithRetries(http, host, actualPort)
    hostAddresses.invalidate()
    setAgentToolEndpointUrl(`http://127.0.0.1:${actualPort}/mcp`)
    if (wantsServe()) void startServe()
    ws = attachWebSocketTransport(http, server, {
      clientEvents,
      browserFrames,
      verifyAccessToken: verifyHostAccessToken,
      doors,
      requireAuth: isCredentialRequired,
      isTrustedRequester: isTrustedRequesterAddress,
      allowRemoteAddress,
      isTunnelRequest,
      responseBudget: responseReceiptBudget,
      isVerifyingUpdate: () => server.isVerifyingUpdate,
      onClientConnected: ({ clientId }) => {
        handlePresenceConnected(clientId)
        opts.sessionRuntime.requestSessionIndexRefresh()
      },
      onClientDisconnected: ({ clientId }) => {
        terminals.disconnect(clientId)
        sessionShell.disconnected(clientId)
        prSync.dropConnection(clientId)
        handlePresenceDisconnected(clientId)
        workLive.disconnected(clientId)
        resourceTelemetry.unsubscribe(clientId)
        hostLoad.unwatch(clientId)
        serverRegistry.unwatch(clientId)
        usageWatches.clientDisconnected(clientId)
        serverTunnels.disconnect(clientId)
      },
      onClientExpired: ({ clientId }) => {
        opts.sessionRuntime.watchers.handleClientExpired(clientId)
        void browserRegistry.dropClient(clientId)
        devices.dropClient(clientId)
      },
    })
    lock = acquireLock(host, actualPort)
    if (!lock) log.warn('lock_acquisition_failed_after_rebind')
    log.info('server_rebound', { host, port: actualPort, requireAuth: isCredentialRequired() })
  }
  policyStore.onChanged(() => {
    const settings = getHostConfig()
    if (previewTunnelEnabled !== settings.config.previewTunnelEnabled || worktreeCleanupUnavailable !== settings.worktreeCleanupUnavailable) publishHostConfig(settings)
    hostUpdates.refreshInstallations()
    void rebind(effectiveRemoteAccess()).catch((error) => log.warn('policy_rebind_failed', { error: error instanceof Error ? error.message : String(error) }))
    if (hostPolicies().hostSetting('cloudTunnel')?.value === false && uplinkManager.status().linked) {
      void uplinkManager.unlink().catch((error) => log.warn('policy_tunnel_close_failed', { error: error instanceof Error ? error.message : String(error) }))
    }
    void configureOtel(getHostConfig().config.otel, hostPolicies().hostSetting('otel') !== null).catch((error) => log.warn('policy_otel_configure_failed', { error: error instanceof Error ? error.message : String(error) }))
  })

  registerAuthHandlers(server, presentToken ? { verify: verifyHostAccessToken, present: presentToken } : null)
  registerRemoteMachinesHandlers(server, { provisioner: sshProvisioner, wslProvisioner, listWslDistros: () => listWslDistros(runDeviceCommand), forwardedHosts, ssh, hostName: hostDisplayName, broadcast: (topic, payload) => events.broadcast(topic, payload) })
  registerConnectionsHandlers(server, {
    getServerInfo: () => ({
      alwaysOn: uptime.alwaysOn,
      host,
      port: actualPort,
      allowLan: !isLoopbackHost(host),
      remoteAccess: effectiveRemoteAccess(),
      requireAuth: isCredentialRequired(),
      trustLocalNetwork: effectiveTrustLocalNetwork(),
      hostKind: hostKind(),
      roles: [...roles],
    }),
    tunnelUrl: tunnelOrigin,
    mirrorOrigin: async (resource) => {
      if (resource.kind !== 'session' || !(await publishedDestination(resource.id))) return null
      return registrar.current()?.directoryUrl ?? null
    },
    getActiveSessions: () => [...ws.sessions.values()].map(s => ({
      id: s.id,
      deviceLabel: s.deviceLabel,
      deviceId: s.deviceId,
      isActingHost: s.isActingHost,
      connectedAt: s.connectedAt,
    })),
    discoverServers: discoverNearby,
    introducedHosts,
    disconnectRemoteHost: (hostId) => remoteHosts.disconnect(hostId),
    onIntroduced: meshHosts,
    setRemoteAccess: async (remoteAccess) => {
      const isClosing = remoteAccess === 'off' && boundRemoteAccess !== 'off'
      const next = setRemoteAccess(remoteAccess)
      if (isClosing) {
        setTailscaleServe(false, next.tailscaleServe.port)
        tailscaleServe.stopRepair()
        await tailscaleServe.removeMappingsToPort(actualPort)
      }
      await rebind(next.remoteAccess)
      if (remoteAccess === 'off' && getServerSettings().addressSharing === 'shared') void addressSharing.set(false).catch((error) => log.warn('address_withdraw_failed', { error: error instanceof Error ? error.message : String(error) }))
      else followHostAddress()
      return { ...next, host, port: actualPort, allowLan: !isLoopbackHost(host), requireAuth: isCredentialRequired() }
    },
    getTailscaleServe: () => {
      const setting = getServerSettings().tailscaleServe
      return tailscaleServe.status(setting.enabled, setting.port, actualPort)
    },
    enableTailscaleServe: enableServe,
    setTailscaleFunnel: setServeFunnel,
    hostAddresses,
    disableTailscaleServe: async () => {
      const setting = getServerSettings().tailscaleServe
      assertTailscaleServeAllowed(false, setting.port)
      await tailscaleServe.disable(setting.port, actualPort)
      setTailscaleServe(false, setting.port)
      const status = await tailscaleServe.status(false, setting.port, actualPort)
      serveChanged(status)
      return status
    },
    setTrustLocalNetwork: (trustLocalNetwork) => ({
      trustLocalNetwork: setTrustLocalNetwork(trustLocalNetwork).trustLocalNetwork,
    }),
  })
  const changeAccountConnection = (connection: HostAccountConnection): void => {
    setAccountConnection(connection)
    account.setConnection(connection)
    serviceRuns?.linkChanged()
  }
  registerUplinkHandlers(server, {
    connectAccount: async (accessToken) => {
      if (!delegations || machineKind() !== 'personal') throw new Error('Only a personal host connects to an account.')
      const previous = account.connectionAnswer()
      changeAccountConnection('connected')
      if (accessToken) {
        const verdict = await verifyHostAccessToken(accessToken)
        if (verdict.ok) await delegations.present(verdict, accessToken)
      } else {
        await localClient.renew()
      }
      if (account.accountId()) return account.current()
      changeAccountConnection(previous)
      throw new Error('Solus did not let this host act for you. Sign in to Solus on this client and try again.')
    },
    disconnectAccount: async () => {
      if (machineKind() !== 'personal') throw new Error('Only a personal host connects to an account.')
      changeAccountConnection('not-now')
      const ownerId = account.accountId() ?? hostOrganizations.owner()?.userId ?? null
      if (ownerId) await delegations?.disconnect(ownerId)
      return account.current()
    },
    addressSharing,
    registrar,
    manager: uplinkManager,
    prepareRoute: prepareCloudRoute,
    status: uplinkStatus,
    onBecameCloudMachine: () => { setTimeout(() => ws.disconnectWhere((principal) => principal.kind === 'owner', 'became-cloud-machine'), 1_000).unref() },
    selfTest: createHostSelfTest({
      status: uplinkStatus,
      isReachedDirectly: () => uplinkManager.isReachedDirectly(),
      isTunnelTurnedOffByPolicy: () => hostPolicies().hostSetting('cloudTunnel')?.value === false,
      boundPort: () => tunnelPort,
      connector: () => uplinkConnector.inspect(),
      exitNode: readTailscaleExitNode,
    }),
  })

  let stopWorktreeCleanup: () => void = () => {}
  const postBootTimer = setTimeout(() => {
    if (isShuttingDown) return
    forwardedHosts.start()
    void devices.manager.start().catch((err) => log.warn('device_domain_start_failed', { error: err instanceof Error ? err.message : String(err) }))
    prSync.start()
    void prWatcher.start().catch((error) => log.warn('pr_watcher_start_failed', { error: String(error) }))
    startAutomationScheduler()
  }, 0)
  postBootTimer.unref?.()
  const backgroundWarmTimer = setTimeout(() => {
    if (isShuttingDown) return
    integrationOAuth.refreshSchedule.resume()
    hostUpdates.refreshInstallations()
    hostUpdates.start()
    void refreshSeatModels(reportingBackends(), seats, HOST_LOGIN_SEAT)
    modelPrices.start()
    if (roles.has('execution')) uptime.start(async () => {
      const link = uplinkManager.status()
      if (!link.linked) return !link.error
      const answer = await probeAddress(fetch, `https://${link.tunnel.hostname}/health`, 8_000)
      return answer.kind === 'status' && answer.status === 200 && answer.hostId === getHostId()
    })
    meshHosts()
    stopWorktreeCleanup = startManagedWorktreeCleanup(opts.sessionRuntime, terminals.folders, () => {
      const registration = registrar.current()
      return !registration || hostOrganizations.current()?.hostId === registration.hostId
    })
  }, 1_500)
  backgroundWarmTimer.unref?.()

  log.info('server_listening', { host, port: actualPort })
  console.log(`\n  Solus web UI → http://localhost:${actualPort}\n`)

  let shutdownPromise: Promise<void> | null = null

  return {
    server,
    events,
    http,
    host,
    port: actualPort,
    localClient,
    shutdown: (options?: { isRestarting?: boolean }) => {
      if (shutdownPromise) return shutdownPromise
      isShuttingDown = true
      clearTimeout(postBootTimer)
      clearTimeout(backgroundWarmTimer)
      const isRestarting = isStoppingForUpdate || options?.isRestarting === true
      shutdownPromise = (async () => {
        const startedAt = Date.now()
        log.info('server_shutdown_started', { isRestarting })
        serviceRuns?.stop()
        await shutdownStep('integration_oauth', () => integrationOAuth.close())
        await shutdownStep('uptime', () => uptime.stop())
        await shutdownStep('worktree_cleanup', () => stopWorktreeCleanup())
        await shutdownStep('tailscale_serve', () => tailscaleServe.shutdown(actualPort).catch((error) => log.warn('tailscale_serve_shutdown_failed', { error: error instanceof Error ? error.message : String(error) })))
        setHostPairingTools(null)
        setHostDiscovery(null)
        remoteHosts.close()
        const closeForwardedHosts = forwardedHosts.closeAll()
        introducedHosts.dispose()
        stopAutomationScheduler()
        appSchedules.stop()
        appWorkflows.stop()
        appFiles.dispose()
        stopMetricsRollover()
        prSync.stop()
        prWatcher.stop()
        stopPullRequestEvents()
        resourceTelemetry.stop()
        processDiagnostics.stop()
        serverRegistry.stop()
        terminals.dispose()
        serverTunnels.close()
        hostUpdates.stop()
        modelProfiles.stop()
        modelPrices.stop()
        remoteUpdates.stop()
        stopSupervisor?.()
        codeIntel.dispose()
        await shutdownStep('forwarded_hosts', () => Promise.all([closeForwardedHosts, claudeAppProcesses.closeAll()]))
        appRunners.dispose()
        devices.runs.dispose()
        await shutdownStep('device_manager', () => devices.manager.dispose())
        await shutdownStep('device_bridge', () => devices.bridge.stop())
        for (const unsubscribe of domainEventUnsubscribes) unsubscribe()
        clearInterval(seatSweepTimer)
        await shutdownStep('seats', () => seatConnector.stopAll())
        mcpTasks.stop()
        resourceWatches.stop()
        await shutdownStep('integration_gateway', () => integrationGateway.close())
        agentAuth.stopAll()
        await shutdownStep('lan_discovery', async () => {
          await lanDiscoveryStarting
          await lanDiscovery.close()
        })
        transcriptMirror.dispose()
        stopClaudeManagedSettings()
        hostOrganizations.stop()
        await shutdownStep('managed_host_activity', () => managedHostActivity.stop())
        liveActivityRelay.stop()
        await shutdownStep('session_notifications', () => sessionNotifications.flush())
        await shutdownStep('session_digests', () => sessionDigests.settled())
        await shutdownStep('execution_recorder', () => executionRecorder.settled())
        await shutdownStep('runner_delivery', () => runnerDelivery?.stop())
        registrar.stopResuming()
        addressSharing.stop()
        await shutdownStep('uplink', () => uplinkConnector.stop())
        prSync.dropClients()
        try { ws.close({ isRestarting }) } catch (err) { log.warn('ws_close_failed', { error: err instanceof Error ? err.message : String(err) }) }
        await shutdownStep('http', () => closeHttpServer(http, 'http'))
        await shutdownStep('tunnel_http', () => closeHttpServer(tunnelHttp, 'tunnel_http'))
        await shutdownStep('work_storage', () => workStorageRuntime.stop())
        stopSessionRepositorySweep()
        await shutdownStep('session_archive', () => sessionArchive.stop())
        await shutdownStep('session_pusher', () => sessionPusher?.stop())
        await shutdownStep('session_bundle_transfers', () => sessionBundleTransfers.stop())
        await shutdownStep('session_bundle_receipts', () => sessionBundleReceipts.stop())
        await shutdownStep('database', () => closeDatabaseForShutdown())
        log.info('server_shutdown_finished', { durationMs: Date.now() - startedAt })
        lock?.release()
      })()
      return shutdownPromise
    },
  }
}
