import { type Activity } from '@solus/contracts/activity'
import { sameUser, type User, type UserId } from '@solus/contracts/user'
import { z } from 'zod'
import { labelChangeText } from '../../../lib/label-activity'
import {
  attributionName,
  heldPromptOwner,
  otherPerson,
  permissionDecisionNotice,
  rateLimitDecisionNotice,
} from '../../presence/lib/actor-name'
import { CATEGORY_META, TASK_CATEGORIES } from '../../tasks/lib/tasks-api'

export interface ActivityLine {
  person: User | null
  who: string
  predicate: string
  text: string
  glyph: string
}

const GLYPHS = {
  plus: 'M7 2.6v8.8M2.6 7h8.8',
  arrow: 'M2.6 7h8.8M8 3.6L11.4 7 8 10.4',
  link: 'M5.8 8.2a2.2 2.2 0 003.3.2l2-2a2.2 2.2 0 00-3.1-3.1l-1.1 1.1M8.2 5.8a2.2 2.2 0 00-3.3-.2l-2 2a2.2 2.2 0 003.1 3.1l1.1-1.1',
  clock: 'M7 12.6A5.6 5.6 0 107 1.4a5.6 5.6 0 000 11.2M7 4.4V7l2 1.2',
} as const

export function activityLine(activity: Activity, self: UserId | null): ActivityLine {
  const name = attributionName(activity.by, self)
  const who = name.charAt(0).toUpperCase() + name.slice(1)
  const person = activity.by.kind === 'user' ? otherPerson(activity.by.user, self) : null
  const line = (predicate: string, glyph: string = GLYPHS.arrow): ActivityLine => ({ person, who, predicate, text: `${who} ${predicate}`, glyph })
  if (activity.kind === 'task_changed') return taskLine(activity, line)
  const divider = dividerPredicate(activity)
  if (divider && !person) {
    const predicate = divider.charAt(0).toUpperCase() + divider.slice(1)
    return { person, who: '', predicate, text: predicate, glyph: GLYPHS.arrow }
  }
  return line(divider ?? sessionPredicate(activity, self) ?? subjectPredicate(activity, self))
}

export function dividesThread(activity: Activity): boolean {
  return dividerPredicate(activity) !== null
}

function dividerPredicate(activity: Activity): string | null {
  switch (activity.kind) {
    case 'forked': return activity.midRun ? 'forked mid-run from' : 'forked from'
    case 'moved_to_worktree': return activity.projectFolder ? 'continued in the project folder on' : 'continued in worktree'
    case 'moved_to_folder': return activity.chat ? 'continued in a chat' : 'continued in project'
    case 'agent_switched': return 'continued with'
    case 'claude_auto_fallback': return 'asked for approval because Claude Auto was unavailable'
    case 'codebase_formed': return 'made codebase'
    case 'plan_decided': return activity.newSessionId ? 'started a new session implementing' : null
    default: return null
  }
}

function sessionPredicate(activity: Activity, self: UserId | null): string | null {
  switch (activity.kind) {
    case 'mcp_app': return `opened ${activity.app.title}`
    case 'browser_captured': return 'captured a browser page'
    case 'browser_recorded': return 'recorded a browser page'
    case 'stopped': return 'stopped the agent'
    case 'plan_decided': return `${activity.decision} the plan`
    case 'permission_decided': return permissionDecisionNotice(activity.decision, permissionSubject(activity.tool))
    case 'question_answered': return 'answered the question'
    case 'rate_limit_decided': return rateLimitDecisionNotice(activity.action)
    case 'queued_prompt_changed': return `${activity.change} ${heldPromptOwner(activity.author, self)} held prompt`
    case 'worktree_offered': return `found the agent working in worktree ${activity.branch || activity.path}`
    case 'worktree_offer_decided': return worktreeOfferPredicate(activity.resolution.decision)
    default: return null
  }
}

function permissionSubject(tool: string): string {
  if (tool === 'ExitPlanMode') return 'the plan'
  if (tool === 'item/commandExecution/requestApproval') return 'a command'
  if (tool === 'item/fileChange/requestApproval') return 'a file change'
  if (tool === 'item/permissions/requestApproval') return 'more permissions'
  if (tool.startsWith('item/') || tool.startsWith('mcpServer/')) return 'a tool call'
  return tool
}

function worktreeOfferPredicate(decision: 'switched' | 'kept' | 'failed'): string {
  if (decision === 'switched') return "switched to the agent's worktree"
  if (decision === 'kept') return 'kept the current checkout'
  return "could not switch to the agent's worktree"
}

function subjectPredicate(activity: Activity, self: UserId | null): string {
  const subject = activity.subject.kind
  switch (activity.kind) {
    case 'renamed': return `renamed this ${subject}`
    case 'shared': return activity.with === 'organization' ? `shared this ${subject} with the organization` : `shared this ${subject}`
    case 'mentioned': return self && sameUser(activity.userId, self) ? 'mentioned you' : 'mentioned a teammate'
    default: return `changed this ${subject}`
  }
}

function taskLine(
  activity: Extract<Activity, { kind: 'task_changed' }>,
  line: (predicate: string, glyph?: string) => ActivityLine,
): ActivityLine {
  const target = activity.target?.title || activity.target?.key || ''
  switch (activity.change) {
    case 'created': return line('created this issue', GLYPHS.plus)
    case 'status_changed': return line(`moved this to ${statusName(activity.to)}`)
    case 'priority_changed': return line(`set priority to ${activity.to ?? 'none'}`)
    case 'assignee_changed': return line(`assigned this to ${activity.to ?? 'nobody'}`)
    case 'due_date_changed': return line(`set the target to ${activity.to ?? 'none'}`)
    case 'title_changed': return line('renamed this issue')
    case 'labels_changed': return line(labelsChangedPredicate(activity.from, activity.to))
    case 'linked': return line(`linked ${target}`, GLYPHS.link)
    case 'unlinked': return line(`unlinked ${target}`, GLYPHS.link)
    case 'session_started': return { person: null, who: '', predicate: 'Session started', text: 'Session started', glyph: GLYPHS.clock }
  }
}

export function showsActivity(activity: Activity, self: UserId | null): boolean {
  if (activity.kind === 'mcp_app' || activity.kind === 'browser_captured' || activity.kind === 'browser_recorded') return true
  if (activity.kind === 'seat_needed') return false
  if (activity.kind === 'stopped' || dividesThread(activity)) return true
  if (activity.by.kind !== 'user') return true
  return otherPerson(activity.by.user, self) !== null
}

const labelSnapshotSchema = z.array(z.string())

function labelSnapshot(value: string | null | undefined): string[] | null {
  if (value == null) return null
  try {
    const parsed = labelSnapshotSchema.safeParse(JSON.parse(value))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function labelsChangedPredicate(fromValue: string | null | undefined, toValue: string | null | undefined): string {
  const before = labelSnapshot(fromValue)
  const after = labelSnapshot(toValue)
  if (!before || !after) return 'changed the labels'
  const beforeNames = new Set(before)
  const afterNames = new Set(after)
  const added = after.filter((label) => !beforeNames.has(label))
  const removed = before.filter((label) => !afterNames.has(label))
  if (!added.length && !removed.length) return 'changed the labels'
  return labelChangeText('', added, removed).trimStart()
}

function statusName(status: string | null | undefined): string {
  if (!status) return 'unknown'
  const category = TASK_CATEGORIES.find((candidate) => candidate === status)
  return category ? CATEGORY_META[category].label : status
}
