import { sessionReferenceHref } from '@solus/contracts/session-link'
import { activeSurface, type PaneId } from '../../../contexts/workspace/routing/location'
import type { RouteRef } from '../../../contexts/workspace/routing/route-registry'
import { sessionListStore } from '../../../contexts/workspace/session-list.store.svelte'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { copyText, toasts } from '../../../lib/toasts'
import { referenceForListed, referenceForTab, type SessionReferenceSources } from '../../session/lib/session-reference'
import { publishedCopyTarget, type PaneCopyTarget } from '../../ui/lib/pane-copy-target.svelte'

export const COPY_PANE_TARGET_LABEL = 'Copy link or path'

const COPY_TOAST_ID = 'copy-pane-target'

function sessionTarget(workspace: WorkspaceContext, tabId: string | null, sessionId?: string): PaneCopyTarget | null {
  const sources: SessionReferenceSources = {
    sessionFor: (id) => workspace.sessionFor(id),
    serverIdFor: (id) => workspace.serverIdFor(id),
    listed: (id) => sessionListStore.listed(id),
  }
  const reference = (tabId && referenceForTab(sources, tabId)) || (sessionId && referenceForListed(sources, sessionId))
  return reference ? { label: 'Session link', value: sessionReferenceHref(reference) } : null
}

function sessionShownBy(ref: RouteRef): string | undefined {
  switch (ref.name) {
    case 'chat':
    case 'sessionRecord':
    case 'subagent':
    case 'goal':
    case 'artifacts':
      return ref.params.sessionId
    default:
      return undefined
  }
}

export function paneCopyTarget(workspace: WorkspaceContext, paneId?: PaneId): PaneCopyTarget | null {
  const windowSessionId = paneId ? null : workspace.sessionWindows.focusedSessionId
  if (windowSessionId) {
    return sessionTarget(workspace, workspace.tabIdForSession(windowSessionId) ?? null, windowSessionId)
  }
  const pane = workspace.router.pane(paneId ?? workspace.router.focusedPaneId)
  const published = pane && publishedCopyTarget(pane.id)
  if (published) return published
  const ref = pane && activeSurface(pane)
  if (ref?.name === 'draft') return null
  const sessionId = ref ? sessionShownBy(ref) : undefined
  if (sessionId) {
    return sessionTarget(workspace, workspace.tabIdForSession(sessionId) ?? null, sessionId)
      ?? { label: 'Session link', value: null }
  }
  return sessionTarget(workspace, workspace.activeTabId)
}

export async function copyPaneTarget(workspace: WorkspaceContext, paneId?: PaneId): Promise<void> {
  const target = paneCopyTarget(workspace, paneId)
  if (!target) toasts.info('This pane has no link or path to copy yet', { id: COPY_TOAST_ID })
  else if (target.value === null) toasts.info(`${target.label} is not ready yet`, { id: COPY_TOAST_ID })
  else if (await copyText(target.value)) toasts.success(`${target.label} copied`, { id: COPY_TOAST_ID })
  else toasts.error("Couldn't write to the clipboard", { id: COPY_TOAST_ID })
}
