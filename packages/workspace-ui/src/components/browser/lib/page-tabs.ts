import type { BrowserPage } from '@solus/contracts/browser-types'
import { browserStore, type BrowserPageEntry } from '../../../contexts/browser/browser.store.svelte'
import { toasts } from '../../../lib/toasts'
import { agentUseSentence } from './agent-use'


export interface BrowserPageGroup {
  key: string
  label: string
  entries: BrowserPageEntry[]
}

export const UNTRACKED_GROUP = 'Other'

function branchOf(entry: BrowserPageEntry): string {
  const { target } = entry.page
  if (target.kind !== 'url') return UNTRACKED_GROUP
  return target.branch ?? UNTRACKED_GROUP
}

export function groupPagesByBranch(entries: BrowserPageEntry[]): BrowserPageGroup[] {
  const groups = new Map<string, BrowserPageGroup>()
  for (const entry of entries) {
    const key = branchOf(entry)
    const group = groups.get(key)
    if (group) {
      group.entries.push(entry)
      continue
    }
    groups.set(key, { key, label: key, entries: [entry] })
  }
  return [...groups.values()]
}

export function routeLabel(url: string): string {
  try {
    const { pathname, search } = new URL(url)
    const route = `${pathname}${search}`
    return route === '/' ? '/' : route.replace(/\/$/, '')
  } catch {
    return url || '/'
  }
}

export function pageLabel(page: BrowserPage, siblings: BrowserPageEntry[]): string {
  const title = page.title.trim()
  if (!title) return routeLabel(page.url)

  const hasDuplicateTitle = siblings.some(
    (candidate) =>
      candidate.page.browserPageId !== page.browserPageId &&
      candidate.page.title.trim() === title,
  )
  return hasDuplicateTitle ? `${title} · ${routeLabel(page.url)}` : title
}

export function browserTab(serverId: string, browserPageId: string): { title: string; branch?: string } | undefined {
  const entries = browserStore.entries
  const entry = entries.find((candidate) => candidate.serverId === serverId && candidate.page.browserPageId === browserPageId)
  if (!entry) return undefined
  const branch = branchOf(entry)
  const title = pageLabel(entry.page, entries)
  return branch === UNTRACKED_GROUP ? { title } : { title, branch }
}

export function closeBrowserPage(serverId: string, browserPageId: string): void {
  const key = browserStore.keyOf(serverId, browserPageId)
  const entry = browserStore.pages.get(key)
  if (entry && browserStore.watchNotice(entry)) return
  const label = browserTab(serverId, browserPageId)?.title ?? 'this page'
  const failed = (error: Error) => void toasts.error("Couldn't close that browser page", { description: error.message })
  void browserStore
    .close(key)
    .then((result) => {
      if (result.closed) return
      toasts.info(`${label} is still open`, {
        description: agentUseSentence(result.agentUse),
        action: {
          label: 'Close anyway',
          onAction: () => void browserStore.close(key, { force: true }).catch(failed),
        },
      })
    })
    .catch(failed)
}
