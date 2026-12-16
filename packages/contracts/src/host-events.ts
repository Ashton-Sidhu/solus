import type { PersonHistoryEntry } from './person-history'
import type { PersonalDocumentKind } from './settings'
import type { SessionHeadChanged } from './session-repositories'
import type { RunningServer } from './running-servers'
import type { PolicySet } from './policy'
import type { HostAccountState, HostAddressSharing } from './host-account'
import type { WebhookChangedEvent, WebhookDeliverySummary } from './webhooks'
import type { AppActivityEvent, AppSignalOccurredEvent, AppsChangedEvent } from './apps'
import type { VaultChangedEvent } from './vault-items'
import type { DeviceState } from './device-types'
import type { ForwardedHost, SshAddProgress } from './remote-machines'
import type { PairApprovalRequest } from './add-machine'
import type { CheckoutChange } from './checkout'
import type { HostLoad, HostTelemetryEvent } from './host-resources'
import type { AtlassianOAuthCompleted } from './atlassian'
import type { AtlassianCliSetupChangedEvent } from './atlassian-cli'
import type { HostConfigSnapshot } from './host-config'
import type { ConnectionConnectNeeded } from './connections'
import type { AttentionEntry } from './attention-types'
import type { ReviewGuideStatusEvent, ReviewProgressEvent, PrGuideStatusEvent, ReviewLensChangedEvent } from './review'
import type { PrSyncChange } from './providers'
import type { AgentActivity } from './agent-activity'
import type {
  AgentUsageLimits,
  AnnotationsChanged,
  AutomationsChangedEvent,
  DeviceCodePrompt,
  EnrichedError,
  WireNormalizedEvent,
  SessionIndexUpdatedEvent,
  SessionStatus,
  SessionTitleChangedEvent,
  SetupLogEvent,
  SetupStatusEvent,
  ModelProfilesStatus,
  VoiceModelStatus,
} from './types'
import type { GitActionProgressEvent } from './git-types'
import type { SkillProgressEvent } from './skill-types'
import type { SessionState, SessionView } from './session-state'
import type { BrowserPage, BrowserProfileSet } from './browser-types'
import type { CodeIntelStatus } from './code-intel'
import type { InsightPullState } from './observability-types'
import type { HostUpdateStatus } from './host-update-types'
import type { ShareChangedEvent } from './sharing'
import type { SeatChangedEvent } from './seats'
import type { AgentAuthFinishedEvent } from './agent-auth'
import type { McpTaskChangedEvent } from './integrations/mcp-task'
import type { ResourceWatchChangedEvent } from './integrations/resource-watch'
import type { IntegrationDiscoveredEvent, IntegrationAuthFinishedEvent, IntegrationChangedEvent, IntegrationConnectionChangedEvent, IntegrationConnectNeeded, IntegrationCustomServerNeeded } from './integration-types'
import type { HostPresenceSnapshot, SessionPresenceSnapshot, WorkPresenceSnapshot } from './presence'
import type { HostOrganizationsStatus } from './organization-scope'
import type { UplinkStatus } from './uplink'
import type { TailscaleServeStatus } from './host-api'
import type { WorkReviewsChanged } from './work-review'
import type { NotificationsChanged } from './notifications'
import type { WorkLiveAwarenessEvent, WorkLiveStateEvent, WorkLiveUpdateEvent } from './work-live'
import { z } from 'zod'

