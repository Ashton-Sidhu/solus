import { getContext, hasContext, setContext } from 'svelte'

export type OwnerWindow = Window & typeof globalThis
type InstallOnDocument = (document: Document) => () => void

const OWNER_WINDOW = Symbol('owner-window')

export function setOwnerWindow(ownerWindow: OwnerWindow): void {
  setContext(OWNER_WINDOW, ownerWindow)
}

export function getOwnerWindow(): OwnerWindow {
  return hasContext(OWNER_WINDOW) ? getContext<OwnerWindow>(OWNER_WINDOW) : window
}

export function ownerWindowOf(node: Node): OwnerWindow {
  return node.ownerDocument?.defaultView ?? window
}

const sessionWindows = new Set<OwnerWindow>()
const installers = new Map<InstallOnDocument, Map<Document, () => void>>()

export function focusedOwnerWindow(): OwnerWindow | null {
  if (document.hasFocus()) return window
  for (const sessionWindow of sessionWindows) if (sessionWindow.document.hasFocus()) return sessionWindow
  return null
}

export function addSessionWindow(sessionWindow: OwnerWindow): () => void {
  sessionWindows.add(sessionWindow)
  for (const [install, cleanups] of installers) cleanups.set(sessionWindow.document, install(sessionWindow.document))
  return () => {
    sessionWindows.delete(sessionWindow)
    for (const cleanups of installers.values()) {
      cleanups.get(sessionWindow.document)?.()
      cleanups.delete(sessionWindow.document)
    }
  }
}

export function onEveryDocument(install: InstallOnDocument): () => void {
  const cleanups = new Map([[document, install(document)]])
  for (const sessionWindow of sessionWindows) cleanups.set(sessionWindow.document, install(sessionWindow.document))
  installers.set(install, cleanups)
  return () => {
    installers.delete(install)
    for (const cleanup of cleanups.values()) cleanup()
  }
}
