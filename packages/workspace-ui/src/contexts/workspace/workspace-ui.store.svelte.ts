import type { PickerResultType } from '../../components/session/unified-picker/lib/picker-result-types'
import { SvelteSet } from 'svelte/reactivity'
import type { PickerScope } from '../../components/session/unified-picker/lib/picker-scope'
import type { PickerSearchMode, PickerSort } from '../../components/session/unified-picker/lib/picker-search'
import { NO_PICKER_FILTERS, type PickerFilters } from '../../components/session/unified-picker/lib/picker-filters'
import type { ProjectPageScope } from '../projects/project-catalog'
import { loadProjectPageScope, saveProjectPageScope } from '../projects/page-scope-preference'


export type LinkPrompt =
  | { kind: 'session-task'; tabId: string }
  | { kind: 'session-pr'; serverId: string; sessionId: string }
  | { kind: 'task-session'; taskId: string }

export interface SessionWorkspaceTarget {
  sessionId: string
  serverId: string
  recovery?: boolean
  scratch?: boolean
  anchor?: { x: number; y: number }
  destinationPath?: string
}

export class WorkspaceUiStore {
  unifiedPickerOpen = $state(false)
  pickerScope = $state<PickerScope>({ kind: 'current' })
  pickerSort = $state<PickerSort>('relevance')
  pickerSearchMode = $state<PickerSearchMode>('full-text')
  pickerFilters = $state<PickerFilters>(NO_PICKER_FILTERS)
  pickerResultType = $state<PickerResultType>('all')

  sessionWorkspace = $state<SessionWorkspaceTarget | null>(null)
  sessionRename = $state<{ tabId: string } | null>(null)
  linkPrompt = $state<LinkPrompt | null>(null)
  private pageScope = $state<ProjectPageScope>(loadProjectPageScope())

  get projectPageScope(): ProjectPageScope { return this.pageScope }

  set projectPageScope(scope: ProjectPageScope) {
    this.pageScope = scope
    saveProjectPageScope(scope)
  }
  readonly continuingWorktreeTabIds = new SvelteSet<string>()

  beginContinueInWorktree(tabId: string): void {
    this.continuingWorktreeTabIds.add(tabId)
  }

  endContinueInWorktree(tabId: string): void {
    this.continuingWorktreeTabIds.delete(tabId)
  }

  isContinuingInWorktree(tabId: string | null | undefined): boolean {
    return !!tabId && this.continuingWorktreeTabIds.has(tabId)
  }
}
