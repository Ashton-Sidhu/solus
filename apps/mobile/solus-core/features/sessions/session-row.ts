import type { SessionGroupStatus } from '@solus/client-core/session-groups'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { Project } from '@solus/contracts/projects'
import { sessionExecutionStatus } from '@solus/contracts/session-execution'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import { withLatestSessionRead, type SessionState, type SessionView } from '@solus/contracts/session-state'
import { sessionRecordStatusOf, type SessionRecord, type SessionStatus } from '@solus/contracts/types'
import { projectIconSourceOf, type ProjectIconSource } from '@solus/client-core/project-icon'
import type { SolusThreadShell } from '../threads/thread-directory'
import {
  resolveThreadListV2Status,
  threadFaviconRoot,
  threadProjectPath,
  type ThreadListV2Facts,
  type ThreadListV2Status,
} from '../threads/threadListV2'

export type SessionListStatus = ThreadListV2Status

export type SessionTurn = 'none' | 'active' | 'ended' | 'failed'

export function isShownPullRequest(link: SessionPullRequestLink): boolean {
  if (link.missing) return false
  const [host, owner, repo] = link.repository.split('/')
  return Boolean(host && owner && repo)
}

export interface SessionPlacement {
  readonly key: string
  readonly hostId: string
  readonly sessionId: string
  readonly folderPath: string
  readonly isListed: boolean
  readonly archivedAt: number | null
  readonly pinnedAt: number | null
  readonly settledAt: number | null
  readonly snoozedUntil: number | null
  readonly hasRaisedHand: boolean
  readonly groupStatus: SessionGroupStatus | null
  readonly isWorking: boolean
  readonly pinOrderKey: string | null
  readonly activeOrderKey: string | null
  readonly createdAt: number
  readonly completedAt: number | null
  readonly lastActivityAt: number
}

export interface SessionFolderFallback {
  readonly title: string
  readonly path: string
}

export interface SessionRow {
  readonly key: string
  readonly hostId: string
  readonly sessionId: string
  readonly hostLabel: string
  readonly record: SessionRecord
  readonly title: string
  readonly automationName: string | null | undefined
  readonly view: SessionView | null
  readonly state: SessionState | null
  readonly liveStatus: SessionStatus | undefined
  readonly status: SessionListStatus
  readonly statusSince: number | null
  readonly turn: SessionTurn
  readonly agentActivity: AgentActivity | undefined
  readonly isHostAway: boolean
  readonly isCloudOnly: boolean
  readonly folderFallback: SessionFolderFallback | null
  readonly project: ProjectIconSource | null
  readonly pullRequests: readonly SessionPullRequestLink[]
  readonly placement: SessionPlacement
}

export interface SessionRowContext {
  readonly facts: ThreadListV2Facts
  readonly awayHosts: ReadonlySet<string>
  readonly folderPathsOf: (hostId: string) => ReadonlySet<string> | undefined
  readonly automationName: (hostId: string, automationId: string) => string | undefined
  readonly projectOf: (hostId: string, projectId: string) => Project | undefined
}

interface RowInputs {
  readonly shell: SolusThreadShell
  readonly view: SessionView | null
  readonly state: SessionState | null
  readonly pinnedAt: number | null
  readonly automationName: string | null | undefined
  readonly liveStatus: SessionStatus | undefined
  readonly since: number | null
  readonly hasPendingQuestion: boolean
  readonly waitingForAgents: boolean
  readonly needsUserAction: boolean
  readonly agentActivity: AgentActivity | undefined
  readonly isHostAway: boolean
  readonly links: readonly SessionPullRequestLink[] | undefined
  readonly folderPath: string
  readonly project: Project | null
}

const ATTENTION_STATUS = {
  needs_approval: 'awaiting_plan',
  question: 'awaiting_input',
  finished: 'completed',
  failed: 'failed',
} as const

const NO_LINKS: readonly SessionPullRequestLink[] = []

