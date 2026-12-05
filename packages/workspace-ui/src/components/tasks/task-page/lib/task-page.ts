
import type {
  Issue,
  IssueComment,
  IssueField,
  IssueLink,
  IssueLinkKind,
  IssuePriority,
  IssueProviderId,
  IssueSessionLink,
} from '@solus/contracts/task-types'
import type { IssueStatusCategory } from '@solus/contracts/task-sources'
import type { HostOperatingSystem, Work } from '@solus/contracts/types'
import type { Activity } from '@solus/contracts/activity'
import type { TaskProviderEvent } from '@solus/contracts/task-data'
import type { UserId } from '@solus/contracts/user'
import { sessionDisplayName } from '../../../../lib/sessionUtils'
import { attributionName } from '../../../presence/lib/actor-name'
import { providerMark, type ProviderMarkId } from '../../../insights/lib/provider'
import { CATEGORY_META, PRIORITY_META, PROVIDER_NAMES } from '../../lib/tasks-api'
import { linkedPrTitle } from './task-prs'

export const TASK_RAIL_FOLD_MAX = 72 * 16

export function isTaskRailFolded(pageWidth: number): boolean {
  return pageWidth > 0 && pageWidth <= TASK_RAIL_FOLD_MAX
}

export function statusColor(token: string, strength = 62): string {
  return `color-mix(in oklch, var(${token}) ${strength}%, var(--foreground))`
}

export function statusTextColor(category: IssueStatusCategory): string {
  return statusColor(CATEGORY_META[category].token)
}

export function taskStateLabel(task: Pick<Issue, 'state' | 'category'>): string {
  return task.state.name || CATEGORY_META[task.category].label
}

export interface TaskSessionHost {
  label: string
  os?: HostOperatingSystem
  cloud: boolean
}

export interface NestedSessionRow {
  sessionId: string
  title: string
  agent: string
  agentMark: ProviderMarkId
  host: TaskSessionHost | null
  startedBy: string | null
  date: string
  dateFull: string
  running: boolean
}

const AGENT_LABELS = new Map([
  ['claude', 'Claude Code'],
  ['claude-code', 'Claude Code'],
  ['codex', 'Codex'],
  ['opencode', 'OpenCode'],
  ['replay', 'Replay (dev)'],
])

const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const DAY_WITH_YEAR = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})
const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function taskSessionRow(
  link: IssueSessionLink,
  liveTitle: string | null,
  liveProvider: string | null,
  running: boolean,
  now: number,
  taskTitle?: string | null,
  host?: TaskSessionHost | null,
  self: UserId | null = null,
): NestedSessionRow {
  const started = new Date(link.linkedAt)
  const thisYear = started.getFullYear() === new Date(now).getFullYear()
  const provider = liveProvider ?? link.provider
  return {
    sessionId: link.sessionId,
    title: sessionDisplayName({ link, liveTitle, taskTitle }),
    agent: provider ? (AGENT_LABELS.get(provider) ?? provider) : '',
    agentMark: providerMark(provider),
    host: host ?? null,
    startedBy: link.startedBy ? attributionName(link.startedBy, self) : null,
    date: (thisYear ? DAY : DAY_WITH_YEAR).format(started),
    dateFull: FULL.format(started),
    running,
  }
}


const FIELD_NAMES = {
  title: 'the title',
  body: 'the description',
  labels: 'the labels',
  assignee: 'the assignee',
  priority: 'the priority',
  dueDate: 'the due date',
} satisfies Record<IssueField, string>

export function taskFieldLocks(task: {
  providerId: IssueProviderId
  canWrite?(field: IssueField): boolean
}, readOnly = false) {
  const lock = (field: IssueField): string | null => {
    if (readOnly) return 'Read-only issue'
    return task.canWrite?.(field)
      ? null
      : `${PROVIDER_NAMES[task.providerId]} does not take a change of ${FIELD_NAMES[field]} for this issue`
  }
  return {
    title: lock('title'),
    body: lock('body'),
    labels: lock('labels'),
    assignee: lock('assignee'),
    priority: lock('priority'),
    dueDate: lock('dueDate'),
  } satisfies Record<IssueField, string | null>
}

