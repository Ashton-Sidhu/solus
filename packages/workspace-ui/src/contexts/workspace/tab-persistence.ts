import { agentIdSchema, type AgentId, type AgentMetadata, type Message, type ContextUsage, type ModelConfig, type RunLocation, type SessionHandoffLineage, type SessionSpec, type SessionStatus, type StartInfo } from '@solus/contracts/types'
import { z } from 'zod'
import type { PersistedStrip } from './routing/router.store.svelte'


const TABS_KEY = 'solus-open-tabs'
const DRAFTS_KEY = 'solus-tab-drafts'

const START_CACHE_KEY = 'solus-start-cache'
const SESSION_DRAFTS_KEY = 'solus-session-drafts'

export interface PersistedTab {
  tabId: string
  sessionId: string
  title: string
  titleCustom: boolean
  serverHostId?: string
  projectHostId?: string
  agentSessionId: string | null

  pendingFork?: { messages: Message[]; excludeLatestTurn: boolean; sourceSessionId?: string }
  forkedFromSessionId?: string | null
  provider: AgentId | null
  handoffFrom?: SessionHandoffLineage
  location: RunLocation
  modelConfig: ModelConfig
  permissionMode: string
  hasUnread: boolean
  pendingTaskId?: string | null
  terminalFailure?: { content: string; timestamp: number } | null
  contextUsage?: ContextUsage | null
  organizationId: string | null
  runnerNotHere?: true
  status?: SessionStatus
  currentTurnStartedAt?: number | null
  startedAt?: number | null
  lastSentAt?: number | null
}

export interface PersistedTabs {
  version: 3
  activeTabId: string
  tabOrder: string[]
  tabs: PersistedTab[]
  location: string
  strips?: PersistedStrip[]
}

const placeSchema = z.object({ serverId: z.string(), path: z.string() })
const savedRunLocationFields = z.object({
  checkout: z.union([
    placeSchema.extend({ kind: z.literal('folder') }),
    z.object({ kind: z.literal('clone'), serverId: z.string(), repoKey: z.string() }),
    z.object({ kind: z.literal('new-chat'), serverId: z.string() }),
  ]),
  project: placeSchema.nullable(),
})
const persistedTabFields = z.object({
  tabId: z.string(),
  sessionId: z.string(),
  titleCustom: z.boolean(),
  location: savedRunLocationFields,
})
const persistedTabSchema = z.custom<PersistedTab>((value) => persistedTabFields.safeParse(value).success)

const persistedTabsSchema = z.object({
  version: z.literal(3),
  activeTabId: z.string(),
  tabOrder: z.array(z.string()),
  tabs: z.array(persistedTabSchema),
  location: z.string(),
  strips: z.array(z.object({
    destinationKey: z.string(),
    surfaces: z.string(),
    activeSurfaceIndex: z.number(),
    isOpen: z.boolean(),
  })).optional().catch(undefined),
}).passthrough()

export function loadPersistedTabs(): PersistedTabs | null {
  try {
    const raw = localStorage.getItem(TABS_KEY)
    if (!raw) return null
    const result = persistedTabsSchema.safeParse(JSON.parse(raw))
    if (!result.success) return null
    return result.data as PersistedTabs
  } catch {
    return null
  }
}

export function savePersistedTabs(snapshot: PersistedTabs): void {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify(snapshot))
  } catch {}
}




export interface PersistedSessionDrafts {
  version: 2
  order: string[]
  drafts: Record<string, SessionSpec>
}

const persistedDraftFields = z.object({
  prompt: z.object({ text: z.string(), attachments: z.array(z.json()) }),
  run: z.object({ location: savedRunLocationFields }),
  task: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('none') }),
    z.object({ kind: z.literal('existing'), issueId: z.string() }),
  ]),
})
const persistedSessionDraftsSchema = z.object({
  version: z.literal(2),
  order: z.array(z.string()),
  drafts: z.record(z.string(), z.custom<SessionSpec>((value) => persistedDraftFields.safeParse(value).success)),
})

export function loadPersistedSessionDrafts(): PersistedSessionDrafts | null {
  try {
    const raw = localStorage.getItem(SESSION_DRAFTS_KEY)
    if (!raw) return null
    const parsed = persistedSessionDraftsSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return null
    return parsed.data
  } catch {
    return null
  }
}


let draftsTimer: ReturnType<typeof setTimeout> | null = null
let pendingSessionDrafts: PersistedSessionDrafts | null = null
let pendingSessionDraftsKey: string | null = null

export function savePersistedSessionDraftsDebounced(snapshot: PersistedSessionDrafts): void {
  pendingSessionDrafts = snapshot
  pendingSessionDraftsKey = SESSION_DRAFTS_KEY
  if (draftsTimer) return
  draftsTimer = setTimeout(flushPersistedSessionDrafts, 400)
}

