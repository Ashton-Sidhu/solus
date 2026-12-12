import { flushSync, tick } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { localApi } from '@solus/client-core/local-api'
import { addSessionWindow, type OwnerWindow } from '../../../lib/owner-window'
import type { RouteRef } from '../routing/route-registry'
import { WindowPanes } from './window-panes.svelte'
import { prepareSessionWindowDocument } from './session-window-document'

export interface SessionWindow {
  readonly panes: WindowPanes
  readonly sessionId: string
  readonly name: string
  readonly ownerWindow: OwnerWindow
  readonly root: HTMLElement
  readonly isVisible: boolean
}

class OpenSessionWindow implements SessionWindow {
  readonly panes = new WindowPanes()
  isVisible = $state(true)

  constructor(
    readonly sessionId: string,
    readonly name: string,
    readonly ownerWindow: OwnerWindow,
    readonly root: HTMLElement,
    readonly release: () => void,
  ) {
    this.refreshVisibility()
  }

  refreshVisibility(): void {
    this.isVisible = this.ownerWindow.document.visibilityState === 'visible'
  }
}

export function sessionWindowPaneId(sessionId: string): string {
  return `session-window:${sessionId}`
}

let openedCount = 0

export class SessionWindows {
  private readonly windows = new SvelteMap<string, OpenSessionWindow>()
  private readonly openingSessionIds = new Set<string>()
  focusedSessionId = $state<string | null>(null)

  constructor() {
    globalThis.window?.addEventListener('focus', () => { this.focusedSessionId = null })
  }

  get isSupported(): boolean {
    return localApi.allowSessionWindow !== undefined
  }

  get all(): SessionWindow[] {
    return [...this.windows.values()]
  }

  openRoute(ref: RouteRef, tabId: string | null): boolean {
    const panes = this.panesFor(this.focusedSessionId ?? undefined)
    if (!panes || !tabId) return false
    if (ref.name === 'files') panes.showFiles(ref.params)
    else if (ref.name === 'review') panes.showDiff({ ...ref.params, sourceTabId: tabId })
    else return false
    return true
  }

  panesFor(sessionId: string | undefined): WindowPanes | undefined {
    return sessionId ? this.windows.get(sessionId)?.panes : undefined
  }

  isOpen(sessionId: string | undefined): boolean {
    return sessionId !== undefined && this.windows.has(sessionId)
  }

  isVisible(sessionId: string): boolean {
    return this.windows.get(sessionId)?.isVisible ?? false
  }

  hasFocus(sessionId: string): boolean {
    return this.windows.get(sessionId)?.ownerWindow.document.hasFocus() ?? false
  }

  reveal(sessionId: string): void {
    const open = this.windows.get(sessionId)
    if (open) void localApi.revealSessionWindow?.(open.name)
  }

  revealMain(): void {
    void localApi.revealSessionWindow?.(null)
  }

  async open(sessionId: string, title: string): Promise<boolean> {
    if (this.windows.has(sessionId)) {
      this.reveal(sessionId)
      return true
    }
    if (this.openingSessionIds.has(sessionId)) return true
    this.openingSessionIds.add(sessionId)
    try {
      const name = `solus-session-${++openedCount}`
      if (!(await localApi.allowSessionWindow?.(name))) return false
      const ownerWindow = window.open('about:blank', name, 'popup')?.window
      if (!ownerWindow) return false
      const { root, ready, stop } = prepareSessionWindowDocument(ownerWindow)
      ownerWindow.document.title = title
      const closedEarly = new Promise<boolean>((resolve) => {
        ownerWindow.addEventListener('pagehide', () => resolve(true), { once: true })
      })
      const isClosed = await Promise.race([ready.then(() => false), closedEarly])
      if (isClosed || ownerWindow.closed || !this.openingSessionIds.has(sessionId)) {
        stop()
        ownerWindow.close()
        return true
      }
      const removeDocument = addSessionWindow(ownerWindow)
      const open = new OpenSessionWindow(sessionId, name, ownerWindow, root, () => {
        removeDocument()
        stop()
      })
      ownerWindow.document.addEventListener('visibilitychange', () => open.refreshVisibility())
      ownerWindow.addEventListener('focus', () => { this.focusedSessionId = sessionId })
      ownerWindow.addEventListener('pagehide', () => {
        if (this.forget(open)) flushSync()
      })
      this.windows.set(sessionId, open)
      if (ownerWindow.document.hasFocus()) this.focusedSessionId = sessionId
      return true
    } finally {
      this.openingSessionIds.delete(sessionId)
    }
  }

  async close(sessionId: string): Promise<void> {
    this.openingSessionIds.delete(sessionId)
    const open = this.windows.get(sessionId)
    if (!open || !this.forget(open)) return
    await tick()
    open.ownerWindow.close()
  }

  private forget(open: OpenSessionWindow): boolean {
    if (this.windows.get(open.sessionId) !== open) return false
    this.windows.delete(open.sessionId)
    if (this.focusedSessionId === open.sessionId) this.focusedSessionId = null
    open.release()
    return true
  }
}