export type TaskFieldLocks = ReturnType<typeof taskFieldLocks>


const PRIORITY_BARS = new Map<IssuePriority, number>([
  ['urgent', 3],
  ['high', 3],
  ['medium', 2],
  ['low', 1],
])
const BAR_HEIGHTS = ['4px', '6.5px', '9px']

interface PriorityBar {
  height: string
  background: string
}

export function priorityBars(priority: IssuePriority | undefined): PriorityBar[] {
  const filled = priority ? PRIORITY_BARS.get(priority) ?? 0 : 0
  const on = priority === 'urgent'
    ? 'color-mix(in oklch, var(--failure) 70%, var(--foreground))'
    : 'color-mix(in oklch, var(--foreground) 62%, transparent)'
  const off = 'color-mix(in oklch, var(--foreground) 18%, transparent)'
  return BAR_HEIGHTS.map((height, index) => ({
    height,
    background: index < filled ? on : off,
  }))
}

export function priorityLabel(priority: IssuePriority | undefined): string {
  return priority ? PRIORITY_META[priority].label : 'No priority'
}


const LINK_ICONS = new Map<IssueLinkKind, string>([
  ['work', 'M8.2 1.6H4.2a1.4 1.4 0 00-1.4 1.4v8a1.4 1.4 0 001.4 1.4h5.6a1.4 1.4 0 001.4-1.4V4.4zM8.2 1.6v2.8h3M5 7.4h4M5 9.8h2.6'],
  ['plan', 'M2.4 3.6l1.2 1.2 2-2M2.4 8.2l1.2 1.2 2-2M7.6 4h4M7.6 8.6h4'],
  ['automation', 'M7.6 1.8L3.6 7.6h3L6.2 12.2l4.2-6h-3z'],
  ['pr', 'M4 4.4a1.4 1.4 0 100-2.8 1.4 1.4 0 000 2.8M4 12.4a1.4 1.4 0 100-2.8 1.4 1.4 0 000 2.8M10 4.4a1.4 1.4 0 100-2.8 1.4 1.4 0 000 2.8M4 4.4v5.2M10 4.4v1.9a2.4 2.4 0 01-2.4 2.4H5.6'],
])

const ARTIFACT_ICON = 'M2.4 3.4a1.4 1.4 0 011.4-1.4h6.4a1.4 1.4 0 011.4 1.4v7.2a1.4 1.4 0 01-1.4 1.4H3.8a1.4 1.4 0 01-1.4-1.4zM2.4 5.4h9.2M4.4 3.9h.01M6 3.9h.01'

export function isArtifactLink(link: IssueLink): boolean {
  return link.kind === 'work' && link.liveStatus === 'artifact'
}

const LINK_KIND_LABELS = new Map<IssueLinkKind, { one: string; many: string }>([
  ['work', { one: 'Doc', many: 'Docs' }],
  ['plan', { one: 'Plan', many: 'Plans' }],
  ['pr', { one: 'PR', many: 'PRs' }],
  ['automation', { one: 'Automation', many: 'Automations' }],
])

const LINK_KIND_ORDER: IssueLinkKind[] = ['work', 'plan', 'automation']

export function linkedTableLinks(links: IssueLink[]): IssueLink[] {
  return links.filter((link) => link.kind !== 'pr')
}

export interface LinkRow {
  key: string
  link: IssueLink
  icon: string
  label: string
  kindLabel: string
  ref: string
  meta: string
  isArtifact: boolean
}

export function linkRow(link: IssueLink, livePrTitle?: string): LinkRow {
  const ref = link.kind === 'pr' ? `#${link.targetKey}` : ''
  const artifact = isArtifactLink(link)
  return {
    key: `${link.kind}:${link.targetScope}:${link.targetKey}`,
    link,
    icon: artifact ? ARTIFACT_ICON : LINK_ICONS.get(link.kind) ?? '',
    label: link.kind === 'pr'
      ? linkedPrTitle(link, ref, livePrTitle)
      : link.liveTitle || link.title,
    kindLabel: artifact ? 'Artifact' : LINK_KIND_LABELS.get(link.kind)?.one ?? link.kind,
    ref,
    meta: artifact ? '' : link.liveStatus ?? '',
    isArtifact: artifact,
  }
}

