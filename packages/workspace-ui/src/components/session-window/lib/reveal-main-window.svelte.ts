import { untrack } from 'svelte'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { onEveryDocument } from '../../../lib/owner-window'

const COMMAND_SETTLE_MS = 1_500

export function revealMainWindowForItsSurfaces(workspace: WorkspaceContext, opensMainDialog: () => boolean): void {
  let lastCommandAt = -Infinity

  $effect(() => onEveryDocument((ownerDocument) => {
    if (ownerDocument === document) return () => {}
    const noteClick = () => { lastCommandAt = performance.now() }
    const noteShortcut = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) noteClick()
    }
    ownerDocument.addEventListener('click', noteClick, true)
    ownerDocument.addEventListener('keydown', noteShortcut, true)
    return () => {
      ownerDocument.removeEventListener('click', noteClick, true)
      ownerDocument.removeEventListener('keydown', noteShortcut, true)
    }
  }))

  function reveal() {
    if (!workspace.sessionWindows.focusedSessionId) return
    if (performance.now() - lastCommandAt < COMMAND_SETTLE_MS) workspace.sessionWindows.revealMain()
  }

  let shownLocation = untrack(() => workspace.router.serialized)
  let hadDialog = untrack(opensMainDialog)
  $effect(() => {
    const location = workspace.router.serialized
    const hasDialog = opensMainDialog()
    const opensSurface = location !== shownLocation || (hasDialog && !hadDialog)
    shownLocation = location
    hadDialog = hasDialog
    if (opensSurface) untrack(reveal)
  })
}
