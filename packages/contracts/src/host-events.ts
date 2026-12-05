import type { PersonHistoryEntry } from './person-history'
import type { PersonalDocumentKind } from './settings'
import type { SessionHeadChanged } from './session-repositories'
import type { RunningServer } from './running-servers'
import type { PolicySet } from './policy'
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
import type { NotificationsChanged } from './notification-hub'
import type { WorkLiveAwarenessEvent, WorkLiveStateEvent, WorkLiveUpdateEvent } from './work-live'
import { z } from 'zod'

/**
 * Canonical contract for facts published by one Solus host to its clients.
 * Commands and queries remain RPC methods; native shell signals stay local.
 */
export interface HostEventMap {
  'git.checkoutChanged': CheckoutChange
  'session.eventReceived': { sessionId: string; event: WireNormalizedEvent; cursor?: string }
  'session.errorReceived': { sessionId: string; error: EnrichedError }
  'session.indexChanged': SessionIndexUpdatedEvent
  'session.forkCreated': { sessionId: string }
  'session.titleChanged': SessionTitleChangedEvent
  'session.headChanged': SessionHeadChanged
  /** This session was read, or returned to unread, on some client. Every other
   *  mounted surface adopts the boundary so reading on one device clears the
   *  indicator on the rest. `viewedAt` is null when the session is unread. */
  'session.readStateChanged': { sessionId: string; viewedAt: number | null }
  /** A suggestion on this session was made, sent, dismissed, or withdrawn. Clients read `sessionSuggestions`. */
  'session.suggestionsChanged': { sessionId: string }
  /** The pull requests linked to this session changed, or PR sync saw one of
   *  them change. Clients read `sessionPullRequestsList` for the session. */
  'session.pullRequestsChanged': { sessionId: string }
  /** What the session produced or linked changed: a pull request, a work, a
   *  file, or an automation (docs/plans/session-artifacts.md). Clients read
   *  `sessionArtifactsList` for the session. */
  'session.artifactsChanged': { sessionId: string }
  /** What the session, or a session below it, did changed: a turn, a tool
   *  call, a sub-agent, or a checkpoint (docs/plans/session-digests.md). At
   *  most once every few seconds while a turn runs. Clients read `sessionTree`
   *  for the session. */
  'session.digestChanged': { sessionId: string }
  'session.providerChanged': { sessionId: string }
  /** The session was settled or made active. `state` is its state now. */
  'session.stateChanged': { sessionId: string; state: SessionState }
  /** One person archived, returned, snoozed, or woke a session. Only that
   *  person's connections hear it; `view` is their view now. */
  'session.viewChanged': { sessionId: string; view: SessionView }
  /** The changes to one caller's session list after their cursor. Each client gets its own payload. */
  'sessionShell.changed': import('./session-shell').SessionShellChanges
  /** `agentSessionId` is a correlation attribute, not a second address: the
   *  picker and agent-conversation cards hold only a provider thread id. */
  'session.transcriptChanged': { sessionId: string }
  /** `hasPendingQuestion` is set while a question that does not block the turn
   *  waits for the person: the session needs input whatever its status. Absent means none.
   *  `awaitingApproval` is set while the status is `awaiting_input` and the newest
   *  input that waits is a permission request, not a question. Absent means a question.
   *  `delegatedRequest` is what a session this one started, at any depth, waits
   *  on the person for. Absent means none waits. */
  'session.executionChanged': { sessionId: string; toolId?: string; runnerHostId?: string; execution: import('./session-execution').SessionExecution }
  'exchange.updated': import('./session-exchange').ExchangeUpdate
  'session.statusChanged': { sessionId: string; agentSessionId: string | null; status: SessionStatus; at: number; hasPendingQuestion?: true; awaitingApproval?: true; delegatedRequest?: import('./session-execution').DelegatedRequest }
  /** What the agent does now inside a running turn, from its top-level events
   *  only. At most one for each session in 250 ms; null when the turn settled.
   *  Live only: a client that reconnects knows none until the next one
   *  (docs/plans/session-state-marks.md). */
  'session.activityChanged': { sessionId: string; activity: AgentActivity | null; at: number }
  'setup.statusChanged': SetupStatusEvent
  'setup.logAppended': SetupLogEvent
  'voice.modelStatusChanged': VoiceModelStatus
  'automation.changed': AutomationsChangedEvent
  'webhook.changed': WebhookChangedEvent
  /** An app was deployed, changed, stopped, started, or deleted (docs/plans/apps.md). */
  'apps.changed': AppsChangedEvent
  /** A mutation changed an app's data: each open UI of the app runs its queries again. */
  'apps.dataChanged': { appId: string }
  /** An app's call log, runs, occurrences, or files changed: a Manage page reads its open section again. At most one for each app in 500 ms. */
  'apps.activity': AppActivityEvent
  /** One occurrence of an app's signal, when the app emits it and again when its actions end: the live tail of the Signals section. */
  'apps.signalOccurred': AppSignalOccurredEvent
  /** An item of the vault was made, changed, or deleted, or the 1Password state changed (docs/plans/password-vault.md). No values. */
  'vault.changed': VaultChangedEvent
  /** A short summary of one delivery, never the body (docs/plans/webhooks.md §5). */
  'webhook.delivery': WebhookDeliverySummary
  'provider.deviceCodeReceived': DeviceCodePrompt
  'git.actionProgressed': GitActionProgressEvent
  /** What one skills call does now: a clone of a repository, or the stages of an install. Only to the client that made the call. */
  'skills.progressed': SkillProgressEvent
  'review.progressChanged': ReviewProgressEvent
  'review.guideStatusChanged': ReviewGuideStatusEvent
  'review.lensChanged': ReviewLensChangedEvent
  /** A task changed. `taskId` names it; no id means many tasks changed at
   *  once (a bulk sync, an import, a delete), so clients read everything. */
  'issues.invalidated': { issueId?: string }
  /** The recipient opened these records on another client (docs/plans/person-state.md).
   *  Delivered only to that person's connections; a client keeps the later time of each. */
  'personHistory.changed': { entries: PersonHistoryEntry[] }
  /** The recipient's own copy of a personal document on this host changed (docs/plans/personal-settings-source.md).
   *  Delivered only to that person's connections; a client that shows this host's copy reads it again. */
  'personalDocument.changed': { kind: PersonalDocumentKind }
  /** The host read these task sources again, or one of them changed health.
   *  Clients that show a source it names read `issuesList` with their sources again. */
  'issues.sourcesChanged': { sourceKeys: string[] }
  'workspaceProjects.changed': Record<string, never>
  /** A codebase was saved or deleted on this host. Clients read `codebaseList` again. */
  'codebases.changed': Record<string, never>
  /** This host's project list changed: a folder was added, untracked or
   *  deleted, or its last use moved. Clients read `listProjects` again. */
  'projects.changed': Record<string, never>
  /** This host's outbox gained, lost, or failed an op. Connected clients react
   *  by draining (`outboxList` → apply on the owner host → `outboxAck`). */
  'outbox.changed': Record<string, never>
  /** PR sync saw a pull request change, or a write changed one. Carries only
   *  what changed. */
  'pr.changed': PrSyncChange
  'annotations.changed': AnnotationsChanged
  /** One work was created or changed, after the write committed. `version` is
   *  the record version (`updatedAt`, the HTTP ETag); `contentVersion` is the
   *  body's own version. No content: a reader that needs the body reads the
   *  work by id. Delivered only to principals that can open the work.
   *  `deleted` marks the work's deletion; the versions are its last ones. */
  'works.changed': { workId: string; version: string; contentVersion: number; deleted?: true }
  /** One work's reviewers or decisions changed. Delivered to everyone who can
   *  open the work; the review is read again with `workReviewGet`. */
  'workReviews.changed': WorkReviewsChanged
  /** The caller's own notifications changed at this home. Delivered only to the
   *  recipient's connections; they read the first page again. */
  'notifications.changed': NotificationsChanged
  /** Live editing: sent only to the clients in the work's room, never stored as events. */
  'workLive.update': WorkLiveUpdateEvent
  'workLive.awareness': WorkLiveAwarenessEvent
  'workLive.state': WorkLiveStateEvent
  'attention.snapshotChanged': { entries: AttentionEntry[] }
  'pr.guideStatusChanged': PrGuideStatusEvent
  'usage.limitsChanged': { snapshots: AgentUsageLimits[] }
  /** One read of the process tree. */
  'host.telemetry': HostTelemetryEvent
  /** The machine load of `hostLoadWatch` changed. Sent only to the clients that watch it. */
  'host.loadChanged': HostLoad
  'runningServers.changed': { servers: RunningServer[]; error: string | null }
  /** A turn's row in the Insights record was written: open when the turn
   *  starts, finished when it ends. Sent after the write, so a client that reads
   *  on it sees the new row. `status` is 'unknown' while the turn runs. */
  'metrics.turnsChanged': { traceId: string; sessionId: string | null; status: 'ok' | 'error' | 'interrupted' | 'unknown' }
  /** A pull of turns other hosts ran started or ended (docs/plans/insights-across-hosts.md). */
  'metrics.insightPullChanged': InsightPullState
  /** An agent tool found a connection missing and its turn is waiting on it.
   *  One event for every provider: the card, the dismissal, and the continue
   *  are the same work regardless of which account is missing. */
  'connection.connectNeeded': ConnectionConnectNeeded
  /** The host finished making this member's Linux user and folders (docs/plans/member-isolation.md §8.1): only their connections hear it. */
  'connection.memberWorkspaceReady': { userId: string }
  /** One browser page's server-owned state changed. Per-page rather than a full
   *  list: a page changes on every navigation, and the list is unbounded. */
  'browser.pageChanged': { page: BrowserPage }
  'browser.pageClosed': { browserPageId: string }
  /** A page has no surface and someone explicitly asked for one — an agent
   *  calling `browserOpen` with `requestSurface`. Desktop clients answer by
   *  opening the browser pane onto that page, but only beside the session that
   *  asked (`sessionId`), never over a conversation the user is reading. */
  'browser.surfaceRequested': { browserPageId: string; sessionId?: string }
  /** One project's named browser profiles changed. Whole set rather than a
   *  delta: the list is a handful of rows, and two mounted clients offering
   *  different identities for one project is the failure to avoid. */
  /** `ownerKey` is the person the profiles belong to: only their connections hear it. */
  'browser.profilesChanged': { ownerKey: string; profiles: BrowserProfileSet }
  /** The whole device snapshot. Bounded: hosts, devices and previews are capped. A
   *  client that sees a revision lower than one it holds ignores it; after a
   *  reconnect it reads `deviceState`. Never carries frames or credentials. */
  'device.stateChanged': { state: DeviceState }
  /** One step of adding a machine over SSH (docs/plans/host-routes.md D6). */
  'host.sshProgress': SshAddProgress
  /** The hosts this host forwards to, and the state of each forward (D7). */
  'host.forwardedHostsChanged': { hosts: ForwardedHost[] }
  /** The owner's host list changed (plans/031 D7). It names nothing: the owner reads it again with `hostListRead`. */
  'host.listChanged': Record<string, never>
  /** The open approval requests changed; the payload is the whole list. Only principals with `host.local.reach` hear it. */
  'host.pairApprovalsChanged': { approvals: PairApprovalRequest[] }
  /** An agent or user opened a device in a session; clients showing that session may reveal it. */
  'device.surfaceRequested': { sessionId: string; devicePreviewId: string; openedBy: 'user' | 'agent' }
  'atlassian.oauthCompleted': AtlassianOAuthCompleted
  /** This host's config changed. Every mounted client adopts it, so two
   *  windows or two devices cannot end a turn showing different settings. */
  'provider-instances.changed': Record<string, never>
  'config.changed': HostConfigSnapshot
  /** A project's code-intelligence indexes changed state on this host. */
  'codeIntel.statusChanged': CodeIntelStatus
  /** This host's Solus or provider update check changed. The whole status: it
   *  is a handful of fields, and a diff would be more code than the payload. */
  'host.updateStatusChanged': HostUpdateStatus
  /** This host's model list changed, or a check of GitHub started or ended. The
   *  whole status: clients put the list in effect as soon as it arrives. */
  'host.modelProfilesChanged': ModelProfilesStatus
  /** A session's or work's owner or share list changed. Sent to everyone who could
   *  see it before or after; the list itself is re-read with `shareGet`. */
  'share.changed': ShareChangedEvent
  /** One member's seat for one provider changed state. Delivered to that member's
   *  clients only; the list is re-read with `seatList`. */
  'host.seatChanged': SeatChangedEvent
  /** A Claude Design or MCP server sign-in ended. Delivered to the clients of the seat that started it. */
  'host.agentAuthFinished': AgentAuthFinishedEvent
  /** An integration was created, updated, or removed, or its tool list changed. Read it again by id. */
  'integration.changed': IntegrationChangedEvent
  /** One person's connection to an integration changed. Delivered to that person's clients only. */
  'integration.connectionChanged': IntegrationConnectionChangedEvent
  /** One person's setup of a `cli` integration changed. Delivered to that person's clients only. */
  'integration.cliSetupChanged': AtlassianCliSetupChangedEvent
  /** One host's answer to an MCP discovery. Delivered to the client that started the discovery only. */
  'integration.discovered': IntegrationDiscoveredEvent
  /** An integration sign-in ended. Delivered to the clients of the person who started it. */
  'host.integrationAuthFinished': IntegrationAuthFinishedEvent
  /** An integration tool needs the user to connect their account. */
  'integration.connectNeeded': IntegrationConnectNeeded
  /** An agent needs the address of a server that is not in the catalog. */
  'integration.customServerNeeded': IntegrationCustomServerNeeded
  /** One resource watch of a session changed (mcp-first-class.md §11.5). Delivered to the clients that may read the session. */
  'integration.resourceWatchChanged': ResourceWatchChangedEvent
  /** One MCP task of a session changed (mcp-first-class.md §12.5). Delivered to the clients that may read the session. */
  'mcpTask.changed': McpTaskChangedEvent
  /** Who is watching one session, and whose turn is running. The whole room each
   *  time: a handful of rows, and two clients disagreeing about who is present is
   *  the failure to avoid. Delivered to the session's watchers. */
  'session.presenceChanged': SessionPresenceSnapshot
  /** Who is connected to this host and what each of them has focused. Delivered to
   *  every admitted client but a guest, who is never told about the host. */
  'host.presenceChanged': HostPresenceSnapshot
  /** Who has one work open. Delivered to the guests on that work's link, who
   *  never get the host room. */
  'work.presenceChanged': WorkPresenceSnapshot
  /** This host's cloud link changed: linked, unlinked, or the tunnel came up or
   *  went down. The whole status, as `uplinkStatus` answers it: linking returns
   *  before the connector registers, so the row that just linked hears "online" here. */
  'host.uplinkStatusChanged': UplinkStatus
  /** This host's standing changed: linked or unlinked, an organization shared or withdrawn, a policy edited, an opt-in
   *  changed. The whole status, as `hostOrganizations` answers it. */
  'host.organizationsChanged': HostOrganizationsStatus
  /** The policies that govern work on this host changed (plans/030 §5.2). The whole summary, as `hostPolicy` answers it. */
  'host.policyChanged': PolicySet
  'host.tailscaleServeChanged': TailscaleServeStatus
}

