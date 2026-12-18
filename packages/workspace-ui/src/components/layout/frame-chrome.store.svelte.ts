





class FrameChromeStore {
  sidebarOpen = $state(true)
  projectPanelOpen = $state(false)
  previewProjectPanel = $state(false)
  toggleSidebar = $state<(() => void) | null>(null)
  toggleProjectPanelFromFrame = $state<(() => void) | null>(null)
  openNavigationDrawer = $state<(() => void) | null>(null)
  navigationHasUnseen = $state(false)
}

export const frameChrome = new FrameChromeStore()