const INPUT_FIELDS = [
  'shell', 'view', 'state', 'pinnedAt', 'automationName', 'liveStatus', 'since', 'hasPendingQuestion', 'needsUserAction',
  'waitingForAgents', 'agentActivity', 'isHostAway', 'links', 'folderPath', 'project',
] as const satisfies readonly (keyof RowInputs)[]

const PLACEMENT_FIELDS = [
  'folderPath', 'isListed', 'archivedAt', 'pinnedAt', 'settledAt', 'snoozedUntil', 'hasRaisedHand', 'groupStatus', 'isWorking',
  'pinOrderKey', 'activeOrderKey', 'createdAt', 'completedAt', 'lastActivityAt',
] as const satisfies readonly (keyof SessionPlacement)[]

function readInputs(shell: SolusThreadShell, context: SessionRowContext): RowInputs {
  const { key, hostId, record } = shell
  const { facts } = context
  const current = facts.views.get(key)
  const view = current ? withLatestSessionRead(current, record.view) : record.view ?? null
  const starter = record.startedBy
  const root = threadProjectPath(record)
  const folders = context.folderPathsOf(hostId)
  const reported = facts.executions?.get(key)
  const saved = record.execution
  const execution = reported && (!saved || reported.revision >= saved.revision) ? reported : saved
  const live = execution ? sessionExecutionStatus(execution) : facts.liveStatus.get(key)
  const attention = facts.attention?.get(key)
  const isAwaitingApproval = execution
    ? execution.awaitingApproval === true
    : facts.awaitingApprovals?.has(key) === true || attention?.kind === 'needs_approval'
  const delegatedApproval = execution?.delegatedRequest === 'permission' || execution?.delegatedRequest === 'plan'
  const needsApproval = (live === 'awaiting_input' && isAwaitingApproval)
    || (delegatedApproval && live !== 'awaiting_input' && !execution.hasPendingQuestion)
  return {
    shell,
    view,
    state: facts.states.get(key) ?? record.state ?? null,
    pinnedAt: facts.pins?.get(key)?.pinnedAt ?? null,
    automationName: starter?.kind === 'automation' ? context.automationName(hostId, starter.automationId) ?? null : undefined,
    liveStatus: needsApproval ? 'awaiting_plan' : live ?? (attention && ATTENTION_STATUS[attention.kind]),
    waitingForAgents: execution?.current?.waitingForAgents === true,
    since: execution?.current?.startedAt ?? execution?.lastTurn?.endedAt ?? facts.statusSince?.get(key) ?? attention?.since ?? null,
    hasPendingQuestion: execution
      ? execution.hasPendingQuestion === true || execution.delegatedRequest === 'question'
      : live === undefined ? record.hasPendingQuestion === true : facts.pendingQuestions?.has(key) === true,
    needsUserAction: execution?.needsUserAction === true || execution?.delegatedRequest === 'action',
    agentActivity: facts.agentActivity?.get(key),
    isHostAway: context.awayHosts.has(hostId),
    links: facts.pullRequests.get(key)?.items ?? record.pullRequests,
    folderPath: (folders?.has(record.projectPath) && !folders.has(root) ? record.projectPath : root) || '~',
    project: record.projectId ? context.projectOf(hostId, record.projectId) ?? null : null,
  }
}

function overridesSnooze(status: SessionListStatus, view: SessionView | null): boolean {
  if (status === 'approval' || status === 'input' || status === 'action') return true
  return status === 'failed' && view?.readState?.unread === 'failed'
}

function groupStatusOf(inputs: RowInputs, status: SessionListStatus): SessionGroupStatus | null {
  switch (status) {
    case 'approval': return 'approval'
    case 'input': return 'question'
    case 'action': return 'action'
    case 'limited': return 'limit'
    case 'working': return inputs.liveStatus === 'connecting' ? 'starting' : 'running'
    case 'waiting': return 'background'
    case 'failed': return overridesSnooze(status, inputs.view) ? 'error' : null
    case 'ready': return inputs.view?.readState?.unread ? 'finished' : null
  }
}

