import { formatElapsed } from '@solus/client-core/elapsed-time'
import { latestPrObservation } from '../../../contexts/prs/linked-pr'
import { parseGitHubPullRequestUrl, type PullRequest } from '@solus/contracts/providers'
import type { AgentId, Session } from '@solus/contracts/types'
import type { Issue, IssuePrSnapshot, IssueSessionLink } from '@solus/contracts/task-types'
import type { IssueStatusCategory } from '@solus/contracts/task-sources'
import { taskRef } from '../../tasks/lib/tasks-api'
import type { DotMarkName } from '@solus/client-core/dot-marks'
import { liveDotMark, type AttentionState, type LiveMarkFacts } from '../../../lib/sessionUtils'
import type { ListProjectOption } from '../../ui/list-page/list-page'
import { shareSortAt, type SessionShare } from '../../../contexts/workspace/shared-sessions'
import type { SidebarSection } from './sidebar-list-items'
import type { SessionEnvironment } from '../../../contexts/git/session-environment.store.svelte'

export type SidebarStatus = 'question' | 'approval' | 'error' | 'plan' | 'limit' | 'starting' | 'running' | 'background' | 'idle' | 'done'

export const STATUS_RANK = {
  approval: 0,
  question: 0,
  error: 1,
  plan: 2,
  limit: 3,
  starting: 4,
  running: 4,
  background: 5,
  idle: 6,
  done: 7,
} satisfies Record<SidebarStatus, number>

export const ATTENTION_RANK = {
  awaiting: 6,
  approval: 6,
  awaiting_plan: 6,
  limited: 5,
  error: 4,
  starting: 3,
  running: 3,
  unread: 2,
  background: 1,
} satisfies Record<NonNullable<AttentionState>, number>

export function hasStatusMark(status: SidebarStatus): boolean {
  return status !== 'starting' && status !== 'running' && status !== 'idle' && status !== 'done'
}

export type GlyphStatus = Extract<SidebarStatus, 'question' | 'approval' | 'error' | 'plan' | 'limit'> | 'finished'

export function isGlyphStatus(status: SidebarStatus | 'finished'): status is GlyphStatus {
  return status === 'finished' || (hasStatusMark(status) && status !== 'background')
}

export function glyphWord(status: GlyphStatus): string | null {
  if (status === 'question') return 'Input'
  if (status === 'approval') return 'Approval'
  if (status === 'limit') return 'Limited'
  return null
}

export function shouldEmphasizeTitle(
  status: SidebarStatus,
  unread: boolean,
  isCurrent: boolean,
): boolean {
  if (status === 'error') return unread
  return isCurrent || (hasStatusMark(status) && status !== 'background')
}

export function shouldLeadTitle(
  status: SidebarStatus,
  unread: boolean,
  isCurrent: boolean,
): boolean {
  if (status === 'error') return unread
  return unread || shouldEmphasizeTitle(status, unread, isCurrent)
}

export function showsUnreadIndicator(status: SidebarStatus, unread: boolean): boolean {
  return unread && !hasStatusMark(status)
}

export function sessionRowBranchName(
  taskBranchName: string | null,
  sessions: readonly { branchName: string | null }[],
): string | null {
  if (sessions.length > 1) return null
  return sessions.length === 1 ? (sessions[0].branchName ?? taskBranchName) : taskBranchName
}

export function tabRowBranchName(
  environment: Pick<SessionEnvironment, 'checkout' | 'branch'>,
  recordedBranch: string | null | undefined,
): string | null {
  return environment.checkout ? environment.branch : (recordedBranch ?? null)
}

export function sidebarStatusFor(attention: AttentionState, markedDone = false): SidebarStatus {
  switch (attention) {
    case 'awaiting':
      return 'question'
    case 'approval':
      return 'approval'
    case 'error':
      return 'error'
    case 'awaiting_plan':
      return 'plan'
    case 'limited':
      return 'limit'
    case 'starting':
      return 'starting'
    case 'running':
      return 'running'
    case 'background':
      return 'background'
    default:
      return markedDone ? 'done' : 'idle'
  }
}

export function formatWakeIn(snoozedUntil: number, now: number): string {
  const remaining = snoozedUntil - now
  if (remaining <= 0) return 'now'
  if (remaining < 3_600_000) return `${Math.max(1, Math.ceil(remaining / 60_000))}m`
  if (remaining < 86_400_000) return `${Math.ceil(remaining / 3_600_000)}h`
  return `${Math.ceil(remaining / 86_400_000)}d`
}

