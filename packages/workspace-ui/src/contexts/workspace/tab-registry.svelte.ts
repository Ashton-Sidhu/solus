import { SvelteMap } from 'svelte/reactivity'
import { hostKey } from '@solus/client-core/host-key'
import type { Prompt, Session, Tab } from '@solus/contracts/types'
import { branchKeyFor } from '../../lib/sessionUtils'
import { makePrompt } from './session.factories'
import type { SessionRecords } from './session-records.svelte'
import { runHost } from './run-location'

export class TabRegistry {
  tabs = $state<Record<string, Tab>>({})
  tabOrder = $state<string[]>([])
  activeTabId = $state('')
  activeInput = $state<Prompt>(makePrompt())
  lastActiveTabByBranch = new SvelteMap<string, string>()

  constructor(private readonly sessions: SessionRecords) {}

  readonly tabIdsBySession: Map<string, string[]> = $derived.by(() => {
    const index = new Map<string, string[]>()
    for (const tabId of this.tabOrder) {
      const sessionId = this.tabs[tabId]?.sessionId
      if (!sessionId) continue
      const listening = index.get(sessionId)
      if (listening) listening.push(tabId)
      else index.set(sessionId, [tabId])
    }
    return index
  })

  readonly tabIdsByHostSession: Map<string, string[]> = $derived.by(() => {
    const index = new Map<string, string[]>()
    for (const tabId of this.tabOrder) {
      const session = this.sessionFor(tabId)
      if (!session) continue
      const key = hostKey(runHost(session.run), session.id)
      const listening = index.get(key)
      if (listening) listening.push(tabId)
      else index.set(key, [tabId])
    }
    return index
  })

  get activeTab(): Tab | undefined {
    return this.tabs[this.activeTabId]
  }

  get activeSession(): Session | undefined {
    return this.sessionFor(this.activeTabId)
  }

  get currentInput(): Prompt {
    return this.activeSession?.prompt ?? this.activeInput
  }

  sessionFor(tabId: string): Session | undefined {
    const tab = this.tabs[tabId]
    return tab ? this.sessions.byId[tab.sessionId] : undefined
  }

  resolveTab(tabId: string): { sess: Session; tab: Tab } | null {
    const sess = this.sessionFor(tabId)
    const tab = this.tabs[tabId]
    return sess && tab ? { sess, tab } : null
  }

  setActiveTab(tabId: string): void {
    this.activeTabId = tabId
    const tab = this.tabs[tabId]
    if (tab) tab.hasUnread = false
    const key = branchKeyFor(this.sessionFor(tabId))
    if (key && this.lastActiveTabByBranch.get(key) !== tabId) {
      this.lastActiveTabByBranch.set(key, tabId)
    }
  }

  lastActiveTabForBranch(branchKey: string): string | null {
    const tabId = this.lastActiveTabByBranch.get(branchKey)
    if (!tabId) return null
    if (!this.tabs[tabId]) return null
    const sess = this.sessionFor(tabId)
    if (branchKeyFor(sess) !== branchKey) return null
    if (sess?.loadingHistory) return null
    return tabId
  }

  addTabToOrder(tabId: string): void {
    if (!this.tabOrder.includes(tabId)) this.tabOrder.push(tabId)
  }

  reorderTab(tabId: string, targetTabId: string): void {
    if (tabId === targetTabId) return
    const from = this.tabOrder.indexOf(tabId)
    if (from === -1 || this.tabOrder.indexOf(targetTabId) === -1) return
    this.tabOrder.splice(from, 1)
    const insertAt = this.tabOrder.indexOf(targetTabId)
    this.tabOrder.splice(insertAt, 0, tabId)
  }

  pruneTabOrder(): void {
    const seen = new Set<string>()
    for (let i = 0; i < this.tabOrder.length; i += 1) {
      const tabId = this.tabOrder[i]
      if (!this.tabs[tabId] || seen.has(tabId)) {
        this.tabOrder.splice(i, 1)
        i -= 1
        continue
      }
      seen.add(tabId)
    }
  }
}
