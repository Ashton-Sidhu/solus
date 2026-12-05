import type { WorkspaceContext } from '../../../../contexts/workspace/workspace.context.svelte'
import { sessionArtifactsStore } from '../../../../contexts/sessions/session-artifacts.store.svelte'
import { opensBehindNewestItem, shouldOpenArtifacts } from './auto-open'

type AutoOpenShell = Pick<WorkspaceContext, 'router' | 'activeTabId' | 'sessionFor' | 'serverIdForSession' | 'openArtifacts'>

export function onScreenSessionId(shell: Pick<AutoOpenShell, 'router' | 'activeTabId' | 'sessionFor'>): string | null {
  const destination = shell.router.destination
  if (destination.name !== 'chat') return null
  return destination.params.sessionId ?? shell.sessionFor(shell.activeTabId)?.id ?? null
}

export function useArtifactsAutoOpen(shell: AutoOpenShell, enabled: () => boolean): void {
  $effect(() => {
    const sessionId = onScreenSessionId(shell)
    if (sessionId) sessionArtifactsStore.ensure(shell.serverIdForSession(sessionId), sessionId)
  })

  $effect(() =>
    sessionArtifactsStore.onChange((change) => {
      if (!shouldOpenArtifacts(change.previousCount, change.count, enabled())) return
      if (onScreenSessionId(shell) !== change.sessionId) return
      const focusedPaneId = shell.router.focusedPaneId
      if (opensBehindNewestItem(change.newestKey)) {
        shell.router.navigate(
          { name: 'artifacts', params: { sessionId: change.sessionId, serverId: shell.serverIdForSession(change.sessionId) } },
          { target: 'companion', background: true },
        )
      } else {
        shell.openArtifacts(change.sessionId)
      }
      shell.router.focusPane(focusedPaneId)
    }),
  )
}
