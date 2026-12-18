import type { DotMarkName } from '@solus/client-core/dot-marks'
import { urgentGroupStatus, type SessionGroupStatus } from '@solus/client-core/session-groups'
import { isGlyphStatus, sidebarStatusFor } from './sidebar-rows'
import type { SidebarSession, SidebarStatus } from './sidebar-rows'
import type { AttentionState } from '../../../lib/sessionUtils'

export function nestedRowParents(
  rows: readonly Pick<SidebarSession, 'id' | 'lifecycle'>[],
  parentSessionOf: ReadonlyMap<string, string>,
  rowOfSession: ReadonlyMap<string, string>,
): Map<string, string> {
  const lifecycleOf = new Map(rows.map((row) => [row.id, row.lifecycle]))

  function topRowOf(rowId: string): string | null {
    const seen = new Set([rowId])
    let current = rowId
    for (;;) {
      const parentSessionId = parentSessionOf.get(current)
      const parentRowId = parentSessionId ? rowOfSession.get(parentSessionId) : undefined
      if (!parentRowId || !lifecycleOf.has(parentRowId) || parentRowId === current) return current
      if (seen.has(parentRowId)) return null
      seen.add(parentRowId)
      current = parentRowId
    }
  }

  const parents = new Map<string, string>()
  for (const rowId of parentSessionOf.keys()) {
    if (!lifecycleOf.has(rowId)) continue
    const top = topRowOf(rowId)
    if (top && top !== rowId && lifecycleOf.get(top) === 'active') parents.set(rowId, top)
  }
  return parents
}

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

export function groupActivityLabel(mark: DotMarkName): string {
  if (mark === 'offline') return 'Offline'
  if (mark === 'starting') return 'Starting'
  if (mark === 'background') return 'Background'
  return 'Working'
}

type GroupChild = { attention: AttentionState; unread: boolean }

function groupStatus(status: SidebarStatus, unread: boolean, woke = false): SessionGroupStatus | null {
  if (isGlyphStatus(status)) return status
  if (status === 'running' || status === 'starting' || status === 'background') return status
  if (woke) return 'woke'
  return unread ? 'finished' : null
}

export function childGroupStatus(children: readonly GroupChild[]): SessionGroupStatus | null {
  let status: SessionGroupStatus | null = null
  for (const child of children) {
    status = urgentGroupStatus(status, groupStatus(sidebarStatusFor(child.attention), child.unread))
  }
  return status
}

export function hiddenGroupStatus(
  rows: readonly SidebarSession[],
  children: (row: SidebarSession) => readonly GroupChild[],
  revealedId?: string | null,
  start = 0,
): SessionGroupStatus | null {
  let status: SessionGroupStatus | null = null
  for (let index = start; index < rows.length; index++) {
    const row = rows[index]
    if (row.id === revealedId) continue
    status = urgentGroupStatus(status, groupStatus(row.status, row.unread, row.woke))
    status = urgentGroupStatus(status, childGroupStatus(children(row)))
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

export function revealSessionGroup(group: HTMLElement, smooth: boolean): void {
  const parent = group.parentElement
  if (!parent) return
  let viewport = parent.parentElement
  while (viewport && viewport.scrollHeight <= viewport.clientHeight) viewport = viewport.parentElement
  while (viewport && !['auto', 'scroll'].includes(getComputedStyle(viewport).overflowY)) viewport = viewport.parentElement
  if (!viewport) return
  const bounds = viewport.getBoundingClientRect()
  const rows = group.querySelectorAll('[data-nested-session]')
  const preview = rows[Math.min(rows.length, 3) - 1]
  if (!preview) return
  const overflow = preview.getBoundingClientRect().bottom - bounds.bottom + 4
  const room = parent.getBoundingClientRect().top - bounds.top
  if (overflow > 0 && room > 0) {
    viewport.scrollBy({ top: Math.min(overflow, room), behavior: smooth ? 'smooth' : 'instant' })
  }
}
