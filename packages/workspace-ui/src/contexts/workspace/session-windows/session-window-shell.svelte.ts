import type { ClientShellContext } from '../../app/client-shell.svelte'
import type { SessionWindow } from './session-windows.svelte'

export function createSessionWindowShell(mainShell: ClientShellContext, sessionWindow: SessionWindow): ClientShellContext {
  const { ownerWindow } = sessionWindow
  let width = $state(ownerWindow.innerWidth)
  let height = $state(ownerWindow.innerHeight)
  $effect(() => {
    const measure = () => {
      width = ownerWindow.innerWidth
      height = ownerWindow.innerHeight
    }
    ownerWindow.addEventListener('resize', measure)
    return () => ownerWindow.removeEventListener('resize', measure)
  })
  return {
    get visible() { return sessionWindow.isVisible },
    get workAreaWidth() { return width },
    get workAreaHeight() { return height },
    hasInsetTitlebar: mainShell.hasInsetTitlebar,
    supportsLocalAttachments: mainShell.supportsLocalAttachments,
    supportsNativeSettings: mainShell.supportsNativeSettings,
    hasProjectPanel: mainShell.hasProjectPanel,
    hasCompanionPanes: mainShell.hasCompanionPanes,
    canOpenResource: (kind) => mainShell.canOpenResource(kind),
    openResource: (route) => mainShell.openResource(route),
    attachWorkspace: (workspace) => mainShell.attachWorkspace(workspace),
  }
}
