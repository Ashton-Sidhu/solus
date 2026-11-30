import { formatElapsed } from '@solus/client-core/elapsed-time'
import { latestPrObservation } from '../../../contexts/prs/linked-pr'
import { parseGitHubPullRequestUrl, type PullRequest } from '@solus/contracts/providers'
import type { AgentId, Session } from '@solus/contracts/types'
import type { Issue, IssuePrSnapshot } from '@solus/contracts/task-types'
import type { DotMarkName } from '@solus/client-core/dot-marks'
import { liveDotMark, type AttentionState, type LiveMarkFacts } from '../../../lib/sessionUtils'
import type { ListProjectOption } from '../../ui/list-page/list-page'
import { shareSortAt, type SessionShare } from '../../../contexts/workspace/shared-sessions'
import type { SidebarSection } from './sidebar-list-items'
import type { SessionEnvironment } from '../../../contexts/git/session-environment.store.svelte'

/** The sidebar's state vocabulary. Narrower than `AttentionState`: the column
 *  reports what a task wants from a person, so "finished but unread" is not a
 *  separate task status here — session attention carries it, and the margin
 *  reports it with the Done check.
 *
 *  `question` is a question that waits (Input) and `approval` a permission
 *  request that waits. `starting` is a turn whose agent connects.
 *
 *  `done` is the one status the user sets rather than the agent: it is what the
 *  check in the hover cluster writes, and it only says "I am finished with
 *  this", which nothing else in the app knows.
 *
 *  `background` is a finished turn whose background task still runs. */
export type SidebarStatus = 'question' | 'approval' | 'error' | 'plan' | 'limit' | 'starting' | 'running' | 'background' | 'idle' | 'done'

/** One fixed order everywhere. The list is a queue of decisions, so anything
 *  that stopped and asked sorts above anything still working. */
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

/** Statuses whose own mark outranks unread output: the line glyphs of a state
 *  that wants a person, and the Background pattern. A running or starting
 *  turn shows its dot mark only when nothing is unread; idle and done report
 *  nothing at all. */
export function hasStatusMark(status: SidebarStatus): boolean {
  return status !== 'starting' && status !== 'running' && status !== 'idle' && status !== 'done'
}

/** The line glyphs (`TaskStatusGlyph`): the states that want a person, and
 *  `finished`, the Done check of finished work that is not read. */
export type GlyphStatus = Extract<SidebarStatus, 'question' | 'approval' | 'error' | 'plan' | 'limit'> | 'finished'

export function isGlyphStatus(status: SidebarStatus | 'finished'): status is GlyphStatus {
  return status === 'finished' || (hasStatusMark(status) && status !== 'background')
}

/** The one word beside a line glyph. Input, Approval, and Limited carry it;
 *  Plan, Failed, and Done are glyph only (docs/plans/session-state-marks.md). */
export function glyphWord(status: GlyphStatus): string | null {
  if (status === 'question') return 'Input'
  if (status === 'approval') return 'Approval'
  if (status === 'limit') return 'Limited'
  return null
}

/** Error remains visible in the margin after it is read, but only an unread
 * error uses title weight to call for attention. Selection still emphasizes
 * every other state; the accent spine is enough to locate a read error. */
export function shouldEmphasizeTitle(
  status: SidebarStatus,
  unread: boolean,
  isCurrent: boolean,
): boolean {
  if (status === 'error') return unread
  // Background work does not ask for the user, so its glyph earns no weight.
  return isCurrent || (hasStatusMark(status) && status !== 'background')
}

/**
 * Full ink, which is a *separate axis from weight*. Weight stays reserved for
 * the row being read and the rows blocked on a person — one meaning per row —
 * so unread deliberately does not bold a title. But mutedness is how the column
 * ranks rows now, and a row nobody has read is not something to rank down: the
 * margin dot was calibrated against titles that all sat at full ink, and it
 * cannot carry unread alone once its row recedes. So unread climbs back out of
 * the mutedness and stops there.
 *
 * A read error is the one state that leads in neither: its glyph is durable
 * status the margin keeps stating, and lifting the row again after the user has
 * already looked at it would make the column impossible to clear.
 */
export function shouldLeadTitle(
  status: SidebarStatus,
  unread: boolean,
  isCurrent: boolean,
): boolean {
  if (status === 'error') return unread
  return unread || shouldEmphasizeTitle(status, unread, isCurrent)
}

