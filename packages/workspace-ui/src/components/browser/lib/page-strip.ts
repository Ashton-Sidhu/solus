import type { BrowserPage } from '@solus/contracts/browser-types'
import type { BrowserPageEntry } from '../../../contexts/browser/browser.store.svelte'


export interface BrowserPageGroup {
  key: string
  label: string
  entries: BrowserPageEntry[]
}

const UNTRACKED_GROUP = 'Other'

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

export type BrowserPageStatus = 'unreachable' | 'failed' | 'crashed' | 'loading' | null

export function pageStatus(page: BrowserPage): BrowserPageStatus {
  switch (page.problem?.kind) {
    case 'target-unreachable':
      return 'unreachable'
    case 'load-failed':
      return 'failed'
    case 'surface-crashed':
      return 'crashed'
  }
  if (page.loadState === 'loading') return 'loading'
  return null
}

export function failureLabel(
  status: 'unreachable' | 'failed' | 'crashed',
  problemMessage: string | undefined,
): string {
  const label = {
    unreachable: 'Server not reachable',
    failed: 'Page failed to load',
    crashed: 'Page crashed',
  }[status]
  return problemMessage ? `${label} — ${problemMessage}` : label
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
