import type { PinnedSession } from '@solus/contracts/types'
import type { DraftRow } from './draft-list'
import type { SidebarSession } from './sidebar-rows'
import type { SidebarFolder } from './sidebar-project-folders'

export type SidebarSection = 'sessions' | 'shared' | 'pinned' | 'working' | 'cloud' | 'snoozed' | 'completed'
export type SidebarShelf = Exclude<SidebarSection, 'sessions' | 'pinned'>

export type SidebarListItem =
  | { kind: 'draft'; key: string; draft: DraftRow; folderKey?: string }
  | { kind: 'drafts-divider'; key: string }
  | { kind: 'header'; key: string; section: SidebarShelf; members: readonly SidebarSession[]; count: number; isOpen: boolean; canToggle: boolean }
  | { kind: 'folder'; key: string; folder: SidebarFolder }
  | { kind: 'folder-reveal'; key: string; folderKey: string; hiddenCount: number; showsAllSessions: boolean }
  | { kind: 'session'; key: string; section: SidebarSection; session: SidebarSession; folderKey?: string }
  | { kind: 'pinned'; key: string; pin: PinnedSession }

type SidebarListHeader = Extract<SidebarListItem, { kind: 'header' }>
export type SidebarListRow = Exclude<SidebarListItem, SidebarListHeader>

export function groupSidebarListItems(items: readonly SidebarListItem[]) {
  const mainRows: SidebarListRow[] = []
  const shelves: { header: SidebarListHeader; rows: SidebarListRow[] }[] = []
  let rows = mainRows
  for (const item of items) {
    if (item.kind === 'header') {
      rows = []
      shelves.push({ header: item, rows })
    } else {
      rows.push(item)
    }
  }
  const hasLiveRows = mainRows.some((row) => row.kind !== 'draft' && row.kind !== 'drafts-divider')
  return { mainRows, shelves, hasLiveRows }
}

export interface PinnedEntry {
  pin: PinnedSession
  row: SidebarSession | null
}

export interface SidebarListInput {
  drafts: readonly DraftRow[]
  sessions: readonly SidebarSession[]
  shared: readonly SidebarSession[]
  pinned: readonly PinnedEntry[]
  working: readonly SidebarSession[]
  cloud: readonly SidebarSession[]
  snoozed: readonly SidebarSession[]
  completed: readonly SidebarSession[]
  isSharedOpen: boolean
  isWorkingOpen: boolean
  isCloudOpen: boolean
  isSnoozedOpen: boolean
  isCompletedOpen: boolean
  shelfRevealRowId: string | null
}

export function sessionItem(task: SidebarSession, section: SidebarSection): Extract<SidebarListItem, { kind: 'session' }> {
  const isCard = section === 'sessions' || section === 'shared' || section === 'working' || section === 'cloud'
  const variant = isCard ? 'card' : 'slim'
  return { kind: 'session', key: `${task.key}:${variant}`, section, session: task }
}

export function sectionItems(
  name: SidebarShelf,
  tasks: readonly SidebarSession[],
  isOpen: boolean,
  shelfRevealRowId: string | null,
): SidebarListItem[] {
  if (tasks.length === 0) return []
  const shown = isOpen ? tasks : tasks.filter((task) => task.id === shelfRevealRowId)
  return [
    {
      kind: 'header',
      key: `header:${name}`,
      section: name,
      members: tasks,
      count: tasks.length,
      isOpen,
      canToggle: tasks.some((task) => task.id !== shelfRevealRowId),
    },
    ...shown.map((task) => sessionItem(task, name)),
  ]
}

export function pinnedItems(entries: readonly PinnedEntry[]): SidebarListItem[] {
  return entries.map((entry): SidebarListItem =>
    entry.row
      ? sessionItem(entry.row, 'pinned')
      : { kind: 'pinned', key: `pinned:${entry.pin.serverId ?? ''}:${entry.pin.sessionId}`, pin: entry.pin },
  )
}

export function filterPinnedEntries(entries: readonly PinnedEntry[], query: string, matchesChild?: (row: SidebarSession) => boolean): readonly PinnedEntry[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return entries
  return entries.filter((entry) =>
    (entry.row ? `${entry.row.title} ${entry.row.automationName ?? ''} ${entry.row.serviceName ?? ''} ${entry.row.projectLabel}` : entry.pin.title).toLocaleLowerCase().includes(needle) || (entry.row && matchesChild?.(entry.row)),
  )
}

export function draftItem(draft: DraftRow): Extract<SidebarListItem, { kind: 'draft' }> {
  return { kind: 'draft', key: `draft:${draft.draftId}`, draft }
}

export function draftItems(drafts: readonly DraftRow[]): SidebarListItem[] {
  if (drafts.length === 0) return []
  return [...drafts.map(draftItem), { kind: 'drafts-divider', key: 'drafts-divider' }]
}

export function buildSidebarListItems(input: SidebarListInput): SidebarListItem[] {
  return [
    ...pinnedItems(input.pinned),
    ...draftItems(input.drafts),
    ...input.sessions.map((task) => sessionItem(task, 'sessions')),
    ...sectionItems('shared', input.shared, input.isSharedOpen, input.shelfRevealRowId),
    ...sectionItems('working', input.working, input.isWorkingOpen, input.shelfRevealRowId),
    ...sectionItems('cloud', input.cloud, input.isCloudOpen, input.shelfRevealRowId),
    ...sectionItems('snoozed', input.snoozed, input.isSnoozedOpen, input.shelfRevealRowId),
    ...sectionItems('completed', input.completed, input.isCompletedOpen, input.shelfRevealRowId),
  ]
}

export function sidebarListOrderKey(
  items: readonly ({ kind: string; key: string } | SidebarListItem)[],
): string {
  return items
    .map((item) => ('section' in item && item.kind === 'session' ? `${item.key}:${item.section}` : item.key))
    .join('\0')
}
