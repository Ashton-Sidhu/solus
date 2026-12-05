import type { Issue } from '@solus/contracts/task-types'
import type { SessionMeta } from '@solus/contracts/types'
import type { SidebarSessionChild } from '../../../../contexts/workspace/session-sidebar.store.svelte'
import type { PickerEntry } from './picker-rows'

export type PickerRowMenu =
  | { kind: 'task'; task: Issue; x: number; y: number }
  | {
      kind: 'session'
      session: Pick<SidebarSessionChild, 'tabId' | 'sessionId' | 'serverId' | 'attention'>
      conversation: SessionMeta | null
      x: number
      y: number
    }

export function hasRowMenu(entry: PickerEntry | null): boolean {
  if (!entry || entry.kind === 'record') return false
  return entry.kind !== 'conversation' || !!entry.meta.serverId
}

export function rowMenuFor(entry: PickerEntry, x: number, y: number): PickerRowMenu | null {
  if (!hasRowMenu(entry)) return null
  if (entry.kind === 'task') return { kind: 'task', task: entry.task, x, y }
  if (entry.kind === 'session') return { kind: 'session', session: entry.session, conversation: null, x, y }
  if (entry.kind !== 'conversation' || !entry.meta.serverId) return null
  return {
    kind: 'session',
    session: { sessionId: entry.meta.sessionId, serverId: entry.meta.serverId, attention: null },
    conversation: entry.meta,
    x,
    y,
  }
}
