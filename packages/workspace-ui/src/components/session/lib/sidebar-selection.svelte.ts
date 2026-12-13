import type { SessionReference } from '@solus/contracts/types'
import { SvelteSet } from 'svelte/reactivity'
import { canDriveSession } from '../../../contexts/sharing/resource-roles'
import { sessionListStore } from '../../../contexts/workspace/session-list.store.svelte'
import { getSessionSidebarStore, type SidebarSessionChild } from '../../../contexts/workspace/session-sidebar.store.svelte'
import { getWorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { writeSessionDrag } from '../../../lib/session-drag'
import type { DraftRow } from './draft-list'
import { referencesForRows, type SessionReferenceSources } from './session-reference'
import { SidebarRowReorder } from './sidebar-row-reorder.svelte'
import type { SidebarSession } from './sidebar-rows'

export function createSidebarSelection(openRows: () => SidebarSession[], onSessionSelect: () => void) {
  const session = getWorkspaceContext()
  const sidebarStore = getSessionSidebarStore()
  const rowReorder = new SidebarRowReorder()
  const selectedTaskIds = new SvelteSet<string>()
  let selectionAnchorId = $state<string | null>(null)
  $effect(() => {
    if (!selectedTaskIds.size) return
    const visibleIds = new Set(openRows().map((task) => task.id))
    for (const taskId of selectedTaskIds) {
      if (!visibleIds.has(taskId)) selectedTaskIds.delete(taskId)
    }
  })

  let tooltipQuietAt = $state<{ x: number; y: number } | null>(null)
  const isTooltipQuiet = $derived(tooltipQuietAt !== null || session.router.at('settings'))
  $effect(() => {
    const from = tooltipQuietAt
    if (!from) return
    const move = (event: PointerEvent) => {
      if (Math.abs(event.clientX - from.x) + Math.abs(event.clientY - from.y) > 4) tooltipQuietAt = null
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => window.removeEventListener('pointermove', move)
  })

  let renamingTabId = $state<string | null>(null)

  function startRename(tabId: string | null | undefined): void {
    const tabSession = tabId ? session.sessionFor(tabId) : null
    if (tabSession && !canDriveSession(session.serverIdFor(tabId!), tabSession.id)) return
    renamingTabId = tabId ?? null
  }

  function cancelRename(): void {
    renamingTabId = null
    requestInputFocus()
  }

  function renameRow(
    task: SidebarSession,
    child: SidebarSessionChild | null,
    next: string,
  ) {
    cancelRename()
    const tabId = child ? child.tabId : task.tabIds[0]
    if (tabId) void sidebarStore.renameSession(tabId, next)
  }

  function selectChild(child: SidebarSessionChild) {
    void sidebarStore.selectChild(child)
    requestInputFocus()
    onSessionSelect()
  }

  function selectRow(task: SidebarSession, event?: MouseEvent) {
    if (event?.metaKey || event?.ctrlKey) {
      if (!selectedTaskIds.delete(task.id)) selectedTaskIds.add(task.id)
      selectionAnchorId = task.id
      return
    }
    if (event?.shiftKey && selectionAnchorId) {
      const rows = openRows()
      const from = rows.findIndex((row) => row.id === selectionAnchorId)
      const to = rows.findIndex((row) => row.id === task.id)
      if (from >= 0 && to >= 0) {
        selectedTaskIds.clear()
        for (const row of rows.slice(
          Math.min(from, to),
          Math.max(from, to) + 1,
        )) {
          selectedTaskIds.add(row.id)
        }
        return
      }
    }
    selectedTaskIds.clear()
    selectionAnchorId = null
    if (renamingTabId) return
    sidebarStore.acknowledgeRow(task)
    sidebarStore.prepareOpen(task)
    if (event && event.detail > 0) tooltipQuietAt = { x: event.clientX, y: event.clientY }
    sidebarStore.setNestedOpen(task, true)
    void sidebarStore.selectTask(task)
    requestInputFocus()
    onSessionSelect()
  }

  function selectedTasks(): SidebarSession[] {
    return openRows().filter((task) => selectedTaskIds.has(task.id))
  }

  const referenceSources: SessionReferenceSources = {
    sessionFor: (tabId) => session.sessionFor(tabId),
    serverIdFor: (tabId) => session.serverIdFor(tabId),
    listed: (sessionId) => sessionListStore.listed(sessionId),
  }

  function dragSessions(event: DragEvent, references: readonly SessionReference[]) {
    event.stopPropagation()
    if (!event.dataTransfer || references.length === 0) {
      event.preventDefault()
      return
    }
    writeSessionDrag(event.dataTransfer, references)
  }

  function dragRow(event: DragEvent, task: SidebarSession) {
    const rows = selectedTaskIds.has(task.id) ? selectedTasks() : [task]
    dragSessions(event, referencesForRows(referenceSources, rows))
    const reorderData = event.defaultPrevented || rows.length !== 1 ? null : event.dataTransfer
    if (reorderData) reorderData.effectAllowed = 'all'
    rowReorder.begin(reorderData ? task.key : null, event.clientY)
  }

  function dragDraft(event: DragEvent, draft: DraftRow) {
    const reference = sidebarStore.draftReferenceForRow(draft)
    dragSessions(event, reference ? [reference] : [])
  }

  function dragChild(event: DragEvent, child: SidebarSessionChild) {
    dragSessions(event, referencesForRows(referenceSources, [{ tabIds: child.tabId ? [child.tabId] : [], sessionId: child.sessionId }]))
  }

  return {
    selectedTaskIds,
    selectedTasks,
    rowReorder,
    get isTooltipQuiet() { return isTooltipQuiet },
    get renamingTabId() { return renamingTabId },
    startRename,
    cancelRename,
    renameRow,
    selectRow,
    selectChild,
    dragRow,
    dragDraft,
    dragChild,
  }
}
