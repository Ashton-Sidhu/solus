import {
  defaultWorkspaceRailWidth,
  isSidebarDrawer,
  MIN_PRIMARY_PANE_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from '../../layout/lib/workspace-body'

export const PROJECT_RAIL_MIN_CONTAINER_WIDTH = 1200

export const PROJECT_RAIL_REVEAL_MIN_CONTAINER_WIDTH = MIN_PRIMARY_PANE_WIDTH + SIDEBAR_MIN_WIDTH

function opensOnItsOwn(containerWidth: number, soleViewWorkspaceWidth?: number): boolean {
  if (soleViewWorkspaceWidth === undefined) {
    return containerWidth >= PROJECT_RAIL_MIN_CONTAINER_WIDTH
  }
  return (
    !isSidebarDrawer(soleViewWorkspaceWidth) &&
    containerWidth >= PROJECT_RAIL_REVEAL_MIN_CONTAINER_WIDTH
  )
}

export function isProjectRailOpen(
  panelOpen: boolean,
  containerWidth: number,
  minimized = false,
  revealed = false,
  soleViewWorkspaceWidth?: number,
): boolean {
  if (!panelOpen || minimized) return false
  if (opensOnItsOwn(containerWidth, soleViewWorkspaceWidth)) return true
  return revealed && containerWidth >= PROJECT_RAIL_REVEAL_MIN_CONTAINER_WIDTH
}

export function canExpandProjectRail(
  panelOpen: boolean,
  containerWidth: number,
  revealed: boolean,
  soleViewWorkspaceWidth?: number,
): boolean {
  return (
    containerWidth >= PROJECT_RAIL_REVEAL_MIN_CONTAINER_WIDTH &&
    !isProjectRailOpen(panelOpen, containerWidth, false, revealed, soleViewWorkspaceWidth)
  )
}

export function toggleProjectRail(
  panelOpen: boolean,
  containerWidth: number,
  revealed: boolean,
  soleViewWorkspaceWidth?: number,
) {
  const open = !isProjectRailOpen(panelOpen, containerWidth, false, revealed, soleViewWorkspaceWidth)
  return {
    open,
    revealed: open && !opensOnItsOwn(containerWidth, soleViewWorkspaceWidth),
  }
}

export function projectRailWidth(
  workspaceWidth: number,
  containerWidth: number,
  preferredWidth?: number | null,
): number {
  const requestedWidth = preferredWidth ?? defaultWorkspaceRailWidth(workspaceWidth)
  return Math.min(
    SIDEBAR_MAX_WIDTH,
    containerWidth - MIN_PRIMARY_PANE_WIDTH,
    Math.max(SIDEBAR_MIN_WIDTH, requestedWidth),
  )
}

export function initialProjectRailContainerWidth(
  workspaceWidth: number,
  sidebarOpen: boolean,
  sidebarIsDrawer: boolean,
): number {
  if (workspaceWidth <= 0) return 0
  const sidebarWidth = sidebarOpen && !sidebarIsDrawer ? defaultWorkspaceRailWidth(workspaceWidth) : 0
  return Math.max(0, workspaceWidth - sidebarWidth)
}

export function resolvePrimaryProjectRailContainerWidth(
  measuredWidth: number,
  workspaceWidth: number,
  sidebarOpen: boolean,
  sidebarIsDrawer: boolean,
): number {
  if (measuredWidth >= MIN_PRIMARY_PANE_WIDTH) return measuredWidth
  if (workspaceWidth >= MIN_PRIMARY_PANE_WIDTH) {
    return initialProjectRailContainerWidth(workspaceWidth, sidebarOpen, sidebarIsDrawer)
  }
  return measuredWidth || initialProjectRailContainerWidth(workspaceWidth, sidebarOpen, sidebarIsDrawer)
}
