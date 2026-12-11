import type { RouteRef } from '../../../contexts/workspace/routing/route-registry'
import { activeSurface, type PaneEntry, type PaneId } from '../../../contexts/workspace/routing/location'
import type { Session, Tab } from '@solus/contracts/types'
import { checkoutPlace } from '../../../contexts/workspace/run-location'

export const MIN_PRIMARY_PANE_WIDTH = 400

export const PRIMARY_PANE_MIN_SIZE = 25
export const COMPANION_PANE_MIN_SIZE = 25
export const COMPANION_PANE_DEFAULT_SIZE = 50
export const LIST_PRIMARY_PANE_MIN_SIZE = 15
export const LIST_PRIMARY_PANE_SIZE = 19

export const SIDEBAR_PANE_MIN_SIZE = 14
export const SIDEBAR_PANE_DEFAULT_SIZE = 17
export const SIDEBAR_PANE_MAX_SIZE = 24

export function companionMinimizesProjectPanel(ref: RouteRef | null): boolean {
  return ref !== null && ref.name !== 'chat' && ref.name !== 'draft'
}

export const SIDEBAR_MIN_WIDTH = 200
export const SIDEBAR_DEFAULT_WIDTH = 380
export const SIDEBAR_MAX_WIDTH = 400

export const CONVERSATION_BESIDE_RAILS_MIN_WIDTH = 900

export const SIDEBAR_DRAWER_BELOW_WIDTH = Math.ceil(
  (CONVERSATION_BESIDE_RAILS_MIN_WIDTH * 100) / (100 - 2 * SIDEBAR_PANE_DEFAULT_SIZE),
)

export function isSidebarDrawer(workspaceWidth: number): boolean {
  return workspaceWidth > 0 && workspaceWidth < SIDEBAR_DRAWER_BELOW_WIDTH
}

export function defaultWorkspaceRailWidth(viewportWidth: number): number {
  return Math.round(
    Math.min(SIDEBAR_DEFAULT_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, viewportWidth * 0.17)),
  )
}

interface WorkspaceTabs {
  tabOrder: string[]
  tabs: Record<string, Tab>
  sessionFor(tabId: string): Session | undefined
}

export function visibleWorkspaceTabIds(
  workspace: WorkspaceTabs,
  activeTabId: string,
  splitTabId: string | null,
  branchKeyOf: (tabId: string) => string,
): string[] {
  const openTabIds = workspace.tabOrder.filter((tabId) => workspace.tabs[tabId])
  const activeBranchKey = branchKeyOf(activeTabId)
  return openTabIds.filter(
    (tabId) => tabId === splitTabId || branchKeyOf(tabId) === activeBranchKey,
  )
}

export function maximizeTargetPaneId(
  companionPaneIds: readonly PaneId[],
  focusedPaneId: PaneId,
  maximizedPaneId: PaneId | null,
): PaneId | null {
  if (maximizedPaneId && companionPaneIds.includes(maximizedPaneId)) return maximizedPaneId
  if (companionPaneIds.includes(focusedPaneId)) return focusedPaneId
  return companionPaneIds.at(-1) ?? null
}

export function closeTargetPaneId(
  companionPanes: readonly PaneEntry[],
  focusedPaneId: PaneId,
): PaneId | null {
  const focused = companionPanes.find((pane) => pane.id === focusedPaneId)
  if (!focused) return null
  const name = activeSurface(focused)?.name
  if (name === 'chat' || name === 'draft') return null
  return focused.id
}

export function isCompanionVisible(
  ref: RouteRef | null,
  workspace: Pick<WorkspaceTabs, 'sessionFor'>,
): boolean {
  if (!ref) return false
  if (ref.name === 'review') return !!checkoutPlace(workspace.sessionFor(ref.params.sourceTabId)?.run)?.path
  return true
}
