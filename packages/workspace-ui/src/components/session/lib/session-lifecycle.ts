import { relativeTime } from '../../../lib/relative-time'
import type { SidebarSession } from './sidebar-rows'

/**
 * The sentence for a snoozed or done session: "Snoozed until Dec 4, 9:00 AM"
 * or "Done 3m ago". Null for an active session. The tooltip's lifecycle line
 * and the conversation's status line say the same thing.
 */
export function sessionLifecycleLabel(row: Pick<SidebarSession, 'lifecycle' | 'snoozedUntil' | 'completedAt'>, now: number): string | null {
  if (row.lifecycle === 'snoozed') {
    if (row.snoozedUntil <= 0) return 'Snoozed'
    const until = new Date(row.snoozedUntil).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    return `Snoozed until ${until}`
  }
  if (row.lifecycle === 'completed') return row.completedAt > 0 ? `Done ${relativeTime(row.completedAt, now)}` : 'Done'
  return null
}