export type HostEventName = keyof HostEventMap

/** A distributive union that preserves each event name's payload type. */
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

/** Runtime catalog for boundary validation and human discovery. */
export const HOST_EVENT_DEFINITIONS = {
  'git.checkoutChanged': { owner: 'git', category: 'delta', recovery: 'reload', description: 'Checkout identity changed; recover through checkoutSnapshot.' },
  'session.eventReceived': { owner: 'sessions', category: 'targeted', recovery: 'reset', description: 'A normalized provider event arrived for a watched session.' },
  'session.errorReceived': { owner: 'sessions', category: 'targeted', recovery: 'reset', description: 'An enriched provider error arrived for a watched session.' },
  'session.forkCreated': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A response fork is available before its first prompt.' },
  'session.indexChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A provider session index changed.' },
  'session.titleChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A persisted session title changed.' },
  'session.headChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'The cloud session repository facts changed.' },
  'session.pullRequestsChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "A session's pull request links changed." },
  'session.artifactsChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "A session's artifacts changed: a pull request, work, file, or automation was linked or unlinked." },
  'session.digestChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: "What a session, or a session below it, did changed: a turn, a tool call, a sub-agent, or a checkpoint." },
  'session.providerChanged': { owner: 'sessions', category: 'invalidation', recovery: 'reload', description: 'A session switched providers and its indexed lineage is ready.' },
  'session.stateChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A session was settled or made active.' },
  'sessionShell.changed': { owner: 'sessions', category: 'targeted', recovery: 'reset', description: "Changes to one person's session list after their cursor; a gap asks for `sessionShellOpen` again." },
  'session.viewChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: "One person's view of a session changed: archived, returned, snoozed, or woken." },
  'session.transcriptChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'The cloud transcript changed.' },
  'session.executionChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A saved session or provider sub-agent execution changed.' },
  'exchange.updated': { owner: 'sessions', category: 'targeted', recovery: 'reload', description: 'Where an exchange to a session of this host stands, for the host of its sender; `readSessionExchanges` reads it again.' },
  'session.statusChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A provider session changed live status.' },
  'session.activityChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'What the agent does now inside a running turn changed.' },
  'session.readStateChanged': { owner: 'sessions', category: 'delta', recovery: 'reload', description: 'A session was read or returned to unread on some client.' },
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
  'workspaceProjects.changed': { owner: 'projects', category: 'invalidation', recovery: 'reload', description: "The organization's project directory changed." },
  'codebases.changed': { owner: 'codebases', category: 'invalidation', recovery: 'reload', description: 'A codebase was saved or deleted on this host.' },
  'projects.changed': { owner: 'projects', category: 'invalidation', recovery: 'reload', description: "This host's project list changed." },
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
  'browser.pageClosed': { owner: 'browser', category: 'delta', recovery: 'reload', description: 'A browser page was closed.' },
  'browser.surfaceRequested': { owner: 'browser', category: 'targeted', recovery: 'reset', description: 'A browser page was explicitly asked to be given a client surface.' },
  'browser.profilesChanged': { owner: 'browser', category: 'snapshot', recovery: 'reload', description: "One person's named browser profiles in a project changed." },
  'host.sshProgress': { owner: 'connections', category: 'targeted', recovery: 'reset', description: 'A step of adding a machine over SSH; the request id names the add.' },
  'host.forwardedHostsChanged': { owner: 'connections', category: 'snapshot', recovery: 'reload', description: 'The forwarded hosts, or the state of a forward, changed; the payload is the whole list.' },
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
  'integration.changed': { owner: 'integrations', category: 'invalidation', recovery: 'reload', description: 'An integration or its tool list changed; read it again by id.' },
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
