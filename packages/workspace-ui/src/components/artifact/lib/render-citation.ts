import { getContext, setContext } from 'svelte'
import type { OwnerWindow } from '../../../lib/owner-window'
import type { WorkspaceCommands } from '../../../contexts/app/surface-context.svelte'

const CITE_TAB = Symbol('render-cite-tab')

/** Names the conversation whose draft receives text cited from the renders below this component. */
export function setRenderCiteTab(tabId: () => string | null): void {
  setContext(CITE_TAB, tabId)
}

export function getRenderCiteTab(): (() => string | null) | undefined {
  return getContext<(() => string | null) | undefined>(CITE_TAB)
}

/** The conversation on screen next to a page, if there is one. */
export function chatBesidePage(workspace: WorkspaceCommands | null): string | null {
  if (!workspace?.hasCompanionPanes || workspace.maximizedPaneId) return null
  const { leadingPane, companionPane } = workspace.router
  return workspace.chatTabIn(leadingPane.id) ?? (companionPane ? workspace.chatTabIn(companionPane.id) : null)
}

export interface RenderSelectionMenu {
  tabId: string
  text: string
  x: number
  y: number
}

const SELECTION_MENU_EVENT = 'solus:render-selection-menu'

export function openRenderSelectionMenu(ownerWindow: OwnerWindow, menu: RenderSelectionMenu): void {
  ownerWindow.dispatchEvent(new CustomEvent(SELECTION_MENU_EVENT, { detail: menu }))
}

export function onRenderSelectionMenu(ownerWindow: OwnerWindow, open: (menu: RenderSelectionMenu) => void): () => void {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent) open(event.detail)
  }
  ownerWindow.addEventListener(SELECTION_MENU_EVENT, listener)
  return () => ownerWindow.removeEventListener(SELECTION_MENU_EVENT, listener)
}
