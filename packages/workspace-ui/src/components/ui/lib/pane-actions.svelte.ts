import { getSurfaceContext } from '../../../contexts/app/surface-context.svelte'
import type { PaneId } from '../../../contexts/workspace/routing/location'

export function paneActions(readPaneId: () => PaneId | undefined) {
  const session = getSurfaceContext().workspace
  if (!session) {
    return {
      inPane: false,
      isLeading: false,
      maximized: false,
      close(): void {},
      toggleMaximize(): void {},
    }
  }
  const router = session.router

  return {
    get inPane(): boolean {
      const paneId = readPaneId()
      return !!paneId && !!router.pane(paneId)
    },
    get isLeading(): boolean {
      return router.leadingPane.id === readPaneId()
    },
    get maximized(): boolean {
      return session.maximizedPaneId === readPaneId()
    },
    close(): void {
      const paneId = readPaneId()
      if (paneId) router.closePane(paneId)
    },
    toggleMaximize(): void {
      const paneId = readPaneId()
      if (!paneId) return
      session.maximizedPaneId = session.maximizedPaneId === paneId ? null : paneId
    },
  }
}
