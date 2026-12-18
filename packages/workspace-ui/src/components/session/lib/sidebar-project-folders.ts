import type { SidebarSessionChild } from '../../../contexts/workspace/session-sidebar.store.svelte'
import type { ListProjectOption } from '../../ui/list-page/list-page'
import type { DraftRow } from './draft-list'
import { draftItem, pinnedItems, sectionItems, sessionItem, type PinnedEntry, type SidebarListItem } from './sidebar-list-items'
import type { SidebarSession } from './sidebar-rows'
import type { SessionGroupStatus } from '@solus/client-core/session-groups'
import { hiddenGroupStatus } from './session-tree'

const PROJECT_FOLDER_PREVIEW_COUNT = 6

export interface SidebarFolder {
  key: string
  project: ListProjectOption | null
  label: string
  members: readonly SidebarSession[]
  count: number
  isOpen: boolean
  hiddenStatus: SessionGroupStatus | null
}

export function sortBySent(rows: readonly SidebarSession[], sentAt: (row: SidebarSession) => number): SidebarSession[] {
  const at = new Map(rows.map((row) => [row, Math.max(row.createdAt, sentAt(row))]))
  return rows.toSorted((a, b) => at.get(b)! - at.get(a)! || a.id.localeCompare(b.id))
}

export interface ProjectFolderInput {
  sessions: readonly SidebarSession[]
  drafts: readonly DraftRow[]
  projects: readonly ListProjectOption[]
  folderView: (folderKey: string) => 'closed' | 'preview' | 'all' | 'search'
  nestedSessionsFor: (row: SidebarSession) => readonly Pick<SidebarSessionChild, 'attention' | 'unread'>[]
  sentAt: (row: SidebarSession) => number
  shelfRevealRowId: string | null
}

export interface ProjectFolderRows {
  folder: SidebarFolder
  drafts: DraftRow[]
  rows: SidebarSession[]
  hiddenCount: number
  showsAllSessions: boolean
}

export function buildProjectFolders(input: ProjectFolderInput): ProjectFolderRows[] {
  const rowsByKey = new Map<string, SidebarSession[]>()
  for (const row of input.sessions) {
    const rows = rowsByKey.get(row.groupKey)
    if (rows) rows.push(row)
    else rowsByKey.set(row.groupKey, [row])
  }
  const draftsByKey = new Map<string, DraftRow[]>()
  for (const draft of input.drafts) {
    const drafts = draftsByKey.get(draft.groupKey)
    if (drafts) drafts.push(draft)
    else draftsByKey.set(draft.groupKey, [draft])
  }
  const projectByKey = new Map(input.projects.map((project) => [project.key, project]))
  const usedKeys = new Set([...rowsByKey.keys(), ...draftsByKey.keys()])
  const orderedKeys = [
    ...input.projects.map((project) => project.key).filter((key) => usedKeys.has(key)),
    ...[...usedKeys].filter((key) => !projectByKey.has(key)),
  ]
  return orderedKeys.map((key) => {
    const rows = sortBySent(rowsByKey.get(key) ?? [], input.sentAt)
    const drafts = draftsByKey.get(key) ?? []
    const view = input.folderView(key)
    const isOpen = view !== 'closed'
    const showsAllSessions = view === 'all'
    const previewCount = view === 'search' ? rows.length : isOpen ? PROJECT_FOLDER_PREVIEW_COUNT : 0
    const shown = rows.slice(0, previewCount)
    if (input.shelfRevealRowId && !showsAllSessions) {
      const revealed = rows.find((row, index) => index >= previewCount && row.id === input.shelfRevealRowId)
      if (revealed) shown.push(revealed)
    }
    const project = projectByKey.get(key) ?? null
    return {
      folder: {
        key,
        project,
        label: project?.label ?? rows[0]?.projectLabel ?? drafts[0].projectLabel,
        members: rows,
        count: rows.length + drafts.length,
        isOpen,
        hiddenStatus: showsAllSessions ? null : hiddenGroupStatus(rows, input.nestedSessionsFor, input.shelfRevealRowId, previewCount),
      },
      drafts: isOpen ? drafts : [],
      rows: showsAllSessions ? rows : shown,
      hiddenCount: isOpen ? rows.length - shown.length : 0,
      showsAllSessions,
    }
  })
}

export interface ProjectListInput extends ProjectFolderInput {
  shared: readonly SidebarSession[]
  pinned: readonly PinnedEntry[]
  cloud: readonly SidebarSession[]
  snoozed: readonly SidebarSession[]
  completed: readonly SidebarSession[]
  isSharedOpen: boolean
  isCloudOpen: boolean
  isSnoozedOpen: boolean
  isCompletedOpen: boolean
}

export function buildProjectListItems(input: ProjectListInput): SidebarListItem[] {
  const items: SidebarListItem[] = pinnedItems(input.pinned)
  for (const { folder, drafts, rows, hiddenCount, showsAllSessions } of buildProjectFolders(input)) {
    items.push({ kind: 'folder', key: `folder:${folder.key}`, folder })
    for (const draft of drafts) items.push({ ...draftItem(draft), folderKey: folder.key })
    for (const row of rows) items.push({ ...sessionItem(row, 'sessions'), folderKey: folder.key })
    if (hiddenCount > 0) {
      items.push({ kind: 'folder-reveal', key: `folder-reveal:${folder.key}`, folderKey: folder.key, hiddenCount, showsAllSessions })
    }
  }
  items.push(
    ...sectionItems('shared', input.shared, input.isSharedOpen, input.shelfRevealRowId),
    ...sectionItems('cloud', input.cloud, input.isCloudOpen, input.shelfRevealRowId),
    ...sectionItems('snoozed', input.snoozed, input.isSnoozedOpen, input.shelfRevealRowId),
    ...sectionItems('completed', input.completed, input.isCompletedOpen, input.shelfRevealRowId),
  )
  return items
}
