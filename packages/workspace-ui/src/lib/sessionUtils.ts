import { sessionExecutionStatus, type SessionExecution } from '@solus/contracts/session-execution'
import {
    MessageCircleQuestionMark as InputIcon,
    CircleUserRound as ActionIcon,
    ShieldAlert as ApprovalIcon,
    FileText as FileTextIcon,
    CircleCheck as CheckCircleIcon,
    CircleX as XCircleIcon,
    Clock as ClockIcon,
  } from "@lucide/svelte";
  import type { AttentionKind } from '@solus/contracts/attention-types'
  import type { AgentActivity } from '@solus/contracts/agent-activity'
  import { DOT_MARK_FOR_ACTIVITY, type DotMarkName } from '@solus/client-core/dot-marks'
  import type { HostReadiness } from '@solus/client-core/host-readiness'
  import type { IssueSessionLink } from '@solus/contracts/task-types'
import { serverConnections } from '@solus/client-core/server-connections'
import type { Tab, Session, SessionMeta, SessionStatus, Plan } from '@solus/contracts/types'
import type { TabGroupMode } from '../contexts'
import { sessionListStore } from '../contexts/workspace/session-list.store.svelte'
import { checkoutGit, checkoutPlace, runHost } from '../contexts/workspace/run-location'
import { isInsideHostPath } from '@solus/contracts/host-path'

export type PickerEntry =
  | { kind: 'open'; tabId: string; tab: Tab; session: Session }
  | { kind: 'history'; meta: SessionMeta }

export type StatusMarkVisual =
  | { kind: 'glyph'; component: any; color: string }
  | { kind: 'dot'; mark: DotMarkName; color: string }

export type AttentionState = 'action' | 'awaiting' | 'approval' | 'awaiting_plan' | 'error' | 'unread' | 'starting' | 'running' | 'background' | 'limited' | null

function waitingAttention(sess: Session): 'approval' | 'awaiting' | null {
  if (sess.questionQueue.some((request) => !request.expired)) return 'awaiting'
  if (sess.permissionQueue.some((request) => !request.expired)) return 'approval'
  return null
}

export function isPathUnderRoot(path: string | undefined, root: string): boolean {
  if (!path) return false
  return isInsideHostPath(root, path)
}

export function matchesOpenProjects(path: string | undefined, roots: string[]): boolean {
  return roots.some((r) => isPathUnderRoot(path, r))
}

function hasPendingPlanQuestion(plans: Record<string, Plan>): boolean {
  for (const id in plans) {
    const p = plans[id]
    if (p?.status === 'pending' && p.questionId) return true
  }
  return false
}

export function delegatedAttention(execution: SessionExecution | undefined): 'approval' | 'awaiting' | 'awaiting_plan' | 'action' | null {
  switch (execution?.delegatedRequest) {
    case 'permission': return 'approval'
    case 'question': return 'awaiting'
    case 'plan': return 'awaiting_plan'
    case 'action': return 'action'
    default: return null
  }
}

export function getAttentionState(sess: Session, plans?: Record<string, Plan>, execution?: SessionExecution, unread = !!sessionListStore.stateFor(sess.id)?.readState?.unread): AttentionState {
  const status = execution ? sessionExecutionStatus(execution) : sess.status
  if (status === 'awaiting_plan') return 'awaiting_plan'
  if (status === 'awaiting_input') return (execution ? execution.awaitingApproval ? 'approval' : 'awaiting' : waitingAttention(sess)) ?? 'awaiting'
  if (execution?.hasPendingQuestion) return 'awaiting'
  const waiting = waitingAttention(sess)
  if (waiting) return waiting
  if (plans && hasPendingPlanQuestion(plans)) {
    for (let i = sess.messages.length - 1; i >= 0; i--) {
      const m = sess.messages[i]
      if (m.role !== 'plan' || !m.planId) continue
      const p = plans[m.planId]
      if (p?.status === 'pending' && p.questionId) return 'awaiting_plan'
    }
  }
  const delegated = delegatedAttention(execution)
  if (delegated) return delegated
  if (execution?.needsUserAction || (!execution && sess.backgroundTasks?.some(task => task.needsUserAction))) return 'action'
  if (status === 'rate_limited') return 'limited'
  if (status === 'connecting') return 'starting'
  if (status === 'running') return 'running'
  return settledAttention(status, unread)
}