/** Session output stays unread independently of the durable task lifecycle.
 * A state that needs the user keeps its more specific glyph; otherwise the
 * Done check wins over idle, starting, running, or done presentation. */
export function showsUnreadIndicator(status: SidebarStatus, unread: boolean): boolean {
  return unread && !hasStatusMark(status)
}

/**
 * The branch or worktree a row can state as its own. A durable row carries no
 * branch, so the answer belongs to its lone session. A row with several
 * sessions leaves the question to each of them, which can answer differently.
 */
export function sessionRowBranchName(
  taskBranchName: string | null,
  sessions: readonly { branchName: string | null }[],
): string | null {
  if (sessions.length > 1) return null
  return sessions.length === 1 ? (sessions[0].branchName ?? taskBranchName) : taskBranchName
}

/**
 * The branch of an open tab's row: its checkout's live branch. With no live
 * checkout (the folder is not a repository now, or its status has not loaded),
 * the branch the host recorded for the session, so the row says what the
 * same session says when it is not open. A detached checkout has no branch.
 */
export function tabRowBranchName(
  environment: Pick<SessionEnvironment, 'checkout' | 'branch'>,
  recordedBranch: string | null | undefined,
): string | null {
  return environment.checkout ? environment.branch : (recordedBranch ?? null)
}

/**
 * `markedDone` is the user's own verdict and only survives while the task is at
 * rest — the moment it wants something or starts working again, the agent's
 * state is the truth and the check the user ticked is stale.
 */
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

/**
 * When a snoozed row comes back, as a duration rather than a clock time. The
 * row's whole story is the return ticket, and a sidebar that reports every
 * other time as an elapsed duration must not report this one as `Thu 3:00 PM`:
 * two scales in one column means neither can be read at a glance.
 *
 * Rounds up, so a snooze still in force never reads `0m` while the row is
 * demonstrably still hidden.
 */
export function formatWakeIn(snoozedUntil: number, now: number): string {
  const remaining = snoozedUntil - now
  if (remaining <= 0) return 'now'
  if (remaining < 3_600_000) return `${Math.max(1, Math.ceil(remaining / 60_000))}m`
  if (remaining < 86_400_000) return `${Math.ceil(remaining / 3_600_000)}h`
  return `${Math.ceil(remaining / 86_400_000)}d`
}

/** Compact age for the completed shelf. The shelf answers only how long ago
 * the task ended, so it keeps the unit stable instead of switching to a date. */