export function formatCompletedAge(completedAt: number, now: number): string {
  if (!completedAt) return ''
  const elapsed = Math.max(0, now - completedAt)
  if (elapsed < 60_000) return 'now'
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`
  return `${Math.floor(elapsed / 86_400_000)}d`
}

export type SidebarRowMark =
  | { kind: 'glyph'; status: GlyphStatus }
  | { kind: 'woke' }
  | { kind: 'dot'; mark: DotMarkName; elapsed: string | null }
  | { kind: 'wake'; label: string }
  | { kind: 'age'; label: string }

export interface SidebarRowMarkInput {
  status: SidebarStatus
  unread: boolean
  woke: boolean
  lifecycle: SidebarSession['lifecycle']
  isPinned?: boolean
  runStartedAt: number
  manyRunning: boolean
  completedAt: number
  snoozedUntil: number
  now: number
  live?: LiveMarkFacts
}

export function resolveSidebarRowMark(input: SidebarRowMarkInput): SidebarRowMark | null {
  const live = input.live ?? {}
  if (input.status === 'background') {
    return { kind: 'dot', mark: liveDotMark('background', live) ?? 'background', elapsed: null }
  }
  if (isGlyphStatus(input.status)) return { kind: 'glyph', status: input.status }
  if (input.woke) return { kind: 'woke' }
  if (showsUnreadIndicator(input.status, input.unread)) return { kind: 'glyph', status: 'finished' }
  if (input.status === 'starting' || input.status === 'running') {
    const mark = liveDotMark(input.status, live) ?? 'working'
    const isDatable = input.status === 'running' && mark !== 'offline' && !!input.runStartedAt && !input.manyRunning
    return { kind: 'dot', mark, elapsed: isDatable ? formatElapsed(input.now - input.runStartedAt) : null }
  }
  if (input.lifecycle === 'snoozed') {
    return { kind: 'wake', label: formatWakeIn(input.snoozedUntil, input.now) }
  }
  if (input.lifecycle === 'completed' && !input.isPinned) {
    const label = formatCompletedAge(input.completedAt, input.now)
    return label ? { kind: 'age', label } : null
  }
  return null
}

export function shouldRecedeRow(
  status: SidebarStatus,
  unread: boolean,
  woke: boolean,
  isOnPath: boolean,
): boolean {
  return !hasStatusMark(status) && !unread && !woke && !isOnPath
}

export interface SidebarSession {
  id: string
  sessionId?: string
  key: string
  title: string
  automationId?: string
  automationName?: string
  serviceName?: string
  projectKey: string
  projectLabel: string
  groupKey: string
  projectId?: string
  branchName: string | null
  worktreePath?: string | null
  serverId: string | null
  provider?: AgentId
  status: SidebarStatus
  attention: AttentionState
  unread: boolean
  createdAt: number
  runStartedAt: number
  limitResetsAt?: number
  lifecycle: 'active' | 'snoozed' | 'completed'
  completedAt: number
  snoozedUntil: number
  snoozeNote: string | null
  lastReadAt: number
  woke: boolean
  tabIds: string[]
  linkedTask?: SidebarLinkedIssue
  share?: SessionShare
  isCloudCopy?: boolean
}

export interface SidebarLinkedIssue {
  taskId: string
  title: string
  others: number
  badge: string
  category: IssueStatusCategory
}

export function sidebarLinkedIssue(
  tasks: readonly Pick<Issue, 'id' | 'title' | 'reference' | 'kind' | 'category'>[],
): SidebarLinkedIssue | undefined {
  const first = tasks[0]
  if (!first) return undefined
  return {
    taskId: first.id,
    title: first.title,
    others: tasks.length - 1,
    badge: tasks.length === 1 ? taskRef(first).replace(/^#/, '') || first.title : `+${tasks.length}`,
    category: combinedIssueCategory(tasks.map((task) => task.category)),
  }
}

function sameLinkedIssue(a: SidebarLinkedIssue | undefined, b: SidebarLinkedIssue | undefined): boolean {
  if (!a || !b) return a === b
  return a.taskId === b.taskId && a.title === b.title && a.others === b.others && a.badge === b.badge && a.category === b.category
}

export function combinedIssueCategory(categories: readonly IssueStatusCategory[]): IssueStatusCategory {
  if (categories.includes('active')) return 'active'
  if (categories.includes('open')) return 'open'
  return 'done'
}

export function filterSidebarSessions(
  tasks: SidebarSession[],
  query: string,
): SidebarSession[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return tasks
  return tasks.filter((task) =>
    `${task.title} ${task.automationName ?? ''} ${task.serviceName ?? ''} ${task.projectLabel}`.toLocaleLowerCase().includes(needle),
  )
}

function outranksSnooze(attention: AttentionState): boolean {
  return attention === 'awaiting' || attention === 'approval' || attention === 'awaiting_plan' || attention === 'error'
}

export function resolveSidebarSessionLifecycle(input: {
  isCompleted: boolean
  completedAt?: number
  updatedAt?: number
  snoozedUntil?: number
  lastReadAt?: number
  attention?: AttentionState
  now: number
}): Pick<SidebarSession, 'lifecycle' | 'completedAt' | 'snoozedUntil' | 'lastReadAt' | 'woke'> {
  const snoozedUntil = input.snoozedUntil ?? 0
  const lastReadAt = input.lastReadAt ?? 0
  const { isCompleted } = input
  const isSnoozed = !isCompleted
    && snoozedUntil > input.now
    && !outranksSnooze(input.attention ?? null)
  return {
    lifecycle: isCompleted ? 'completed' : isSnoozed ? 'snoozed' : 'active',
    completedAt: isCompleted ? input.completedAt || input.updatedAt || 0 : input.completedAt ?? 0,
    snoozedUntil,
    lastReadAt,
    woke: snoozedUntil > 0 && snoozedUntil <= input.now && lastReadAt < snoozedUntil,
  }
}

export function sessionRowLifecycle(
  state: { settledAt: number | null; snoozedUntil: number | null } | null,
  attention: AttentionState,
  now: number,
): Pick<SidebarSession, 'lifecycle' | 'completedAt' | 'snoozedUntil' | 'lastReadAt' | 'woke'> {
  return resolveSidebarSessionLifecycle({
    isCompleted: !!state?.settledAt,
    completedAt: state?.settledAt ?? undefined,
    snoozedUntil: state?.snoozedUntil ?? undefined,
    attention,
    now,
  })
}

export function isCompletedTaskSession(
  session: Pick<Session, 'id'>,
  tasks: TaskBySessionLookup,
): boolean {
  const working = tasks.tasksForSession(session.id).filter((task) =>
    task.sessions.some((link) => link.sessionId === session.id && link.role !== 'referenced'))
  return working.length > 0 && working.every((task) => task.category === 'done')
}

export interface TaskBySessionLookup {
  tasksForSession(sessionId: string | null | undefined): readonly (Pick<Issue, 'category'> & { sessions: readonly Pick<IssueSessionLink, 'sessionId' | 'role'>[] })[]
}

export function reconcileSidebarSessions(
  previousById: Map<string, SidebarSession>,
  nextTasks: SidebarSession[],
): SidebarSession[] {
  const liveIds = new Set<string>()
  const reconciled = nextTasks.map((next) => {
    liveIds.add(next.id)
    const previous = previousById.get(next.id)
    if (
      previous &&
      previous.key === next.key &&
      previous.title === next.title &&
      previous.automationId === next.automationId &&
      previous.automationName === next.automationName &&
      previous.serviceName === next.serviceName &&
      previous.projectKey === next.projectKey &&
      previous.projectLabel === next.projectLabel &&
      previous.branchName === next.branchName &&
      previous.worktreePath === next.worktreePath &&
      previous.serverId === next.serverId &&
      previous.provider === next.provider &&
      previous.status === next.status &&
      previous.attention === next.attention &&
      previous.unread === next.unread &&
      previous.createdAt === next.createdAt &&
      previous.runStartedAt === next.runStartedAt &&
      previous.limitResetsAt === next.limitResetsAt &&
      previous.lifecycle === next.lifecycle &&
      previous.completedAt === next.completedAt &&
      previous.snoozedUntil === next.snoozedUntil &&
      previous.snoozeNote === next.snoozeNote &&
      previous.lastReadAt === next.lastReadAt &&
      previous.woke === next.woke &&
      sameLinkedIssue(previous.linkedTask, next.linkedTask) &&
      previous.tabIds.length === next.tabIds.length &&
      previous.tabIds.every((tabId, index) => tabId === next.tabIds[index])
    ) {
      return previous
    }
    previousById.set(next.id, next)
    return next
  })

  for (const id of previousById.keys()) {
    if (!liveIds.has(id)) previousById.delete(id)
  }
  return reconciled
}

export function sortSidebarRowsByCreation(tasks: SidebarSession[]): SidebarSession[] {
  return [...tasks].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

export type RowActivity = (task: SidebarSession) => number

export function isWorkingStatus(status: SidebarStatus): boolean {
  return status === 'starting' || status === 'running' || status === 'background' || status === 'limit'
}

export function isInWorkingSection(row: Pick<SidebarSession, 'status' | 'share'>): boolean {
  return !row.share && isWorkingStatus(row.status)
}

export function sidebarSectionOf(
  row: Pick<SidebarSession, 'status' | 'share' | 'lifecycle' | 'isCloudCopy'>,
  isPinned: boolean,
): SidebarSection {
  if (isPinned) return 'pinned'
  if (row.share) return 'shared'
  if (row.lifecycle === 'snoozed') return 'snoozed'
  if (row.lifecycle === 'completed') return 'completed'
  if (row.isCloudCopy) return 'cloud'
  return isInWorkingSection(row) ? 'working' : 'sessions'
}

export function sortSharedRows(rows: readonly SidebarSession[]): SidebarSession[] {
  const sortAt = (row: SidebarSession) => (row.share ? shareSortAt(row.share) : 0)
  return rows.toSorted((a, b) => sortAt(b) - sortAt(a) || a.id.localeCompare(b.id))
}

export function sortRowsByOrderKey(tasks: readonly SidebarSession[], orderKeyOf: (task: SidebarSession) => string): SidebarSession[] {
  const keys = new Map(tasks.map((task) => [task, orderKeyOf(task)]))
  return tasks.toSorted((a, b) => {
    const left = keys.get(a)!
    const right = keys.get(b)!
    return left < right ? -1 : left > right ? 1 : a.id.localeCompare(b.id)
  })
}

export function sortSidebarSessions(tasks: SidebarSession[], activityAt: RowActivity): SidebarSession[] {
  const activity = new Map(tasks.map((task) => [task, activityAt(task)]))
  return [...tasks].sort((a, b) =>
    STATUS_RANK[a.status] - STATUS_RANK[b.status]
    || (activity.get(b) ?? 0) - (activity.get(a) ?? 0),
  )
}

export interface ProjectSummary {
  project: ListProjectOption
  count: number
  waiting: number
  failed: number
  leadTaskKey: string
}

export function buildProjectSummaries(
  allRows: SidebarSession[],
  activityAt: RowActivity,
  optionsFor: (projectKeys: string[]) => ListProjectOption[],
): ProjectSummary[] {
  const byProject = new Map<string, SidebarSession[]>()
  for (const task of allRows) {
    const tasks = byProject.get(task.groupKey)
    if (tasks) tasks.push(task)
    else byProject.set(task.groupKey, [task])
  }

  return optionsFor([...byProject.keys()]).map((project) => {
    const tasks = byProject.get(project.key)!
    const ranked = sortSidebarSessions(tasks, activityAt)
    return {
      project,
      count: tasks.length,
      waiting: tasks.filter((task) => task.status === 'question' || task.status === 'approval' || task.status === 'plan').length,
      failed: tasks.filter((task) => task.status === 'error').length,
      leadTaskKey: ranked[0].key,
    }
  })
}

export function resolveProjectFilter(
  savedFilter: string | null,
  allRows: readonly SidebarSession[],
  catalogKeys: readonly string[] = [],
): string | null {
  if (!savedFilter) return null
  return catalogKeys.includes(savedFilter) || allRows.some((task) => task.groupKey === savedFilter)
    ? savedFilter : null
}

export interface ProjectFilterChoice extends ListProjectOption {
  count: number
}

export function projectFilterChoices(
  allRows: readonly SidebarSession[],
  optionsFor: (projectKeys: string[]) => ListProjectOption[],
  catalogKeys: readonly string[] = [],
): ProjectFilterChoice[] {
  const counts = new Map<string, number>()
  for (const task of allRows) {
    counts.set(task.groupKey, (counts.get(task.groupKey) ?? 0) + (task.lifecycle === 'active' ? 1 : 0))
  }
  return optionsFor([...new Set([...counts.keys(), ...catalogKeys])])
    .map((option) => ({ ...option, count: counts.get(option.key) ?? 0 }))
}

export type PrChipState = 'unknown' | 'draft' | 'open' | 'approvalRequested' | 'checksFailing' | 'closed' | 'merged'

export interface PrChip {
  number: number
  count: number
  state: PrChipState
}

export interface PrChoice {
  number: number
  targetScope: string
  title: string
  url: string | null
  pullRequest: PullRequest | IssuePrSnapshot | null
  requiredChecksFail?: boolean
}

export function dedupePrChoices(choices: readonly PrChoice[]): PrChoice[] {
  const found: PrChoice[] = []
  const byKey = new Map<string, PrChoice>()
  for (const choice of choices) {
    const parsedUrl = choice.url ? parseGitHubPullRequestUrl(choice.url) : null
    const keys = [`${choice.targetScope}#${choice.number}`]
    if (parsedUrl) {
      keys.unshift(
        `${parsedUrl.baseRepo.host}/${parsedUrl.baseRepo.owner}/${parsedUrl.baseRepo.repo}#${parsedUrl.number}`,
      )
    }
    const existing = keys.map((key) => byKey.get(key)).find(Boolean)
    if (!existing) {
      found.push(choice)
      for (const key of keys) byKey.set(key, choice)
      continue
    }
    existing.pullRequest = latestPrObservation(existing.pullRequest, choice.pullRequest)
    if (!existing.url && choice.url) existing.url = choice.url
    for (const key of keys) if (!byKey.has(key)) byKey.set(key, existing)
  }
  return found
}