interface LinkFilter {
  label: string
  kind: IssueLinkKind | null
  count: number
}

export interface LinkGroup {
  kind: IssueLinkKind
  label: string
  rows: LinkRow[]
}

export function linkGroups(links: IssueLink[]): LinkGroup[] {
  const groups: LinkGroup[] = []
  for (const kind of LINK_KIND_ORDER) {
    const rows = links.filter((link) => link.kind === kind).map((link) => linkRow(link))
    if (rows.length) {
      groups.push({ kind, label: LINK_KIND_LABELS.get(kind)?.many ?? kind, rows })
    }
  }
  return groups
}

export function linkFilters(links: IssueLink[]): LinkFilter[] {
  const filters: LinkFilter[] = [{ label: 'All', kind: null, count: links.length }]
  for (const kind of LINK_KIND_ORDER) {
    const count = links.filter((link) => link.kind === kind).length
    if (count) filters.push({ label: LINK_KIND_LABELS.get(kind)?.many ?? kind, kind, count })
  }
  return filters
}


type ActivityEntry =
  | { type: 'comment'; at: number; key: string; comment: IssueComment }
  | { type: 'activity'; at: number; key: string; activity: Activity }
  | { type: 'provider'; at: number; key: string; event: TaskProviderEvent }

export function activityFeed(comments: IssueComment[], activity: Activity[], providerEvents: TaskProviderEvent[] = []): ActivityEntry[] {
  const entries: ActivityEntry[] = [
    ...comments.map((comment): ActivityEntry => ({
      type: 'comment',
      at: comment.createdAt,
      key: `c:${comment.id}`,
      comment,
    })),
    ...activity.map((entry): ActivityEntry => ({
      type: 'activity',
      at: entry.at,
      key: `a:${entry.id}`,
      activity: entry,
    })),
    ...providerEvents.map((event): ActivityEntry => ({
      type: 'provider',
      at: event.at,
      key: `p:${event.id}`,
      event,
    })),
  ]
  return entries.sort((left, right) => left.at - right.at || left.key.localeCompare(right.key))
}

export function linkedArtifactForActivity(activity: Activity, links: IssueLink[]): IssueLink | null {
  if (activity.kind !== 'task_changed' || activity.change !== 'linked' || activity.target?.kind !== 'work') return null
  const targetKey = activity.target.key
  if (!targetKey) return null
  const link = links.find((candidate) => candidate.kind === 'work' && candidate.targetKey === targetKey)
  return link && isArtifactLink(link) ? link : null
}

export function commentSessionLink(
  comment: Pick<IssueComment, 'originSessionId'>,
  sessions: IssueSessionLink[],
): IssueSessionLink | null {
  const origin = comment.originSessionId
  if (!origin) return null
  return sessions.find((candidate) => candidate.sessionId === origin || candidate.agentSessionId === origin) ?? null
}

export function commentSessionName(
  comment: Pick<IssueComment, 'originSessionId'>,
  sessions: IssueSessionLink[],
): string | null {
  if (!comment.originSessionId) return null
  const link = commentSessionLink(comment, sessions)
  return link
    ? sessionDisplayName({ link })
    : comment.originSessionId.slice(0, 8)
}

export type TaskCommentDelivery =
  | { state: 'sent' }
  | { state: 'unsent'; error: string }

export function commentDelivery(comment: Pick<IssueComment, 'unsent' | 'sendError'>): TaskCommentDelivery {
  if (!comment.unsent) return { state: 'sent' }
  return { state: 'unsent', error: comment.sendError?.trim() || 'The provider did not take this comment.' }
}

export function commentAuthorName(
  comment: Pick<IssueComment, 'author' | 'externalAuthor'>,
  self: UserId | null,
): string {
  if (!comment.author) return comment.externalAuthor?.trim() || 'Unknown'
  const name = attributionName(comment.author, self)
  return name.charAt(0).toUpperCase() + name.slice(1)
}