export function formatCompletedAge(completedAt: number, now: number): string {
  if (!completedAt) return ''
  const elapsed = Math.max(0, now - completedAt)
  if (elapsed < 60_000) return 'now'
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`
  return `${Math.floor(elapsed / 86_400_000)}d`
}

/** The single thing a row's trailing slot says. A dot mark of a running turn
 *  carries the turn's elapsed time when one turn can be dated. */
export type SidebarRowMark =
  | { kind: 'glyph'; status: GlyphStatus }
  | { kind: 'woke' }
  | { kind: 'dot'; mark: DotMarkName; elapsed: string | null }
  | { kind: 'wake'; label: string }
  | { kind: 'age'; label: string }

export interface SidebarRowMarkInput {
  status: SidebarStatus
  unread: boolean
  /** The last snooze expired after this row was last visited. */
  woke: boolean
  lifecycle: SidebarSession['lifecycle']
  isPinned?: boolean
  /** Start of the turn in flight. 0 unless running. */
  runStartedAt: number
  /** Several sessions are running at once, so no single turn can be dated. */
  manyRunning: boolean
  completedAt: number
  snoozedUntil: number
  now: number
  /** The agent activity of the running turn, and whether the row's host is
   *  not reachable now. */
  live?: LiveMarkFacts
}

/**
 * The one mark a row spends, resolved from every state the row is in.
 *
 * The slot is single-valued on purpose. It used to be a cluster: a review-guide
 * glyph, an alarm, a wake time and a clock could all land in the same right
 * edge at once, so four marks competed for one glance and the row answered no
 * question quickly. Ranking them here means the row states its loudest fact and
 * nothing else — the rest stays in the row's tooltip and context menu, which is
 * where a second-order fact belongs.
 *
 * The order is the column's existing one: anything that stopped and asked for a
 * person first, then anything holding output nobody has read, then reports of
 * progress, then the two shelves' own clocks. It matches `STATUS_RANK`, so a
 * row's mark and its position in the pickers can never disagree.
 */
export function resolveSidebarRowMark(input: SidebarRowMarkInput): SidebarRowMark | null {
  const live = input.live ?? {}
  if (input.status === 'background') {
    return { kind: 'dot', mark: liveDotMark('background', live) ?? 'background', elapsed: null }
  }
  if (isGlyphStatus(input.status)) return { kind: 'glyph', status: input.status }
  // A lapsed snooze is a promise the column made to the user, so it outranks
  // unread output the user has never been told to expect.
  if (input.woke) return { kind: 'woke' }
  if (showsUnreadIndicator(input.status, input.unread)) return { kind: 'glyph', status: 'finished' }
  if (input.status === 'starting' || input.status === 'running') {
    const mark = liveDotMark(input.status, live) ?? 'working'
    // A number can only date one turn. Once several sessions run at once there
    // is no single clock to report, so the row shows only the motion and
    // leaves the durations to the session rows that own them. A reconnect
    // with no reliable start time takes the same fallback. Starting has no
    // turn to date yet, and a row whose host is offline cannot say how long
    // the turn has run.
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

/**
 * Whether the whole row steps back.
 *
 * The column used to tune each element's tone separately — title at one mix,
 * clock at another, project line at a third — which kept every row legible and
 * therefore kept every row competing. Recession is a property of the *row*
 * instead: quiet work drops to the secondary ink as one object and its trailing
 * mark keeps its own colour, so a full column reads as mostly grey with a few
 * saturated marks in it, and the eye lands on the rows that did not recede.
 *
 * Nothing that wants a person recedes: a row asking a question, holding unread
 * output, returning from a snooze, or sitting on the path you are reading stays
 * at full ink however quiet the rest of the column is.
 */
export function shouldRecedeRow(
  status: SidebarStatus,
  unread: boolean,
  woke: boolean,
  isOnPath: boolean,
): boolean {
  return !hasStatusMark(status) && !unread && !woke && !isOnPath
}

export interface SidebarSession {
  /** Identifies the row model: the tab of a mounted session, or
   *  `session:<id>` for a session with no conversation open here. */
  id: string
  /** The session a row stands for when no conversation of it is open on this
   *  client; selecting the row opens it. Absent on a mounted session's row. */
  sessionId?: string
  /** Identifies the list entry across opening and closing its session. */
  key: string
  title: string
  automationId?: string
  automationName?: string
  projectKey: string
  projectLabel: string
  /** The project the row groups and filters under (docs/plans/project-model.md):
   *  the repository key, so checkouts of one repository on any host share one
   *  heading. `projectKey` stays the path the row's host reads links and pull
   *  requests under. */
  groupKey: string
  /** The codebase of the session (docs/plans/codebases.md). Its mark is
   *  then the codebase icon, not the mark of one of its projects. */
  codebaseId?: string
  /** Real git branch, matched against a PR's head ref. Null off a branch. */
  branchName: string | null
  worktreePath?: string | null
  /** The host this row's session runs on. */
  serverId: string | null
  /** The recorded provider for a session with no open conversation. */
  provider?: AgentId
  status: SidebarStatus
  /** The raw state behind `status`, kept so glyphs can be labelled in the
   *  app's own words rather than the sidebar's narrower vocabulary. */
  attention: AttentionState
  /** The session has output the user has not read. The active session clears
   *  its own flag. */
  unread: boolean
  /** Durable creation position. */
  createdAt: number
  /** Start of the turn in flight, for the elapsed readout. 0 unless running. */
  runStartedAt: number
  /** While the row's session is rate limited: when its provider window
   *  reopens, in epoch ms. Absent when it is not limited or no reset is known. */
  limitResetsAt?: number
  lifecycle: 'active' | 'snoozed' | 'completed'
  completedAt: number
  snoozedUntil: number
  snoozeNote: string | null
  lastReadAt: number
  /** The last snooze expired after this row was last visited. */
  woke: boolean
  tabIds: string[]
  /** The task this session is linked to, named on a chip. A task has no row
   *  of its own: the chip opens its page. */
  linkedTask?: SidebarLinkedIssue
  /** Another person's session, with no task of the reader's around it: the
   *  row is in Shared with you and in no other section
   *  (docs/plans/shared-with-you.md). */
  share?: SessionShare
}

export interface SidebarLinkedIssue {
  taskId: string
  title: string
}

/** Search the task column without changing its learned order. Project names
 *  are included because the unscoped sidebar can show several projects whose
 *  tasks use similar titles. An empty query returns the original array so the
 *  mounted row graph keeps its identity when search is not in use. */
export function filterSidebarSessions(
  tasks: SidebarSession[],
  query: string,
): SidebarSession[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return tasks
  return tasks.filter((task) =>
    `${task.title} ${task.automationName ?? ''} ${task.projectLabel}`.toLocaleLowerCase().includes(needle),
  )
}

/** A snooze defers progress, not a request. A run that stopped to ask
 *  something — a permission, a plan, an error it cannot pass — is the strongest
 *  call for a person there is, so it outranks the snooze and returns the row to
 *  the active list. `running` is deliberately absent: quiet progress is exactly
 *  what the user chose to hide, and a snoozed task keeps working. */
function outranksSnooze(attention: AttentionState): boolean {
  return attention === 'awaiting' || attention === 'approval' || attention === 'awaiting_plan' || attention === 'error'
}

/**
 * Which shelf a row sits on. Every input is a plain value: whether the work
 * the row stands for is finished and when, and the row's own wake time.
 */
export function resolveSidebarSessionLifecycle(input: {
  isCompleted: boolean
  completedAt?: number
  /** Fallback completion time. A row finished with no recorded time has no
   *  other date, and a completed row with no date at all sorts to the bottom
   *  of the shelf and reports no age — so the record's last change stands in
   *  for the moment it ended. */
  updatedAt?: number
  /** The sidebar's wake time for this row. Absent when it is not snoozed. */
  snoozedUntil?: number
  lastReadAt?: number
  /** Live session state. Absent for a row with no session on this client, in
   *  which case nothing can outrank the snooze. */
  attention?: AttentionState
  now: number
}): Pick<SidebarSession, 'lifecycle' | 'completedAt' | 'snoozedUntil' | 'lastReadAt' | 'woke'> {
  const snoozedUntil = input.snoozedUntil ?? 0
  const lastReadAt = input.lastReadAt ?? 0
  const { isCompleted } = input
  // Derived, never written: the snooze survives the interruption, so answering
  // the question leaves the original wake time in force.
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

/**
 * Which shelf a session's row sits on, from the state its host holds
 * (docs/plans/session-pull-requests.md): a settled session is on Completed, a
 * snoozed one on Snoozed, and a session with no state is active.
 */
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

/** A session whose task is done is finished work, whatever its tab is doing.
 * The sidebar keeps that row behind the Completed shelf, so the picker must not
 * offer the same session under "Open" beside sessions still being worked on.
 * A snoozed task is deliberately deferred, not finished, and keeps its place. */
export function isCompletedTaskSession(
  session: Pick<Session, 'id'>,
  tasks: TaskBySessionLookup,
): boolean {
  return tasks.taskForSession(session.id)?.category === 'done'
}

/** The task store's answer for one session, narrowed to what this rule reads. */
export interface TaskBySessionLookup {
  taskForSession(sessionId: string | null | undefined): Issue | null
}

/**
 * Preserve row model identity when a sidebar recomputation produced the same
 * task data. Selection clears one tab's unread flag; without structural
 * sharing that tiny update hands every keyed row a fresh object and makes the
 * whole column update.
 */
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
      previous.linkedTask?.taskId === next.linkedTask?.taskId &&
      previous.linkedTask?.title === next.linkedTask?.title &&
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

/** Keep sidebar rows in their fixed creation order, newest first, so new work
 * lands at the top. */
export function sortSidebarRowsByCreation(tasks: SidebarSession[]): SidebarSession[] {
  return [...tasks].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

/** When a row last did anything. Asked for, never stored on the row: it moves
 *  with every streamed message, and a row model that carried it would make the
 *  whole column rebuild on each one. */
export type RowActivity = (task: SidebarSession) => number

/** Statuses of an agent that is busy and does not need the user: a running
 *  turn, background work after a finished turn, or a wait on a rate limit. */
export function isWorkingStatus(status: SidebarStatus): boolean {
  return status === 'starting' || status === 'running' || status === 'background' || status === 'limit'
}

/** Whether a row folds into the Working section until it comes back to the
 *  user with a question, a plan, an error, or a finished turn. Another
 *  person's session stays in Shared with you while it runs. */
export function isInWorkingSection(row: Pick<SidebarSession, 'status' | 'share'>): boolean {
  return !row.share && isWorkingStatus(row.status)
}

/**
 * The one section a row is in: a session never shows in two. A pinned session
 * is in Pinned whatever its state, because the person chose its place. Another
 * person's session is in Shared with you whatever its state: running, settled,
 * or snoozed (docs/plans/shared-with-you.md §2). The reader's own rows go by
 * their lifecycle, then by whether their agent is busy.
 */
export function sidebarSectionOf(
  row: Pick<SidebarSession, 'status' | 'share' | 'lifecycle'>,
  isPinned: boolean,
): SidebarSection {
  if (isPinned) return 'pinned'
  if (row.share) return 'shared'
  if (row.lifecycle === 'snoozed') return 'snoozed'
  if (row.lifecycle === 'completed') return 'completed'
  return isInWorkingSection(row) ? 'working' : 'sessions'
}

/** Shared with you, newest grant first; a session no direct share gave goes
 *  by its last activity. */
export function sortSharedRows(rows: readonly SidebarSession[]): SidebarSession[] {
  const sortAt = (row: SidebarSession) => (row.share ? shareSortAt(row.share) : 0)
  return rows.toSorted((a, b) => sortAt(b) - sortAt(a) || a.id.localeCompare(b.id))
}

/** Order the sessions newest first by when each row last came back to the
 *  user, so a row that leaves the Working section lands on top
 *  (`SidebarReturnOrder`). */
export function sortRowsByReturn(tasks: readonly SidebarSession[], returnedAt: RowActivity): SidebarSession[] {
  const returned = new Map(tasks.map((task) => [task, returnedAt(task)]))
  return tasks.toSorted((a, b) =>
    (returned.get(b) ?? 0) - (returned.get(a) ?? 0) || a.id.localeCompare(b.id),
  )
}

/**
 * Rank tasks by urgency, then most recent activity. This is for the *pickers*,
 * which are read top-down in one glance and gain from putting the loudest task
 * first. The sidebar list does not rank by status: the glyph carries it. Busy
 * rows fold into the Working section, and the sessions are ordered by when
 * each row came back to the user (`sortRowsByReturn`).
 */
export function sortSidebarSessions(tasks: SidebarSession[], activityAt: RowActivity): SidebarSession[] {
  const activity = new Map(tasks.map((task) => [task, activityAt(task)]))
  return [...tasks].sort((a, b) =>
    STATUS_RANK[a.status] - STATUS_RANK[b.status]
    || (activity.get(b) ?? 0) - (activity.get(a) ?? 0),
  )
}

export interface ProjectSummary {
  /** The project's row: its key, name and favicon. */
  project: ListProjectOption
  count: number
  /** Tasks in this project that stopped and asked, and tasks whose run died.
   *  The picker names them in the same words the list uses. */
  waiting: number
  failed: number
  /** The task to land on when this project is picked — its most urgent one. */
  leadTaskKey: string
}

/**
 * The projects behind the breadcrumb's picker: one per project, grouped the
 * way the column filters (`SidebarSession.groupKey`), each named by its row in
 * `optionsFor`.
 */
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

/**
 * The scope actually in force. A saved filter outlives the project it names, so
 * a project that has left the column entirely must not keep scoping it — the
 * list would be empty and the only way out would be a project the user can no
 * longer pick. A project still holding snoozed or completed work has not left:
 * its list is legitimately empty, and saying so is the whole point of the
 * empty line.
 */
export function resolveProjectFilter(
  savedFilter: string | null,
  allRows: readonly SidebarSession[],
  catalogKeys: readonly string[] = [],
): string | null {
  if (!savedFilter) return null
  return catalogKeys.includes(savedFilter) || allRows.some((task) => task.groupKey === savedFilter)
    ? savedFilter : null
}

/** A row of the column's project filter. `key` is the filter's value. */
export interface ProjectFilterChoice extends ListProjectOption {
  /** Active tasks only, so the figure beside a project agrees with the list the
   *  filter produces. Snoozed and completed live on their own shelves. */
  count: number
}

/** The filter menu's projects, in the order their tasks already sit in the
 *  column, so picking one never reorders what you were reading. Every project
 *  the column knows about is offered, including one whose work has all been
 *  snoozed or completed — it is still a scope, and it still reads 0. Each is
 *  named by its row in `optionsFor`. */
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

/** `checksFailing`: open, and a required check fails, so it cannot merge. */
export type PrChipState = 'unknown' | 'draft' | 'open' | 'approvalRequested' | 'checksFailing' | 'closed' | 'merged'

export interface PrChip {
  number: number
  count: number
  state: PrChipState
}

/**
 * One pull request a row's chip stands for.
 *
 * Identity — the number, the project it belongs to, and the page it is on —
 * comes from whatever named it: a durable task link, or the branch the session's
 * checkout is on. `pullRequest` is the live record when this client holds one,
 * and null when it does not: a host that is unreachable, unauthenticated, or
 * simply not asked yet leaves the identity intact, so the row still shows the
 * pull request and can still open it. Nothing here is reconstructed — a missing
 * URL stays missing rather than being assembled from a repository and a number.
 */
export interface PrChoice {
  number: number
  targetScope: string
  title: string
  url: string | null
  pullRequest: PullRequest | IssuePrSnapshot | null
  /** A required check fails on the current head, so it cannot merge. Absent
   *  when this client has not read the checks. */
  requiredChecksFail?: boolean
}

/** The set a task's chip is built from: every pull request linked to it, plus
 *  every one its sessions' branches point at, each named once.
 *
 * Deduplicated on repository identity where a URL says which repository is
 * meant, and on the owning project otherwise — the same pull request reached
 * through a link and through a branch is one entry, and the same number in two
 * repositories is two. The first mention wins, so a link's own title survives a
 * branch observation of the same pull request. */
export function dedupePrChoices(choices: readonly PrChoice[]): PrChoice[] {
  const found: PrChoice[] = []
  const byKey = new Map<string, PrChoice>()
  for (const choice of choices) {
    const parsedUrl = choice.url ? parseGitHubPullRequestUrl(choice.url) : null
    // Both names for one pull request. A mention that carries a URL is known by
    // its repository, and every mention is known by the project it was found
    // in — so a link with no URL and a branch observation with one still meet,
    // which is the ordinary case: the durable link is a number, and the
    // checkout reports a page.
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
    // Take what either mention knows: the live record from whichever carried
    // one, and a URL from whichever had one. Neither is more authoritative
    // about the other's field, and the first mention keeps its title.
    existing.pullRequest = latestPrObservation(existing.pullRequest, choice.pullRequest)
    if (!existing.url && choice.url) existing.url = choice.url
    for (const key of keys) if (!byKey.has(key)) byKey.set(key, existing)
  }
  return found
}

export interface MountedPrObservation {
  /** Undefined Git status is still loading. Null is a completed “no PR” answer. */
  prUrl: string | null | undefined
  /** The observed checkout is this session's own worktree. Git state is keyed
   *  by working directory, so every tab open on one clone reports the same
   *  pull request; only an isolated checkout may record what it sees. */
  isolatedCheckout: boolean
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

/** The token represents the whole linked set. A pull request that cannot
 * merge because a required check fails leads, then attention, then active
 * work; only an entirely merged set reads as merged.
 *
 * Missing status remains unknown, so an incomplete set cannot claim all PRs
 * are merged or closed. Known active work still determines the attention tone.
 *
 * The number is the pull request that gave the set its state, so the number
 * and the colour beside it describe the same pull request. */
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

/**
 * A PR linked to the task is authoritative. Use the live list only to enrich
 * that linked number with its current state. Without a link, match the branch
 * to the live list as a discovery fallback.
 *
 * `PullRequest` carries no human verdict, so "approved" and "changes
 * requested" are not distinguishable here and render as plain open.
 */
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

/** A linked PR wins regardless of which attempt produced it. Without a link, a
 * task can still discover a PR from a remote worktree branch resolved after the
 * task itself was created. */
export function prChipForBranches(
  branchNames: readonly (string | null)[],
  prs: readonly PullRequest[],
  recordedNumber: number | null = null,
): PrChip | null {
  const pr = pullRequestForBranches(branchNames, prs, recordedNumber)
  return prChipFor(pr?.headRef ?? null, pr ? [pr] : [], recordedNumber)
}
