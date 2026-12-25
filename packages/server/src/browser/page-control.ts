import { AsyncLocalStorage } from 'node:async_hooks'
import type { BrowserPage, BrowserPageControl } from '@solus/contracts/browser-types'

const action = new AsyncLocalStorage<{ page: BrowserPage; control: BrowserPageControl }>()

export function assertCurrentAction(page: BrowserPage, control = page.control): void {
  const active = action.getStore()
  if (control !== page.control || (active?.page === page && active.control !== page.control)) {
    throw new Error('Browser control changed. Take a new snapshot before trying again.')
  }
  if (active?.page === page && page.devToolsOpen) throw new Error('Close DevTools before using this page.')
}

export function runAgentAction<T>(page: BrowserPage, sessionId: string | undefined, run: () => T): T {
  if (page.temporaryId) throw new Error('This is a private tab.')
  if (page.devToolsOpen) throw new Error('Close DevTools before using this page.')
  if (page.control?.controller !== 'agent' && page.control?.controller !== 'unclaimed') {
    throw new Error('A human controls this page. Wait for them to release control, then take a new snapshot.')
  }
  if (page.openedBySessionId && page.openedBySessionId !== sessionId) {
    throw new Error('This page belongs to another agent session.')
  }
  return action.run({ page, control: page.control }, run)
}

export function availableControl(page: BrowserPage): BrowserPageControl {
  return { generation: (page.control?.generation ?? -1) + 1, controller: page.openedBySessionId ? 'agent' : 'unclaimed' }
}