export function flushPersistedSessionDrafts(): void {
  if (draftsTimer) {
    clearTimeout(draftsTimer)
    draftsTimer = null
  }
  if (!pendingSessionDrafts || !pendingSessionDraftsKey) return
  try {
    localStorage.setItem(pendingSessionDraftsKey, JSON.stringify(pendingSessionDrafts))
  } catch {}
  pendingSessionDrafts = null
  pendingSessionDraftsKey = null
}




function startCacheKey(serverId: string): string {
  return `${START_CACHE_KEY}:${encodeURIComponent(serverId)}`
}

const cachedAgentFields = z.object({
  id: agentIdSchema,
  label: z.string(),
  models: z.array(z.object({ id: z.string(), label: z.string() })),
  defaultModel: z.string(),
})
const cachedStartSchema = z.object({
  version: z.string(),
  projectPath: z.string(),
  homePath: z.string(),
  agents: z.array(z.custom<AgentMetadata>((value) => cachedAgentFields.safeParse(value).success)),
  auth: z.object({ email: z.string().optional(), subscriptionType: z.string().optional(), authMethod: z.string().optional() }).optional(),
  mcpServers: z.array(z.string()).optional(),
})

export function loadCachedStart(serverId: string): StartInfo | null {
  try {
    const raw = localStorage.getItem(startCacheKey(serverId))
    if (!raw) return null
    const parsed = cachedStartSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return null
    return parsed.data
  } catch {
    return null
  }
}

export function saveCachedStart(serverId: string, info: StartInfo): void {
  try {
    localStorage.setItem(startCacheKey(serverId), JSON.stringify(info))
  } catch {}
}



let tabsTimer: ReturnType<typeof setTimeout> | null = null
let pendingTabs: PersistedTabs | null = null
let pendingTabsKey: string | null = null

export function savePersistedTabsDebounced(snapshot: PersistedTabs): void {
  pendingTabs = snapshot
  pendingTabsKey = TABS_KEY
  if (tabsTimer) return
  tabsTimer = setTimeout(flushPersistedTabs, 400)
}

export function flushPersistedTabs(): void {
  if (tabsTimer) {
    clearTimeout(tabsTimer)
    tabsTimer = null
  }
  if (!pendingTabs || !pendingTabsKey) return
  try {
    localStorage.setItem(pendingTabsKey, JSON.stringify(pendingTabs))
  } catch {}
  pendingTabs = null
  pendingTabsKey = null
}

export function removePersistedTab(tabId: string, activeTabId: string): void {
  const key = TABS_KEY
  const remove = (snapshot: PersistedTabs): PersistedTabs => ({
    ...snapshot,
    activeTabId,
    tabOrder: snapshot.tabOrder.filter((id) => id !== tabId),
    tabs: snapshot.tabs.filter((tab) => tab.tabId !== tabId),
  })

  if (pendingTabs && pendingTabsKey === key) {
    pendingTabs = remove(pendingTabs)
    flushPersistedTabs()
    return
  }

  try {
    const raw = localStorage.getItem(key)
    if (!raw) return
    const parsed = persistedTabsSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return
    const snapshot = parsed.data as PersistedTabs
    localStorage.setItem(key, JSON.stringify(remove(snapshot)))
  } catch {}
}


export interface TabDrafts {
  activeInputText: string
  tabs: Record<string, string>
}

const tabDraftsSchema = z.object({
  activeInputText: z.string(),
  tabs: z.record(z.string(), z.string()),
})

export function loadDrafts(): TabDrafts | null {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY)
    if (!raw) return null
    const parsed = tabDraftsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}


let liveDraftTabs = new Map<string, string>()
let liveActiveInputText = ''
let draftsDirty = false
let liveDraftsKey: string | null = null

export function initDraftState(initial: TabDrafts | null): void {
  liveDraftsKey = DRAFTS_KEY
  liveDraftTabs = new Map(Object.entries(initial?.tabs ?? {}))
  liveActiveInputText = initial?.activeInputText ?? ''
}

export function patchActiveDraft(activeTabId: string, tabText: string, activeInputText: string): void {
  liveDraftTabs.set(activeTabId, tabText)
  liveActiveInputText = activeInputText
  draftsDirty = true
  scheduleDraftFlush()
}

export function removeDraft(tabId: string): void {
  if (!liveDraftTabs.delete(tabId)) return
  draftsDirty = true
  scheduleDraftFlush()
}

let draftTimer: ReturnType<typeof setTimeout> | null = null

function scheduleDraftFlush() {
  if (draftTimer) return
  draftTimer = setTimeout(flushDrafts, 400)
}


export function saveDraftsDebounced(drafts: TabDrafts): void {
  liveDraftsKey = DRAFTS_KEY
  liveDraftTabs = new Map(Object.entries(drafts.tabs))
  liveActiveInputText = drafts.activeInputText
  draftsDirty = true
  scheduleDraftFlush()
}

export function flushDrafts(): void {
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  if (!draftsDirty) return
  try {
    localStorage.setItem(liveDraftsKey ?? DRAFTS_KEY, JSON.stringify({
      activeInputText: liveActiveInputText,
      tabs: Object.fromEntries(liveDraftTabs),
    }))
  } catch {}
  draftsDirty = false
}
