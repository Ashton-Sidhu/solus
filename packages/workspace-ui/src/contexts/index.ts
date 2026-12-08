
export { getWorkspaceContext, setWorkspaceContext, hasWorkspaceContext } from './workspace/workspace.context.svelte'

export { getSessionRecords } from './workspace/session-records.svelte'
export type { SessionRecords } from './workspace/session-records.svelte'

export { getSurfaceContext, hasSurfaceContext, setSurfaceContext, type SurfaceContext } from './app/surface-context.svelte'

export { parseRoute, serializeRoute } from './workspace/routing/codec'
export type { RouteName, RouteRef, SettingsTab } from './workspace/routing/route-registry'
export type { Location, PaneEntry, PaneId } from './workspace/routing/location'

export { getSettingsContext } from './app/settings.context.svelte'
export { getClientShellContext } from './app/client-shell.svelte'
export { getAgentContext } from './app/agent.context.svelte'
export { getStatusBarContext } from './app/status-bar.context.svelte'
export { runtime } from './app/runtime.svelte'
export { toolsStore } from './app/tools.store.svelte'

export { getSessionEnvironmentStore, environmentBranchKey } from './git/session-environment.store.svelte'

export { getPlanStore } from './plans/plan.store.svelte'

export { IssuesStore, isAgentRunningStatus } from './tasks/tasks.store.svelte'
export { taskHostId, issueSourcesStore } from './tasks/task-sources.store.svelte'

export { CHATS_GROUP_KEY, groupKeyFor, projectsStore } from './projects/projects.store.svelte'
export { listenForProjectDirectory } from './projects/project-directory'
export { getProjectConfigStore } from './projects/project-config.store.svelte'
export { getPullRequestsContext } from './prs/pull-requests.context.svelte'
export { getTextGenerationSettingsStore } from './projects/text-generation-settings.store.svelte'
export { getOtelSettingsStore } from './projects/otel-settings.store.svelte'

export { codebasesStore } from './codebases/codebases.store.svelte'
export type {
  CodebaseHost,
  CodebaseHostMembers,
  CodebaseHostPresence,
  CodebaseHostStatus,
  CodebaseRootMembers,
} from './codebases/codebases.store.svelte'

export {
  normalizeProjectRoot,
  projectRefKey,
} from './projects/project-catalog'
export type {
  LogicalProject,
  ProjectCatalogEntry,
  ProjectRef,
} from './projects/project-catalog'


export { hosts, type Host } from './hosts/hosts.svelte'

export { connectionsStore } from './connections/connections.store.svelte'
export { serversStore } from './connections/servers.store.svelte'
export { hostAvailabilityStore } from './connections/host-availability.store.svelte'
export { personHistoryStore } from './person-history/person-history.store.svelte'
export { managedHostsStore } from './connections/managed-hosts.store.svelte'
export {
  compareNearbyHosts,
  discoveredServerUrl,
  filterUnsavedDiscoveredServers,
  mergeNearbyHosts,
  NEARBY_HOST_TTL_MS,
} from './connections/discovery'
export { hostAffinityGlyph, readinessDotClass } from './connections/host-affinity'
export { uplinkStore } from './connections/uplink.store.svelte'
export { logShareDialog, sharesStore } from './sharing/shares.store.svelte'
export { suggestionsStore } from './sharing/suggestions.store.svelte'
export { activeSessionShareTarget } from './sharing/share-target'
export type { ShareDialogTarget } from './sharing/shares.store.svelte'

export { accountStore } from './account/account.store.svelte'
export { notificationHubStore } from './notifications/notification-hub.store.svelte'

export { connectRequestStore } from './connections/connect-request.store.svelte'
export { pairApprovalsStore } from './connections/pair-approvals.store.svelte'
export type { ConnectRequest } from './connections/connect-request.store.svelte'
export { seatsStore, seatProviderOf, SeatConnectCancelled } from './seats/seats.store.svelte'
export { agentAuthStore } from './seats/agent-auth.store.svelte'
export { agentProfileStore } from './seats/agent-profile.store.svelte'
export { accountSyncStore } from './account/account-sync.store.svelte'
export { agentProfileLocalStore } from './seats/agent-profile-local.store.svelte'
export { presenceStore } from './presence/presence.store.svelte'
export type { SeatRequest } from './seats/seats.store.svelte'

export { resourceAttachments } from './mcp/resource-attachments.svelte'

export { getSessionSidebarStore } from './workspace/session-sidebar.store.svelte'

export type { WorkspaceContext } from './workspace/workspace.context.svelte'
export type {
  ProjectPanelSectionId,
  SettingsContext,
  TabGroupMode,
} from './app/settings.context.svelte'
export type { ClientShellContext } from './app/client-shell.svelte'
export type { AgentContext } from './app/agent.context.svelte'
export type { SessionEnvironmentStore } from './git/session-environment.store.svelte'
export type { PlanStore } from './plans/plan.store.svelte'
export type { ConnectionEndpoint } from './connections/connections.store.svelte'
export type { AtlassianConnectFailure } from './atlassian/atlassian.store.svelte'
export type { DiscoveryFilterInput, NearbyHost } from './connections/discovery'
export type { HostAffinityGlyph, HostAffinityTarget } from './connections/host-affinity'
export type { AddHostMode, ServerItem, UnknownRemoteHost, UnreadHosts } from './connections/servers.store.svelte'
export type { ManagedHostAction } from './connections/managed-hosts.store.svelte'
