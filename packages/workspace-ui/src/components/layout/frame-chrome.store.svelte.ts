





class FrameChromeStore {
  sidebarOpen = $state(true)
  projectPanelOpen = $state(false)
  previewProjectPanel = $state(false)
  toggleSidebar = $state<(() => void) | null>(null)
  toggleProjectPanelFromFrame = $state<(() => void) | null>(null)
}

export const frameChrome = new FrameChromeStore()
