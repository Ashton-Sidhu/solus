import type { SidebarSessionChild } from '../../../contexts/workspace/session-sidebar.store.svelte'
import type { ListProjectOption } from '../../ui/list-page/list-page'
import type { DraftRow } from './draft-list'
import { draftItem, pinnedItems, sectionItems, sessionItem, type PinnedEntry, type SidebarListItem } from './sidebar-list-items'
import { sidebarStatusFor, type SidebarSession } from './sidebar-rows'

const PROJECT_FOLDER_PREVIEW_COUNT = 6

/**
 * The sidebar's project view (docs/plans/sidebar-project-view.md): the
 * person's open sessions and drafts in one folder per project. A draft leads
 * its folder, because it is the prompt the person is about to send there. The
 * Pinned section comes first. Shared with you, Snoozed, and Completed stay
 * below, as in the status view. There is no Working section: a busy session stays in its
 * project's folder, and its row shows that it works.
 */
export interface SidebarFolder {
  /** The project's group key (`SidebarSession.groupKey`). */
  key: string
  /** The project's row, when the workspace knows it: the path of one checkout
   *  and its host. Null for a project the workspace cannot name. */
  project: ListProjectOption | null
  label: string
  /** The folder's sessions and drafts together. */
  count: number
  isOpen: boolean
  /** A session outside the visible rows needs the person. */
  hasHiddenAttention: boolean
}

/** A row that wants the person: unread output, a question, a permission
 *  request, a plan, or an error. */
export function needsAttention(row: Pick<SidebarSession, 'unread' | 'status'>): boolean {
  return row.unread || row.status === 'question' || row.status === 'approval' || row.status === 'plan' || row.status === 'error'
}

/**
 * A folder's sessions, the one the person last sent a prompt to first. A
 * session they have not sent to here goes by when it started. A reply, a wake,
 * or an automation's prompt does not move a row, so the list does not move
 * under the pointer while agents work.
 */
export function sortBySent(rows: readonly SidebarSession[], sentAt: (row: SidebarSession) => number): SidebarSession[] {
  const at = new Map(rows.map((row) => [row, Math.max(row.createdAt, sentAt(row))]))
  return rows.toSorted((a, b) => at.get(b)! - at.get(a)! || a.id.localeCompare(b.id))
}

export interface ProjectFolderInput {
  /** The person's own open sessions, working or not, already scoped by the
   *  project filter and the search. */
  sessions: readonly SidebarSession[]
  /** Unsent prompts, scoped by the project filter (`draftRows`). */
  drafts: readonly DraftRow[]
  /** Every project in the column's order (`SessionSidebarStore.projectFilterChoices`). */
  projects: readonly ListProjectOption[]
  folderView: (folderKey: string) => 'closed' | 'preview' | 'all' | 'search'
  nestedSessionsFor: (row: SidebarSession) => readonly Pick<SidebarSessionChild, 'attention' | 'unread'>[]
  sentAt: (row: SidebarSession) => number
  /** The row holding the conversation on screen, even if it falls outside the preview. */
  shelfRevealRowId: string | null
}

export interface ProjectFolderRows {
  folder: SidebarFolder
  /** The folder's drafts, in the order they were opened. A closed folder shows none. */
  drafts: DraftRow[]
  rows: SidebarSession[]
  /** How many sessions the preview hides, even when all are shown. */
  hiddenCount: number
  showsAllSessions: boolean
}

/** One folder per project that has an open session or a draft, in project
 *  order. One pass over the rows; a project the workspace cannot name comes
 *  last, under the name its rows carry. */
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
    let hasHiddenAttention = false
    for (let index = previewCount; index < rows.length; index++) {
      const row = rows[index]
      if (row.id === input.shelfRevealRowId) {
        shown.push(row)
      } else if (!showsAllSessions && !hasHiddenAttention) {
        hasHiddenAttention = needsAttention(row) || input.nestedSessionsFor(row).some((child) =>
          needsAttention({ unread: child.unread, status: sidebarStatusFor(child.attention) }),
        )
      }
    }
    const project = projectByKey.get(key) ?? null
    return {
      folder: {
        key,
        project,
        label: project?.label ?? rows[0]?.projectLabel ?? drafts[0].projectLabel,
        count: rows.length + drafts.length,
        isOpen,
        hasHiddenAttention,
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
  snoozed: readonly SidebarSession[]
  completed: readonly SidebarSession[]
  isSharedOpen: boolean
  isSnoozedOpen: boolean
  isCompletedOpen: boolean
}

/** The project view as one list, so a row that changes place animates as the
 *  status view's rows do (docs/plans/sidebar-motion.md). */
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
    ...sectionItems('snoozed', input.snoozed, input.isSnoozedOpen, input.shelfRevealRowId),
    ...sectionItems('completed', input.completed, input.isCompletedOpen, input.shelfRevealRowId),
  )
  return items
}