export interface HostEventMap {
  'git.checkoutChanged': CheckoutChange
  'session.eventReceived': { sessionId: string; event: WireNormalizedEvent; cursor?: string }
  'session.errorReceived': { sessionId: string; error: EnrichedError }
  'session.indexChanged': SessionIndexUpdatedEvent
  'session.forkCreated': { sessionId: string }
  'session.titleChanged': SessionTitleChangedEvent
  'session.headChanged': SessionHeadChanged
  'session.readStateChanged': { sessionId: string; view: SessionView }
  'session.suggestionsChanged': { sessionId: string }
  'session.pullRequestsChanged': { sessionId: string }
  'session.issuesChanged': { sessionId: string }
  'session.artifactsChanged': { sessionId: string }
  'session.digestChanged': { sessionId: string }
  'session.turnSnapshotsChanged': { sessionId: string }
  'session.providerChanged': { sessionId: string }
  'session.stateChanged': { sessionId: string; state: SessionState }
  'session.viewChanged': { sessionId: string; view: SessionView; isChild?: boolean }
  'sessionShell.changed': import('./session-shell').SessionShellChanges
  'session.transcriptChanged': { sessionId: string }
  'session.cloudCopyChanged': { sessionId: string }
  'session.executionChanged': { sessionId: string; toolId?: string; runnerHostId?: string; execution: import('./session-execution').SessionExecution }
  'exchange.updated': import('./session-exchange').ExchangeUpdate
  'session.statusChanged': { sessionId: string; agentSessionId: string | null; status: SessionStatus; at: number; hasPendingQuestion?: true; needsUserAction?: true; awaitingApproval?: true; delegatedRequest?: import('./session-execution').DelegatedRequest }
  'session.activityChanged': { sessionId: string; activity: AgentActivity | null; at: number }
  'setup.statusChanged': SetupStatusEvent
  'setup.logAppended': SetupLogEvent
  'voice.modelStatusChanged': VoiceModelStatus
  'automation.changed': AutomationsChangedEvent
  'webhook.changed': WebhookChangedEvent
  'apps.changed': AppsChangedEvent
  'apps.dataChanged': { appId: string }
  'apps.activity': AppActivityEvent
  'apps.signalOccurred': AppSignalOccurredEvent
  'vault.changed': VaultChangedEvent
  'webhook.delivery': WebhookDeliverySummary
  'provider.deviceCodeReceived': DeviceCodePrompt
  'git.actionProgressed': GitActionProgressEvent
  'skills.progressed': SkillProgressEvent
  'review.progressChanged': ReviewProgressEvent
  'review.guideStatusChanged': ReviewGuideStatusEvent
  'review.lensChanged': ReviewLensChangedEvent
  'issues.invalidated': { issueId?: string }
  'personHistory.changed': { entries: PersonHistoryEntry[] }
  'personalDocument.changed': { kind: PersonalDocumentKind }
  'issues.sourcesChanged': { sourceKeys: string[] }
  'projects.changed': Record<string, never>
  'sharedProjects.changed': Record<string, never>
  'folders.changed': Record<string, never>
  'outbox.changed': Record<string, never>
  'pr.changed': PrSyncChange
  'annotations.changed': AnnotationsChanged
  'works.changed': { workId: string; version: string; contentVersion: number; deleted?: true }
  'workReviews.changed': WorkReviewsChanged
  'notifications.changed': NotificationsChanged
  'workLive.update': WorkLiveUpdateEvent
  'workLive.awareness': WorkLiveAwarenessEvent
  'workLive.state': WorkLiveStateEvent
  'attention.snapshotChanged': { entries: AttentionEntry[] }
  'pr.guideStatusChanged': PrGuideStatusEvent
  'usage.limitsChanged': { snapshots: AgentUsageLimits[] }
  'host.telemetry': HostTelemetryEvent
  'host.loadChanged': HostLoad
  'runningServers.changed': { servers: RunningServer[]; error: string | null }
  'metrics.turnsChanged': { traceId: string; sessionId: string | null; status: 'ok' | 'error' | 'interrupted' | 'unknown' }
  'metrics.insightPullChanged': InsightPullState
  'connection.connectNeeded': ConnectionConnectNeeded
  'connection.memberWorkspaceReady': { userId: string }
  'browser.pageChanged': { page: BrowserPage }
  'browser.libraryChanged': { ownerKey: string; historyOnly?: boolean }
  'browser.pageClosed': { browserPageId: string }
  'browser.surfaceRequested': { browserPageId: string; ownerKey: string | null; sessionId?: string }
  'browser.profilesChanged': { ownerKey: string; profiles: BrowserProfileSet }
  'device.stateChanged': { state: DeviceState }
  'host.sshProgress': SshAddProgress
  'host.forwardedHostsChanged': { hosts: ForwardedHost[] }
  'host.environmentNameChanged': Record<string, never>
  'host.projectsBaseDirectoryChanged': Record<string, never>
  'host.listChanged': Record<string, never>
  'host.pairApprovalsChanged': { approvals: PairApprovalRequest[] }
  'device.surfaceRequested': { sessionId: string; devicePreviewId: string; openedBy: 'user' | 'agent' }
  'atlassian.oauthCompleted': AtlassianOAuthCompleted
  'provider-instances.changed': Record<string, never>
  'config.changed': HostConfigSnapshot
  'codeIntel.statusChanged': CodeIntelStatus
  'host.updateStatusChanged': HostUpdateStatus
  'host.modelProfilesChanged': ModelProfilesStatus
  'share.changed': ShareChangedEvent
  'host.seatChanged': SeatChangedEvent
  'host.agentAuthFinished': AgentAuthFinishedEvent
  'integration.changed': IntegrationChangedEvent
  'integration.connectionChanged': IntegrationConnectionChangedEvent
  'integration.cliSetupChanged': AtlassianCliSetupChangedEvent
  'integration.discovered': IntegrationDiscoveredEvent
  'host.integrationAuthFinished': IntegrationAuthFinishedEvent
  'integration.connectNeeded': IntegrationConnectNeeded
  'integration.customServerNeeded': IntegrationCustomServerNeeded
  'integration.resourceWatchChanged': ResourceWatchChangedEvent
  'mcpTask.changed': McpTaskChangedEvent
  'session.presenceChanged': SessionPresenceSnapshot
  'host.presenceChanged': HostPresenceSnapshot
  'work.presenceChanged': WorkPresenceSnapshot
  'host.uplinkStatusChanged': UplinkStatus
  'host.accountChanged': HostAccountState
  'host.addressSharingChanged': HostAddressSharing
  'host.organizationsChanged': HostOrganizationsStatus
  'host.policyChanged': PolicySet
  'host.tailscaleServeChanged': TailscaleServeStatus
}