function placementOf(inputs: RowInputs, status: SessionListStatus, completedAt: number | null, held: SessionPlacement | undefined): SessionPlacement {
  const { shell: { key, hostId, record }, view, state } = inputs
  const next: SessionPlacement = {
    key,
    hostId,
    sessionId: record.sessionId,
    folderPath: inputs.folderPath,
    isListed: record.parentSessionId == null,
    archivedAt: view?.archivedAt ?? null,
    pinnedAt: inputs.pinnedAt,
    settledAt: view?.settledAt ?? state?.settledAt ?? null,
    snoozedUntil: view?.snoozedUntil ?? null,
    hasRaisedHand: overridesSnooze(status, inputs.view),
    groupStatus: groupStatusOf(inputs, status),
    isWorking: status === 'working' || (status === 'waiting' && !inputs.waitingForAgents),
    pinOrderKey: view?.pinOrderKey ?? null,
    activeOrderKey: view?.activeOrderKey ?? null,
    createdAt: record.createdAt,
    completedAt,
    lastActivityAt: record.lastActivityAt,
  }
  return held && PLACEMENT_FIELDS.every(field => held[field] === next[field]) ? held : next
}

export function createSessionRowBuilder() {
  const held = new Map<string, { inputs: RowInputs; row: SessionRow }>()
  const iconSources = new WeakMap<Project, ProjectIconSource>()
  const iconSourceOf = (project: Project): ProjectIconSource => {
    const kept = iconSources.get(project)
    if (kept) return kept
    const source = projectIconSourceOf(project)
    iconSources.set(project, source)
    return source
  }
  return {
    build(shell: SolusThreadShell, context: SessionRowContext): SessionRow {
      const inputs = readInputs(shell, context)
      const prior = held.get(shell.key)
      if (prior && INPUT_FIELDS.every(field => prior.inputs[field] === inputs[field])) return prior.row
      const { record } = shell
      const live = inputs.liveStatus
      const hasFailed = live === 'failed' || live === 'dead' || live === 'rate_limited'
      const isBusy = (live === undefined ? record.status : sessionRecordStatusOf(live)) === 'running' && !hasFailed
      const turn: SessionTurn = hasFailed ? 'failed' : isBusy ? 'active' : live === 'completed' || live === 'background' ? 'ended' : 'none'
      const status = resolveThreadListV2Status(record, live, inputs.hasPendingQuestion, inputs.needsUserAction)
      const completedAt = turn === 'ended' || turn === 'failed' ? inputs.since ?? record.lastActivityAt : null
      const fallbackPath = threadFaviconRoot(record, null)
      const row: SessionRow = {
        key: shell.key,
        hostId: shell.hostId,
        sessionId: record.sessionId,
        hostLabel: shell.hostLabel,
        record,
        title: record.customTitle || record.title || 'New session',
        automationName: inputs.automationName,
        view: inputs.view,
        state: inputs.state,
        liveStatus: live,
        status,
        statusSince: inputs.since,
        turn,
        agentActivity: inputs.agentActivity,
        isHostAway: inputs.isHostAway,
        isCloudOnly: shell.cloudOnly === true,
        folderFallback: fallbackPath === prior?.row.folderFallback?.path
          ? prior?.row.folderFallback ?? null
          : fallbackPath ? { title: hostPathBaseName(fallbackPath) || fallbackPath, path: fallbackPath } : null,
        project: inputs.project ? iconSourceOf(inputs.project) : null,
        pullRequests: inputs.links ?? NO_LINKS,
        placement: placementOf(inputs, status, completedAt, prior?.row.placement),
      }
      held.set(shell.key, { inputs, row })
      return row
    },
    retain(keys: { has(key: string): boolean }): void {
      for (const key of held.keys()) if (!keys.has(key)) held.delete(key)
    },
  }
}
