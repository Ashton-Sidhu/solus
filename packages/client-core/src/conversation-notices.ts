import { sameUser, type UserId } from '@solus/contracts/user'
import type { Activity } from '@solus/contracts/activity'

const AGENT_NOTICE_RE = /^\s*\[(request interrupted|request cancelled|request canceled)[^\]]*\]\s*$/i

const NO_REPLY_RE = /^\s*\[?\s*no response requested\.?\s*\]?\s*$/i

export function isNoReplyNotice(content: string): boolean {
  return NO_REPLY_RE.test(content)
}

export function isAgentNotice(content: string): boolean {
  return AGENT_NOTICE_RE.test(content) || NO_REPLY_RE.test(content)
}

export function dividesThread(activity: Activity): boolean {
  return dividerPredicate(activity) !== null
}

export function dividerPredicate(activity: Activity): string | null {
  switch (activity.kind) {
    case 'forked': return activity.midRun ? 'forked mid-run from' : 'forked from'
    case 'moved_to_worktree': return activity.projectFolder ? 'continued in the project folder on' : 'continued in worktree'
    case 'moved_to_folder': return activity.chat ? 'continued in a chat' : 'continued in project'
    case 'agent_switched': return 'continued with'
    case 'worktree_space_reclaimed': return `deleted ${activity.folders.join(', ').replace(/, ([^,]*)$/, ' and $1')} to free space. Reinstall before you continue.`
    case 'claude_auto_fallback': return 'asked for approval because Claude Auto was unavailable'
    case 'codebase_formed': return 'made project'
    case 'plan_decided': return activity.newSessionId ? 'started a new session implementing' : null
    default: return null
  }
}

export function showsActivity(activity: Activity, self: UserId | null): boolean {
  if (activity.kind === 'mcp_app' || activity.kind === 'browser_captured' || activity.kind === 'browser_recorded') return true
  if (activity.kind === 'seat_needed') return false
  if (activity.kind === 'stopped' || dividesThread(activity)) return true
  if (activity.by.kind !== 'user') return true
  return self !== null && !sameUser(activity.by.user.id, self)
}