export type HostEventName = keyof HostEventMap

export type HostEvent<K extends HostEventName = HostEventName> =
  K extends HostEventName
    ? { type: K; payload: HostEventMap[K]; occurredAt: number }
    : never

export interface HostEventDefinition {
  owner: string
  category: 'invalidation' | 'delta' | 'snapshot' | 'stream' | 'targeted'
  recovery: 'reload' | 'backfill' | 'reset'
  description: string
}

export const HOST_EVENT_DEFINITIONS = {
  'git.checkoutChanged': { owner: 'git', category: 'delta', recovery: 'reload', description: 'Checkout identity changed; recover through checkoutSnapshot.' },
  'session.eventReceived': { owner: 'sessions', category: 'targeted', recovery: 'reset', description: 'A normalized provider event arrived for a watched session.' },
  'session.errorReceived': { owner: 'sessions', category: 'targeted', recovery: 'reset', description: 'An enriched provider error arrived for a watched session.' },
  'session.forkCreated': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A response fork is available before its first prompt.' },
  'session.indexChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A provider session index changed.' },
  'session.titleChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A persisted session title changed.' },
  'session.headChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'The cloud session repository facts changed.' },
  'session.pullRequestsChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "A session's pull request links changed." },
  'session.issuesChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "A session's issue links changed." },
  'session.artifactsChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "A session's artifacts changed: a pull request, work, file, or automation was linked or unlinked." },
  'session.digestChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "What a session, or a session below it, did changed: a turn, a tool call, a sub-agent, or a checkpoint." },
  'session.turnSnapshotsChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: 'A turn snapshot is ready to read through listTurnSnapshots.' },
  'session.providerChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: 'A session switched providers and its indexed lineage is ready.' },
  'session.stateChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A session was settled or made active.' },
  'sessionShell.changed': { owner: 'sessions', category: 'targeted', recovery: 'reset', description: "Changes to one person's session list after their cursor; a gap asks for `sessionShellOpen` again." },
  'session.viewChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: "One person's view of a session changed: archived, returned, snoozed, or woken." },
  'session.transcriptChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'The cloud transcript changed.' },
  'session.cloudCopyChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "The cloud copy of a person's own session got a new record or state from its machine." },
  'session.executionChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A saved session or provider sub-agent execution changed.' },
  'exchange.updated': { owner: 'sessions', category: 'targeted', recovery: 'reload', description: 'Where an exchange to a session of this host stands, for the host of its sender; `readSessionExchanges` reads it again.' },
  'session.statusChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A provider session changed live status.' },
  'session.activityChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'What the agent does now inside a running turn changed.' },
  'session.readStateChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'The host updated the reader’s view of a session result.' },
  'session.suggestionsChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A suggestion on a session was made, sent, dismissed, or withdrawn.' },
  'setup.statusChanged': { owner: 'setup', category: 'targeted', recovery: 'reset', description: 'A host setup step changed status.' },
  'setup.logAppended': { owner: 'setup', category: 'stream', recovery: 'reset', description: 'A host setup step appended output.' },
  'voice.modelStatusChanged': { owner: 'voice', category: 'snapshot', recovery: 'reload', description: 'The host voice model changed status.' },
  'automation.changed': { owner: 'automations', category: 'delta', recovery: 'reload', description: 'A durable automation or its run state changed.' },
  'webhook.changed': { owner: 'webhooks', category: 'delta', recovery: 'reload', description: 'A webhook was saved or deleted.' },
  'apps.changed': { owner: 'apps', category: 'delta', recovery: 'reload', description: 'An app was deployed, changed, stopped, started, or deleted.' },
  'apps.dataChanged': { owner: 'apps', category: 'invalidation', recovery: 'reload', description: "A mutation changed an app's data." },
  'vault.changed': { owner: 'vault', category: 'invalidation', recovery: 'reload', description: 'A vault item or the 1Password state changed; `vaultList` reads it again.' },
  'apps.activity': { owner: 'apps', category: 'invalidation', recovery: 'reload', description: "An app's call log, runs, occurrences, or files changed." },
  'apps.signalOccurred': { owner: 'apps', category: 'stream', recovery: 'reload', description: 'An app emitted a signal, or the actions of an occurrence ended.' },
  'webhook.delivery': { owner: 'webhooks', category: 'delta', recovery: 'reload', description: 'A webhook delivery arrived or its actions finished.' },
  'provider.deviceCodeReceived': { owner: 'providers', category: 'targeted', recovery: 'reset', description: 'A provider sign-in produced a device code.' },
  'git.actionProgressed': { owner: 'git', category: 'targeted', recovery: 'reset', description: 'A stacked Git action changed phase.' },
  'skills.progressed': { owner: 'skills', category: 'targeted', recovery: 'reset', description: 'A skills clone or install made progress.' },
  'review.progressChanged': { owner: 'review', category: 'delta', recovery: 'reload', description: 'Review generation progress changed.' },
  'review.guideStatusChanged': { owner: 'review', category: 'delta', recovery: 'reload', description: 'A review guide changed status.' },
  'review.lensChanged': { owner: 'review', category: 'delta', recovery: 'reload', description: 'A review lens, its comments, or its job changed.' },
  'issues.invalidated': { owner: 'tasks', category: 'invalidation', recovery: 'reload', description: "The host's copy of one or more tasks, or a task's attachments, changed." },
  'issues.sourcesChanged': { owner: 'tasks', category: 'invalidation', recovery: 'reload', description: 'The host read task sources again; read their state again.' },
  'personHistory.changed': { owner: 'people', category: 'delta', recovery: 'reload', description: 'The recipient opened records on another client; merge the later times.' },
  'personalDocument.changed': { owner: 'people', category: 'invalidation', recovery: 'reload', description: "The recipient's own settings or agent profile on this host changed; read them again." },
  'projects.changed': { owner: 'projects', category: 'invalidation', recovery: 'reload', description: 'A project was saved or deleted on this host.' },
  'sharedProjects.changed': { owner: 'projects', category: 'invalidation', recovery: 'reload', description: "This host's copy of the organization's shared projects changed." },
  'folders.changed': { owner: 'projects', category: 'invalidation', recovery: 'reload', description: "This host's project list changed." },
  'outbox.changed': { owner: 'outbox', category: 'invalidation', recovery: 'reload', description: 'The host outbox changed; connected clients should drain it.' },
  'pr.changed': { owner: 'prs', category: 'delta', recovery: 'reload', description: 'PR sync saw pull requests, checks, or review requests change in one repository, or a list of it must be read again.' },
  'annotations.changed': { owner: 'annotations', category: 'delta', recovery: 'reload', description: 'Plan or work annotations changed.' },
  'works.changed': { owner: 'works', category: 'delta', recovery: 'reload', description: 'A work was created, deleted, or its record or content changed; read it again by id.' },
  'workLive.update': { owner: 'works', category: 'targeted', recovery: 'reset', description: 'A Yjs update to a work open live; the room applies it. A client that missed one opens the work again.' },
  'workLive.awareness': { owner: 'works', category: 'targeted', recovery: 'reset', description: "A cursor in a work open live moved, or a client left its room." },
  'workLive.state': { owner: 'works', category: 'targeted', recovery: 'reset', description: 'The agent edit lock on a work open live started or ended.' },
  'workReviews.changed': { owner: 'works', category: 'delta', recovery: 'reload', description: "A work's reviewers or review decisions changed; read the review again by work id." },
  'notifications.changed': { owner: 'notifications', category: 'invalidation', recovery: 'reload', description: "The recipient's notifications changed; read the first page again." },
  'attention.snapshotChanged': { owner: 'attention', category: 'snapshot', recovery: 'reload', description: 'The bounded attention list changed.' },
  'pr.guideStatusChanged': { owner: 'prs', category: 'delta', recovery: 'reload', description: 'A pull-request guide changed status.' },
  'usage.limitsChanged': { owner: 'usage', category: 'snapshot', recovery: 'reload', description: 'Provider subscription quota changed.' },
  'runningServers.changed': { owner: 'host', category: 'targeted', recovery: 'reset', description: 'The host running server list changed.' },
  'host.telemetry': { owner: 'host', category: 'targeted', recovery: 'reset', description: 'One read of the process tree.' },
  'host.loadChanged': { owner: 'host', category: 'targeted', recovery: 'reset', description: 'Whether work on the machine stalls changed: a severe cause started or ended.' },
  'metrics.turnsChanged': { owner: 'metrics', category: 'delta', recovery: 'reload', description: "A turn's Insights row was written: started or finished." },
  'metrics.insightPullChanged': { owner: 'metrics', category: 'snapshot', recovery: 'reload', description: 'A pull of turns other hosts ran started or ended.' },
  'connection.connectNeeded': { owner: 'connections', category: 'delta', recovery: 'reset', description: 'An agent tool needs the user to connect an external account.' },
  'connection.memberWorkspaceReady': { owner: 'connections', category: 'delta', recovery: 'reload', description: "A member's workspace on this host is ready: their Linux user and folders exist." },
  'browser.pageChanged': { owner: 'browser', category: 'delta', recovery: 'reload', description: 'A browser page changed target, viewport, host, or load state.' },
  'browser.libraryChanged': { owner: 'browser', category: 'delta', recovery: 'reload', description: 'Refresh the open browser library.' },
  'browser.pageClosed': { owner: 'browser', category: 'delta', recovery: 'reload', description: 'A browser page was closed.' },
  'browser.surfaceRequested': { owner: 'browser', category: 'targeted', recovery: 'reset', description: 'A browser page was explicitly asked to be given a client surface.' },
  'browser.profilesChanged': { owner: 'browser', category: 'snapshot', recovery: 'reload', description: "One person's named browser profiles in a project changed." },
  'host.sshProgress': { owner: 'connections', category: 'targeted', recovery: 'reset', description: 'A step of adding a machine over SSH; the request id names the add.' },
  'host.forwardedHostsChanged': { owner: 'connections', category: 'snapshot', recovery: 'reload', description: 'The forwarded hosts, or the state of a forward, changed; the payload is the whole list.' },
  'host.environmentNameChanged': { owner: 'connections', category: 'invalidation', recovery: 'reload', description: 'Read the environment name from the host capabilities.' },
  'host.projectsBaseDirectoryChanged': { owner: 'connections', category: 'invalidation', recovery: 'reload', description: 'Read the Projects folder from the host capabilities.' },
  'host.listChanged': { owner: 'connections', category: 'invalidation', recovery: 'reload', description: "The owner's host list changed; read it again." },
  'host.pairApprovalsChanged': { owner: 'connections', category: 'snapshot', recovery: 'reload', description: 'The open approval requests changed; the payload is the whole list.' },
  'device.stateChanged': { owner: 'devices', category: 'snapshot', recovery: 'reload', description: 'Device inventory, helper status, previews or control changed; the payload is the bounded snapshot.' },
  'device.surfaceRequested': { owner: 'devices', category: 'targeted', recovery: 'reset', description: 'A device was opened in a session and its surface may be revealed.' },
  'atlassian.oauthCompleted': { owner: 'atlassian', category: 'delta', recovery: 'reload', description: 'An Atlassian browser sign-in finished on this host.' },
  'provider-instances.changed': { owner: 'seats', category: 'invalidation', recovery: 'reload', description: 'Read the caller’s private provider instances again.' },
  'config.changed': { owner: 'config', category: 'snapshot', recovery: 'reload', description: 'This host config changed; every mounted client adopts the snapshot.' },
  'codeIntel.statusChanged': { owner: 'code-intel', category: 'snapshot', recovery: 'reload', description: 'A project code-intelligence index started, finished, failed, or went stale.' },
  'host.updateStatusChanged': { owner: 'updates', category: 'snapshot', recovery: 'reload', description: 'The host Solus release check or a provider release check changed state.' },
  'host.modelProfilesChanged': { owner: 'model-profiles', category: 'snapshot', recovery: 'reload', description: "This host's model list or its GitHub check changed state." },
  'share.changed': { owner: 'sharing', category: 'delta', recovery: 'reload', description: "A session's or work's owner or share list changed." },
  'host.seatChanged': { owner: 'seats', category: 'delta', recovery: 'reload', description: "A member's provider seat on this host changed state." },
  'host.agentAuthFinished': { owner: 'seats', category: 'targeted', recovery: 'reset', description: 'A Claude Design or MCP server sign-in in one seat ended.' },
  'integration.changed': { owner: 'integrations', category: 'invalidation', recovery: 'reload', description: 'An integration or its tool list changed; read it again by id. A list change (the MCP servers of a project changed) asks for integrationList again.' },
  'integration.connectionChanged': { owner: 'integrations', category: 'delta', recovery: 'reload', description: "One person's connection to an integration changed; recover through integrationConnectionList." },
  'integration.cliSetupChanged': { owner: 'integrations', category: 'delta', recovery: 'reload', description: "One person's setup of a cli integration changed; recover through integrationCliSetup with the action read." },
  'integration.discovered': { owner: 'integrations', category: 'targeted', recovery: 'reset', description: "One host's found MCP servers for one discovery; the discovery id names it." },
  'host.integrationAuthFinished': { owner: 'integrations', category: 'targeted', recovery: 'reset', description: "An integration sign-in in one person's scope ended." },
  'integration.connectNeeded': { owner: 'integrations', category: 'delta', recovery: 'reset', description: 'An integration tool needs the user to connect their account.' },
  'integration.customServerNeeded': { owner: 'integrations', category: 'delta', recovery: 'reset', description: 'An agent needs the address of a server that is not in the catalog.' },
  'integration.resourceWatchChanged': { owner: 'integrations', category: 'delta', recovery: 'reload', description: 'One resource watch of a session changed; recover through integrationResourceWatchList.' },
  'mcpTask.changed': { owner: 'integrations', category: 'delta', recovery: 'reload', description: "One MCP task of a session changed; recover through mcpTaskList." },
  'session.presenceChanged': { owner: 'presence', category: 'snapshot', recovery: 'reload', description: 'The people watching a session, or its active turn, changed.' },
  'work.presenceChanged': { owner: 'presence', category: 'snapshot', recovery: 'reload', description: 'The people who have one work open, or what they do there, changed.' },
  'host.presenceChanged': { owner: 'presence', category: 'snapshot', recovery: 'reload', description: 'The people connected to this host, or what they have focused, changed.' },
  'host.uplinkStatusChanged': { owner: 'uplink', category: 'snapshot', recovery: 'reload', description: "This host's registration, its link, or its tunnel changed state." },
  'host.accountChanged': { owner: 'uplink', category: 'snapshot', recovery: 'reload', description: 'The Solus account signed in on this host, or its name or email, changed; recover through hostAccountGet.' },
  'host.addressSharingChanged': { owner: 'uplink', category: 'snapshot', recovery: 'reload', description: "The owner's answer about sharing this host's address with the account, or that address, changed; recover through hostAddressSharingGet." },
  'host.organizationsChanged': { owner: 'uplink', category: 'snapshot', recovery: 'reload', description: "This host's organizations, their policies, or its Insights opt-ins changed." },
  'host.policyChanged': { owner: 'uplink', category: 'snapshot', recovery: 'reload', description: 'The policies that govern work on this host changed.' },
  'host.tailscaleServeChanged': { owner: 'connections', category: 'snapshot', recovery: 'reload', description: 'The Tailscale HTTPS state changed.' },
} as const satisfies Record<HostEventName, HostEventDefinition>

export const hostEventEnvelopeSchema = z.object({
  type: z.string(),
  payload: z.unknown(),
  occurredAt: z.number(),
})

export function isHostEvent(value: z.input<typeof hostEventEnvelopeSchema>): value is HostEvent {
  const parsed = hostEventEnvelopeSchema.safeParse(value)
  return parsed.success && parsed.data.type in HOST_EVENT_DEFINITIONS
}
