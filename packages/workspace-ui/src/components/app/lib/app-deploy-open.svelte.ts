import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { afterPaint } from '../../../lib/after-paint'
import { onScreenSessionId } from '../../session/artifacts/lib/artifacts-auto-open.svelte'
import { opensBesideConversation } from './app-deploy'

type DeployOpenShell = Pick<WorkspaceContext, 'router' | 'activeTabId' | 'sessionFor' | 'serverIdForSession' | 'openApp'>

export function useAppDeployOpen(shell: DeployOpenShell): void {
  $effect(() => {
    let stop: (() => void) | null = null
    let isDestroyed = false
    void afterPaint().then(() => import('../../../contexts/apps/apps.store.svelte')).then(({ appsStore }) => {
      if (isDestroyed) return
      const stopWatching = appsStore.watch()
      const stopDeploys = appsStore.onDeployed((deploy) => {
        const sessionId = onScreenSessionId(shell)
        const leading = sessionId ? { sessionId, serverId: shell.serverIdForSession(sessionId) } : null
        if (!opensBesideConversation(deploy, leading)) return
        const focusedPaneId = shell.router.focusedPaneId
        shell.openApp(deploy.serverId, deploy.app.slug)
        shell.router.focusPane(focusedPaneId)
      })
      stop = () => {
        stopWatching()
        stopDeploys()
      }
    })
    return () => {
      isDestroyed = true
      stop?.()
    }
  })
}
