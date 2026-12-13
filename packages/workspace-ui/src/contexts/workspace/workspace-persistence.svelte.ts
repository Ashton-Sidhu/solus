import { snapshotPersistedTabs } from './tab-snapshot'
import {
  patchActiveInput,
  patchTabDraft,
  savePersistedSessionDraftsDebounced,
  savePersistedTabsDebounced,
} from './tab-persistence'
import type { WorkspaceContext } from './workspace.context.svelte'

export function setupWorkspacePersistence(session: WorkspaceContext): void {
  $effect(() => {
    if (session.lifecycle.hydrating) return
    savePersistedTabsDebounced({
      version: 3,
      activeTabId: session.activeTabId,
      tabOrder: [...session.tabOrder],
      tabs: snapshotPersistedTabs(session),
      location: session.router.serialized,
      strips: session.router.persistedStrips,
    })
  })

  $effect(() => {
    if (session.lifecycle.hydrating) return
    savePersistedSessionDraftsDebounced(session.drafts.sessionDraftsSnapshot)
  })

  $effect(() => {
    if (session.lifecycle.hydrating) return
    patchActiveInput(session.activeInput.text)
  })

  $effect(() => {
    if (session.lifecycle.hydrating) return
    for (const tabId of session.tabOrder) {
      $effect(() => {
        const current = session.sessionFor(tabId)
        if (current) patchTabDraft(tabId, current.prompt.text)
      })
    }
  })
}
