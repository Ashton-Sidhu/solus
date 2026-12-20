import { urgentGroupStatus, type SessionGroupStatus } from '@solus/client-core/session-groups'
import { isGlyphStatus } from './sidebar-rows'
import type { SidebarSession, SidebarStatus } from './sidebar-rows'

export function delegatedRows<T>(
  rootSessionId: string,
  rows: readonly T[],
  sessionOf: (row: T) => { id: string; parentSessionId?: string | null } | null,
): T[] {
  const parentIds = new Set([rootSessionId])
  const candidates = rows.flatMap((row) => {
    const session = sessionOf(row)
    return session?.parentSessionId ? [{ row, id: session.id, parentSessionId: session.parentSessionId }] : []
  })
  const found: T[] = []
  let hasGrown = true
  while (hasGrown) {
    hasGrown = false
    for (let i = 0; i < candidates.length;) {
      const candidate = candidates[i]
      if (!parentIds.has(candidate.parentSessionId)) {
        i++
        continue
      }
      candidates.splice(i, 1)
      if (parentIds.has(candidate.id)) continue
      parentIds.add(candidate.id)
      found.push(candidate.row)
      hasGrown = true
    }
  }
  return found
}

function groupStatus(status: SidebarStatus, unread: boolean, woke = false): SessionGroupStatus | null {
  if (isGlyphStatus(status)) return status
  if (status === 'running' || status === 'starting' || status === 'background') return status
  if (woke) return 'woke'
  return unread ? 'finished' : null
}

export function hiddenGroupStatus(
  rows: readonly SidebarSession[],
  revealedId?: string | null,
  start = 0,
): SessionGroupStatus | null {
  let status: SessionGroupStatus | null = null
  for (let index = start; index < rows.length; index++) {
    const row = rows[index]
    if (row.id === revealedId) continue
    status = urgentGroupStatus(status, groupStatus(row.status, row.unread, row.woke))
    if (status === 'question') break
  }
  return status
}

export const GROUP_STATUS_LABEL = {
  approval: 'Approval needed',
  question: 'Input needed',
  plan: 'Plan ready',
  action: 'Needs you',
  error: 'Failed',
  limit: 'Rate limited',
  woke: 'Woke',
  finished: 'Finished',
  starting: 'Starting',
  running: 'Working',
  background: 'Background work',
} satisfies Record<SessionGroupStatus, string>