export function samePullRequest(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return false
  const parsedLeft = parseGitHubPullRequestUrl(left)
  const parsedRight = parseGitHubPullRequestUrl(right)
  return !!parsedLeft && !!parsedRight
    && parsedLeft.baseRepo.host === parsedRight.baseRepo.host
    && parsedLeft.baseRepo.owner === parsedRight.baseRepo.owner
    && parsedLeft.baseRepo.repo === parsedRight.baseRepo.repo
    && parsedLeft.number === parsedRight.number
}

export function prChipState(pr: Pick<PullRequest, 'state' | 'draft'> & { needsMyReview?: boolean }): PrChipState {
  if (pr.state === 'merged') return 'merged'
  if (pr.state === 'closed') return 'closed'
  if (pr.draft) return 'draft'
  if (pr.needsMyReview) return 'approvalRequested'
  return 'open'
}

export function prChipForChoices(choices: readonly PrChoice[]): PrChip | null {
  if (!choices.length) return null
  const states = choices.map((choice): PrChipState => {
    const state = choice.pullRequest ? prChipState(choice.pullRequest) : 'unknown'
    return (state === 'open' || state === 'approvalRequested') && choice.requiredChecksFail ? 'checksFailing' : state
  })
  const state = states.includes('checksFailing')
    ? 'checksFailing'
    : states.includes('approvalRequested')
      ? 'approvalRequested'
      : states.includes('open')
        ? 'open'
        : states.includes('draft')
          ? 'draft'
          : states.includes('unknown')
            ? 'unknown'
            : states.every((candidate) => candidate === 'merged')
              ? 'merged'
              : 'closed'
  return { number: choices[states.indexOf(state)]!.number, count: choices.length, state }
}

export function pullRequestForBranches(
  branchNames: readonly (string | null)[],
  prs: readonly PullRequest[],
  recordedNumber: number | null = null,
): PullRequest | undefined {
  if (recordedNumber) return prs.find((item) => item.number === recordedNumber)
  for (const branchName of branchNames) {
    if (!branchName) continue
    const pr = prs.find((item) => item.headRef === branchName)
    if (pr) return pr
  }
  return undefined
}

export function prChipFor(
  branchName: string | null,
  prs: readonly PullRequest[],
  recordedNumber: number | null = null,
): PrChip | null {
  const pr = recordedNumber
    ? prs.find((item) => item.number === recordedNumber)
    : branchName
      ? prs.find((item) => item.headRef === branchName)
      : undefined
  if (!pr) return null
  return { number: pr.number, count: 1, state: prChipState(pr) }
}

export function prChipForBranches(
  branchNames: readonly (string | null)[],
  prs: readonly PullRequest[],
  recordedNumber: number | null = null,
): PrChip | null {
  const pr = pullRequestForBranches(branchNames, prs, recordedNumber)
  return prChipFor(pr?.headRef ?? null, pr ? [pr] : [], recordedNumber)
}