function settledAttention(status: SessionStatus, hasUnread: boolean): AttentionState {
  if (status === 'background') return 'background'
  if (!hasUnread) return null
  if (status === 'failed' || status === 'dead') return 'error'
  if (status === 'completed') return 'unread'
  return null
}

export function sessionLimitResetsAt(sess: Pick<Session, 'status' | 'rateLimitInfo'>): number | null {
  if (sess.status !== 'rate_limited') return null
  const resetsAt = sess.rateLimitInfo?.resetsAt
  return resetsAt ? resetsAt * 1000 : null
}

export function formatResetClock(resetsAt: number, now = Date.now()): string {
  const time = new Date(resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (new Date(resetsAt).toDateString() === new Date(now).toDateString()) return time
  return `${new Date(resetsAt).toLocaleDateString([], { weekday: 'short' })} ${time}`
}

export function formatLimitReset(resetsAt: number): string {
  return `resets ${formatResetClock(resetsAt)}`
}

export interface LiveMarkFacts {
  activity?: AgentActivity | null
  isHostOffline?: boolean
}

const ACTIVITY_LABELS = {
  think: 'the agent is thinking',
  read: 'the agent is reading files',
  edit: 'the agent is editing files',
  run: 'the agent is running a command',
  search: 'the agent is searching',
  reply: 'the agent is writing a reply',
  other: 'the agent is working',
} satisfies Record<AgentActivity, string>

export function isHostUnreachable(readiness: HostReadiness | null | undefined): boolean {
  return readiness === 'reconnecting' || readiness === 'unreachable' || readiness === 'refused' || readiness === 'gone'
}

export function isLiveAttention(state: AttentionState): boolean {
  return state === 'starting' || state === 'running' || state === 'background'
}

export function attentionLabel(state: AttentionState, limitResetsAt?: number | null, live: LiveMarkFacts = {}): string {
  if (live.isHostOffline && isLiveAttention(state)) return 'the host is offline, so this state can be old'
  if (state === 'action') return 'Needs you · a background task is waiting for you'
  if (state === 'awaiting') return 'needs input: the agent asks a question'
  if (state === 'approval') return 'needs approval: the agent asks for permission'
  if (state === 'awaiting_plan') return 'waiting for plan'
  if (state === 'limited') return limitResetsAt ? `rate limited, ${formatLimitReset(limitResetsAt)}` : 'rate limited'
  if (state === 'error') return 'error'
  if (state === 'unread') return 'finished'
  if (state === 'starting') return 'the agent is starting'
  if (state === 'running') return ACTIVITY_LABELS[live.activity ?? 'other']
  if (state === 'background') return 'background task running'
  return ''
}

export function attentionStateForKind(kind: AttentionKind): AttentionState {
  switch (kind) {
    case 'needs_approval':
      return 'approval'
    case 'question':
      return 'awaiting'
    case 'failed':
      return 'error'
    case 'finished':
      return 'unread'
  }
}

export function liveDotMark(state: AttentionState, live: LiveMarkFacts = {}): DotMarkName | null {
  if (!isLiveAttention(state)) return null
  if (live.isHostOffline) return 'offline'
  if (state === 'starting') return 'starting'
  if (state === 'background') return 'background'
  return live.activity ? DOT_MARK_FOR_ACTIVITY[live.activity] : 'working'
}

export function getAttentionMark(state: AttentionState, live: LiveMarkFacts = {}): StatusMarkVisual | null {
  const dot = liveDotMark(state, live)
  if (dot) return { kind: 'dot', mark: dot, color: dot === 'offline' ? 'var(--muted-foreground)' : 'var(--solus-status-working)' }
  if (state === 'action') return { kind: 'glyph', component: ActionIcon, color: 'var(--primary)' }
  if (state === 'awaiting') return { kind: 'glyph', component: InputIcon, color: 'var(--primary)' }
  if (state === 'approval') return { kind: 'glyph', component: ApprovalIcon, color: 'var(--primary)' }
  if (state === 'awaiting_plan') return { kind: 'glyph', component: FileTextIcon, color: 'var(--primary)' }
  if (state === 'limited') return { kind: 'glyph', component: ClockIcon, color: 'var(--warning)' }
  if (state === 'error') return { kind: 'glyph', component: XCircleIcon, color: 'var(--destructive)' }
  if (state === 'unread') return { kind: 'glyph', component: CheckCircleIcon, color: 'var(--solus-status-complete)' }
  return null
}

export function hasSessionStarted(
  session: Pick<Session, 'agentSessionId' | 'messages' | 'status'> | undefined,
): boolean {
  return (
    !!session &&
    (session.agentSessionId !== null || session.messages.length > 0 || session.status !== 'idle')
  )
}

export function sessionTitle(sess: Session): string {
  if (sess.title && sess.title !== 'New Tab') return sess.title
  for (let i = 0; ; i++) {
    const m = sess.messages[i]
    if (!m) return 'New session'
    if (m.role === 'user' && m.content)
      return m.content.replace(/\s+/g, ' ').slice(0, 80)
  }
}

export function sessionName(
  sess: Session,
  automationName: (automationId: string, serverId: string | null | undefined) => string | undefined,
): string {
  const automationId = sess.startedBy?.kind === 'automation' ? sess.startedBy.automationId : undefined
  return (automationId && automationName(automationId, runHost(sess.run))) || sessionTitle(sess)
}

export function formatTimeAgoFromTimestamp(ts: number): string | null {
  if (!ts) return null
  const diff = Date.now() - ts
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatAbsoluteTimestamp(ts: number): string | null {
  if (!ts) return null
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function branchKeyFor(sess: Session | undefined): string {
  const root = checkoutGit(sess?.run)?.repoRoot ?? checkoutPlace(sess?.run)?.path ?? '~'
  const branch = checkoutGit(sess?.run)?.branch ?? 'no branch'
  const worktreeSuffix = checkoutGit(sess?.run)?.worktreePath ? ' (worktree)' : ''
  return `${root}::${branch}${worktreeSuffix}`
}

export function getStatusLabel(status: SessionStatus): string | null {
  if (status === 'awaiting_input') return 'Waiting'
  if (status === 'awaiting_plan') return 'Plan review'
  if (status === 'rate_limited') return 'Rate limited'
  if (status === 'connecting') return 'Connecting'
  if (status === 'running') return 'Running'
  if (status === 'failed' || status === 'dead') return 'Error'
  if (status === 'completed') return 'Completed'
  if (status === 'background') return 'Background task'
  if (status === 'interrupted') return 'Stopped'
  return null
}

export type StatusGroupKey = 'waiting' | 'rate-limited' | 'running' | 'completed' | 'error' | 'idle'

export const STATUS_GROUP_ORDER: StatusGroupKey[] = [
  'waiting', 'rate-limited', 'running', 'completed', 'error', 'idle'
]

export const STATUS_GROUP_LABELS = {
  'waiting': 'Waiting for input',
  'rate-limited': 'Rate limited',
  'running': 'Running',
  'completed': 'Completed',
  'error': 'Error',
  'idle': 'Idle',
} satisfies Record<StatusGroupKey, string>

export function getStatusGroupKey(sess: Session, plans?: Record<string, Plan>): StatusGroupKey {
  const attention = getAttentionState(sess, plans)
  if (attention === 'action' || attention === 'awaiting' || attention === 'approval' || attention === 'awaiting_plan') return 'waiting'
  if (attention === 'limited') return 'rate-limited'
  if (attention === 'running' || attention === 'starting') return 'running'
  if (attention === 'error') return 'error'
  if (sess.status === 'completed' || sess.status === 'background') return 'completed'
  return 'idle'
}

export type UnreadGroupKey = 'unread' | 'read'

export const UNREAD_GROUP_ORDER: UnreadGroupKey[] = ['unread', 'read']

export const UNREAD_GROUP_LABELS = {
  'unread': 'Unread',
  'read': 'Read',
} satisfies Record<UnreadGroupKey, string>

export function getUnreadGroupKey(sess: Session, plans?: Record<string, Plan>): UnreadGroupKey {
  return getAttentionState(sess, plans) === 'unread' ? 'unread' : 'read'
}

export type TabGroupSection = { key: string; tabIds: string[] }
export type TabResolver = (tabId: string) => { sess: Session; tab: Tab } | null

interface TabGroupDefinition {
  order: readonly string[]
  keyOf: (sess: Session, plans?: Record<string, Plan>) => string
}

const GROUP_DEFS = {
  status: { order: STATUS_GROUP_ORDER, keyOf: getStatusGroupKey },
  unread: { order: UNREAD_GROUP_ORDER, keyOf: getUnreadGroupKey },
} satisfies Record<'status' | 'unread', TabGroupDefinition>

export function buildTabSections(
  tabIds: string[],
  mode: TabGroupMode,
  resolve: TabResolver,
  plans?: Record<string, Plan>,
): TabGroupSection[] {
  if (mode === 'flat') return [{ key: 'flat', tabIds }]
  const { order, keyOf } = GROUP_DEFS[mode]
  const groups = new Map<string, string[]>()
  for (const tabId of tabIds) {
    const r = resolve(tabId)
    if (!r) continue
    const key = keyOf(r.sess, plans)
    let arr = groups.get(key)
    if (!arr) {
      arr = []
      groups.set(key, arr)
    }
    arr.push(tabId)
  }
  const result: TabGroupSection[] = []
  for (const key of order) {
    const arr = groups.get(key)
    if (arr && arr.length > 0) result.push({ key, tabIds: arr })
  }
  return result
}

export function formatMessageTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function findOpenTabForSession(
  sessionId: string,
  tabs: Record<string, Tab>,
  sessions: Record<string, Session>,
  tabOrder: string[],
  provider?: SessionMeta['provider'],
  serverId?: string,
): string | null {
  for (const tabId of tabOrder) {
    const tab = tabs[tabId]
    if (!tab) continue
    const sess = sessions[tab.sessionId]
    if (!sess) continue
    if (provider && sess.run.provider !== provider) continue
    if (serverId && runHost(sess.run) !== serverId) continue
    if (tab.sessionId === sessionId) return tabId
  }
  return null
}

export interface OpenSessionLookup {
  tabs: Record<string, Tab>
  sessions: { byId: Record<string, Session> }
  tabOrder: string[]
  sessionFor(tabId: string): Session | undefined
}

export function openSessionFor(
  sessionId: string,
  serverId: string | null,
  workspace: OpenSessionLookup,
): { tabId: string; tab: Tab; session: Session } | null {
  const tabId = findOpenTabForSession(
    sessionId,
    workspace.tabs,
    workspace.sessions.byId,
    workspace.tabOrder,
    undefined,
    serverId ?? undefined,
  )
  if (!tabId) return null
  const tab = workspace.tabs[tabId]
  const session = workspace.sessionFor(tabId)
  return tab && session ? { tabId, tab, session } : null
}

export function liveSessionTitle(
  sessionId: string,
  serverId: string | null,
  workspace: OpenSessionLookup,
): string | null {
  const open = openSessionFor(sessionId, serverId, workspace)
  return open ? sessionTitle(open.session) : null
}

export function sessionDisplayName(input: {
  link: Pick<IssueSessionLink, 'sessionId' | 'sessionTitle'>
  liveTitle?: string | null
  taskTitle?: string | null
}): string {
  return (
    input.liveTitle?.trim() ||
    input.link.sessionTitle?.trim() ||
    input.taskTitle?.trim() ||
    input.link.sessionId.slice(0, 8)
  )
}

export function attemptServerId(input: {
  link: Pick<IssueSessionLink, 'executionServerId'>
  liveServerId?: string | null
  taskServerId: string | null
}): string | null {
  const executionServerId = input.link.executionServerId ? serverConnections.resolveId(input.link.executionServerId) : null
  return input.liveServerId ?? executionServerId ?? input.taskServerId
}
