import { isChat } from '@solus/contracts/chat'
import { CHAT_LABEL } from '../../../../lib/paths'
import { isRecordResultType, listsSessions, PICKER_RESULT_LABELS, type PickerRecordResultType, type PickerResultType } from './picker-result-types'
import type { Issue } from '@solus/contracts/task-types'
import type { SessionMeta, SessionSearchResult } from '@solus/contracts/types'
import { plainSnippet } from '@solus/contracts/search-snippet'
import type { SidebarSessionChild } from '../../../../contexts/workspace/session-sidebar.store.svelte'
import type { PreviewHitTarget } from '../../../../lib/preview.svelte'
import { PR_LIST_ROW_HEIGHT } from '../../../prs/lib/prs-list-view'
import { taskPickerSections } from '../../../tasks/lib/task-picker-sections'
import { isDone } from '../../../tasks/lib/tasks-list-view'
import { taskRef } from '../../../tasks/lib/tasks-api'
import { SearchQuery } from '@solus/contracts/search-query'
import { flattenedLower, matchWindow, PICKER_SORT_HINTS, type PickerSort } from './picker-search'
import { activityScore, compareRelevance, nameScore, topHits, type Relevance, type TopHits } from './picker-relevance'
import { matchActions, rankRecords, recordKey, recordTimestamp, RECORD_SECTION_ORDER, type PickerAction, type PickerRecord, type RankedRecord } from './picker-records'
import { activeSince, keepsArchive, keepsHost, keepsSession, keepsTask, NO_PICKER_FILTERS, type PickerFilters } from './picker-filters'
import {
  compareListings,
  matchedSessions,
  sessionIdentity,
  unclaimedSessions,
  type MatchedSessions,
  type SessionListing,
  type TaskSession,
} from './picker-session-listings'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { codebaseOnClient } from '../../../../contexts/codebases/codebase-rules'

const NO_QUERY = new SearchQuery('')

export { sessionIdentity } from './picker-session-listings'

export type TaskMatchField = 'title' | 'body' | 'id' | 'comment'

export interface ConversationHit {
  target?: import('@solus/contracts/session-search').SessionSearchTarget
  messageId: number
  snippet: string
  ts: number
  rank: number
}

export type PickerRow =
  | {
      kind: 'header'
      key: string
      label: string
      count: number
      hint: string
    }
  | {
      kind: 'task'
      key: string
      entryIndex: number
      task: Issue
      sessions: SidebarSessionChild[]
      matchedIn?: TaskMatchField
      bodySnippet?: string
    }
  | {
      kind: 'session'
      key: string
      entryIndex: number
      task: Issue
      session: SidebarSessionChild
      hit?: ConversationHit
      additionalMatches?: ConversationHit[]
      hitServerId?: string
      reason?: import('@solus/contracts/session-search').SessionSearchReason
    }
  | {
      kind: 'conversation'
      key: string
      entryIndex: number
      meta: SessionMeta
      hit?: ConversationHit
      additionalMatches?: ConversationHit[]
      hitServerId?: string
      reason?: import('@solus/contracts/session-search').SessionSearchReason
    }
  | {
      kind: 'record'
      key: string
      entryIndex: number
      record: PickerRecord
      passage?: string
    }
  | {
      kind: 'more'
      key: string
      remaining: number
    }

export type PickerEntry = Exclude<PickerRow, { kind: 'header' | 'more' }>

export type PickerSessionEntry = Extract<PickerEntry, { kind: 'session' | 'conversation' }>

export function conversationTitle(meta: SessionMeta): string {
  return (
    meta.customTitle
    || meta.firstMessage?.replace(/\s+/g, ' ')
    || meta.slug
    || 'Unnamed session'
  )
}

export function conversationProjectLabel(meta: SessionMeta): string {
  if (meta.place === 'chat') return CHAT_LABEL
  return hostPathBaseName(meta.projectRoot || meta.cwd || '') || '~'
}

export function taskMatchField(task: Issue, search: SearchQuery, commentPassage?: string): TaskMatchField | null {
  if (search.isEmpty) return 'title'
  if (search.matchName(task.title)) return 'title'
  if (task.body && search.holdsEveryWord(task.body)) return 'body'
  if (task.reference && search.matchName(task.reference)) return 'id'
  return commentPassage ? 'comment' : null
}

export function sessionMatches(session: SidebarSessionChild, search: SearchQuery): boolean {
  return search.isEmpty || !!search.matchName(session.label)
}

export interface PickerRowsInput {
  tasks: Issue[]
  query: string
  resultType?: PickerResultType
  sort?: PickerSort
  sessionsFor: (task: Issue) => SidebarSessionChild[]
  conversations?: readonly SessionSearchResult[]
  conversationsRemaining?: number
  recentSessions?: readonly SessionMeta[]
  commentPassages?: ReadonlyMap<string, string>
  records?: readonly PickerRecord[]
  actions?: readonly PickerAction[]
  filters?: PickerFilters
  now?: number
}

export interface PickerList {
  rows: PickerRow[]
  entries: PickerEntry[]
  taskCount: number
  sessionCount: number
  recordCount: number
}

export const RECENTS_SHOWN = 10

export function pickerRowHeight(row: PickerRow): number {
  if (row.kind === 'header' || row.kind === 'more') return 32
  if (row.kind !== 'record') return 44
  if (row.record.type === 'pullRequest') return PR_LIST_ROW_HEIGHT
  return row.record.type === 'action' ? 36 : 44
}

interface KeptTask {
  task: Issue
  sessions: SidebarSessionChild[]
  matchedIn: TaskMatchField
}

function taskRelevance(item: KeptTask, search: SearchQuery, now: number): Relevance {
  const { task } = item
  const activity = activityScore(task.updatedAt, now, isDone(task))
  if (item.matchedIn === 'title') return { tier: 'name', score: nameScore(task.title, search) + activity }
  if (item.matchedIn === 'id' && flattenedLower(taskRef(task)) === search.words.join(' ')) return { tier: 'id', score: activity }
  return { tier: 'evidence', score: activity }
}

function narrowing(input: PickerRowsInput) {
  const filters = input.filters ?? NO_PICKER_FILTERS
  return { filters, since: activeSince(filters, input.now ?? Date.now()) }
}

function rememberOwners(owners: Map<string, TaskSession>, task: Issue, sessions: readonly SidebarSessionChild[]): void {
  for (const session of sessions) {
    if (!session.sessionId) continue
    const key = sessionIdentity(session)
    if (!owners.has(key)) owners.set(key, { task, session })
  }
}

function keepMatches(input: PickerRowsInput, type: PickerResultType, search: SearchQuery) {
  const kept: KeptTask[] = []
  const nameHits: TaskSession[] = []
  const ownerBySessionId = new Map<string, TaskSession>()
  const { filters, since } = narrowing(input)
  const listsTaskRows = type === 'tasks' || (type === 'all' && !search.isEmpty)
  for (const task of input.tasks) {
    const sessions = input.sessionsFor(task).filter((session) => session.sessionId || session.tabId)
    rememberOwners(ownerBySessionId, task, sessions)
    const matchedIn = !listsTaskRows || !keepsTask(task, filters, since)
      ? null
      : taskMatchField(task, search, input.commentPassages?.get(task.id))
    const matchingSessions = listsSessions(type)
      ? sessions.filter((session) => sessionMatches(session, search) && keepsSession(session, session.lastActivityAt, filters, since))
      : []
    if (!matchedIn && matchingSessions.length === 0) continue
    if (matchedIn) kept.push({ task, sessions, matchedIn })
    for (const session of matchingSessions) nameHits.push({ task, session })
  }
  return { kept, nameHits, ownerBySessionId }
}

type RankedTask = KeptTask & { relevance: Relevance }

type TopRow = RankedTask | SessionListing | RankedRecord

function taskIdOfTopRow(row: TopRow): string | null {
  if ('record' in row) return null
  if ('matchedIn' in row) return row.task.id
  return row.kind === 'session' ? row.task.id : null
}

function repeatsLiftedTask(row: TopRow, lifted: readonly TopRow[]): boolean {
  if ('record' in row || 'matchedIn' in row) return false
  const taskId = taskIdOfTopRow(row)
  return taskId !== null && lifted.some((other) => taskIdOfTopRow(other) === taskId)
}

function rowWriter(input: PickerRowsInput) {
  const rows: PickerRow[] = []
  const entries: PickerEntry[] = []
  const push = (row: PickerEntry) => {
    rows.push(row)
    entries.push(row)
  }
  const header = (row: Extract<PickerRow, { kind: 'header' }>) => rows.push(row)

  const task = (item: KeptTask, search: SearchQuery) => {
    const { task } = item
    const row: PickerEntry = {
      kind: 'task',
      key: `task:${task.id}`,
      entryIndex: entries.length,
      task,
      sessions: item.sessions,
    }
    if (!search.isEmpty) row.matchedIn = item.matchedIn
    if (!search.isEmpty && item.matchedIn === 'body') row.bodySnippet = matchWindow(task.body ?? '', search)
    if (!search.isEmpty && item.matchedIn === 'comment') row.bodySnippet = matchWindow(plainSnippet(input.commentPassages?.get(task.id) ?? ''), search)
    push(row)
  }

  const listing = (listing: SessionListing) => {
    if (listing.kind === 'conversation') {
      push({
        kind: 'conversation',
        key: `session:${sessionIdentity(listing.meta)}`,
        entryIndex: entries.length,
        meta: listing.meta,
        hit: listing.hit,
        additionalMatches: listing.additionalMatches,
        hitServerId: listing.hitServerId,
        reason: listing.reason,
      })
      return
    }
    const { task, session } = listing
    const row: PickerEntry = {
      kind: 'session',
      key: `session:${sessionIdentity(session)}`,
      entryIndex: entries.length,
      task,
      session,
    }
    if (listing.hit) row.hit = listing.hit
    row.additionalMatches = listing.additionalMatches
    row.hitServerId = listing.hitServerId
    row.reason = listing.reason
    push(row)
  }

  const record = (ranked: Pick<RankedRecord, 'record' | 'passage'>) => {
    const row: PickerEntry = { kind: 'record', key: recordKey(ranked.record), entryIndex: entries.length, record: ranked.record }
    if (ranked.passage) row.passage = ranked.passage
    push(row)
  }

  const actions = (actions: readonly PickerAction[]) => {
    if (!actions.length) return
    header({ kind: 'header', key: 'header:actions', label: 'Actions', count: actions.length, hint: '' })
    for (const action of actions) record({ record: { type: 'action', action } })
  }

  return {
    rows,
    entries,
    header,
    end: (row: Extract<PickerRow, { kind: 'more' }>) => rows.push(row),
    task,
    listing,
    record,
    actions,
  }
}

export function buildPickerRows(input: PickerRowsInput): PickerList {
  const search = new SearchQuery(input.query)
  const type = input.resultType ?? 'all'
  const writer = rowWriter(input)
  if (isRecordResultType(type)) return recordList(input, type, search, writer)
  const matches = keepMatches(input, type, search)
  if (type === 'all' && search.isEmpty) return recentList(input, matches, writer)
  if (!search.isEmpty || type === 'sessions') return queryList(input, type, search, matches, writer)

  const { kept } = matches
  for (const section of lifecycleSections(kept)) {
    writer.header({
      kind: 'header',
      key: `header:${section.key}`,
      label: section.label,
      count: section.items.length,
      hint: PICKER_SORT_HINTS.recency,
    })
    for (const item of section.items) writer.task(item, NO_QUERY)
  }
  return {
    rows: writer.rows,
    entries: writer.entries,
    taskCount: kept.length,
    sessionCount: 0,
    recordCount: 0,
  }
}

function everySession(
  input: PickerRowsInput,
  { nameHits, ownerBySessionId }: ReturnType<typeof keepMatches>,
  now: number,
): SessionListing[] {
  const { named } = matchedSessions(nameHits, [], [], ownerBySessionId, 'recency', NO_QUERY, now)
  named.push(...unclaimedSessions(input.recentSessions ?? [], ownerBySessionId, narrowing(input).filters, now))
  return named.sort(compareListings('recency'))
}

function recentList(
  input: PickerRowsInput,
  matches: ReturnType<typeof keepMatches>,
  writer: ReturnType<typeof rowWriter>,
): PickerList {
  const now = input.now ?? Date.now()
  const { since } = narrowing(input)
  const works = (input.records ?? []).filter((record) => record.type === 'work' && (since === undefined || recordTimestamp(record) >= since))
  const recents = [
    ...everySession(input, matches, now).map((listing) => ({ ts: listing.ts, listing, record: null })),
    ...works.map((record) => ({ ts: recordTimestamp(record), listing: null, record })),
  ].sort((a, b) => b.ts - a.ts).slice(0, RECENTS_SHOWN)
  if (recents.length) {
    writer.header({
      kind: 'header',
      key: 'header:recents',
      label: 'Recents',
      count: recents.length,
      hint: PICKER_SORT_HINTS.recency,
    })
  }
  for (const { listing, record } of recents) {
    if (listing) writer.listing(listing)
    else writer.record({ record })
  }
  writer.actions(input.actions ?? [])
  const sessionCount = recents.filter((recent) => recent.listing).length
  return {
    rows: writer.rows,
    entries: writer.entries,
    taskCount: 0,
    sessionCount,
    recordCount: recents.length - sessionCount,
  }
}

function recordSectionLabel(type: PickerRecordResultType, search: SearchQuery): string {
  return type === 'pullRequests' && search.isEmpty ? 'Open pull requests' : PICKER_RESULT_LABELS[type]
}

function writeRecordsSection(
  writer: ReturnType<typeof rowWriter>,
  type: PickerRecordResultType,
  ranked: readonly RankedRecord[],
  search: SearchQuery,
  sort: PickerSort,
): void {
  if (!ranked.length) return
  writer.header({
    kind: 'header',
    key: `header:${type}`,
    label: recordSectionLabel(type, search),
    count: ranked.length,
    hint: type === 'projects' && search.isEmpty ? '' : PICKER_SORT_HINTS[sort],
  })
  ranked.forEach(writer.record)
}

function recordList(
  input: PickerRowsInput,
  type: PickerRecordResultType,
  search: SearchQuery,
  writer: ReturnType<typeof rowWriter>,
): PickerList {
  const sort = !search.isEmpty ? input.sort ?? 'relevance' : 'recency'
  const ranked = rankRecords(input.records ?? [], search, sort, input.now ?? Date.now(), narrowing(input).since).get(type) ?? []
  writeRecordsSection(writer, type, ranked, search, sort)
  return { rows: writer.rows, entries: writer.entries, taskCount: 0, sessionCount: 0, recordCount: ranked.length }
}

const NO_TOP_HITS: TopHits<TopRow> = { order: [], lifted: new Set() }

function queriedSessions(
  input: PickerRowsInput,
  type: PickerResultType,
  search: SearchQuery,
  matches: ReturnType<typeof keepMatches>,
  sort: PickerSort,
  now: number,
): MatchedSessions {
  if (search.isEmpty) return { named: everySession(input, matches, now), inMessages: [] }
  if (!listsSessions(type)) return { named: [], inMessages: [] }
  const { filters } = narrowing(input)
  return matchedSessions(
    matches.nameHits,
    unclaimedSessions(input.recentSessions ?? [], matches.ownerBySessionId, filters, now),
    (input.conversations ?? []).filter((result) => keepsHost(result.session.serverId, filters) && keepsArchive(result.session.archived, filters)),
    matches.ownerBySessionId,
    sort,
    search,
    now,
  )
}

function writeTopHits(writer: ReturnType<typeof rowWriter>, top: TopHits<TopRow>, search: SearchQuery): void {
  if (!top.order.length) return
  writer.header({
    kind: 'header',
    key: 'header:top',
    label: 'Top hits',
    count: top.order.length,
    hint: PICKER_SORT_HINTS.relevance,
  })
  for (const hit of top.order) {
    if ('record' in hit) writer.record(hit)
    else if ('matchedIn' in hit) writer.task(hit, search)
    else writer.listing(hit)
  }
}

function queryList(
  input: PickerRowsInput,
  type: PickerResultType,
  search: SearchQuery,
  matches: ReturnType<typeof keepMatches>,
  writer: ReturnType<typeof rowWriter>,
): PickerList {
  const { kept } = matches
  const sort = !search.isEmpty ? input.sort ?? 'relevance' : 'recency'
  const now = input.now ?? Date.now()
  const { since } = narrowing(input)
  const scoredTasks: RankedTask[] = kept.map((item) => ({ ...item, relevance: taskRelevance(item, search, now) }))
  const rankedTasks = sort === 'relevance'
    ? scoredTasks.toSorted((a, b) => compareRelevance(a.relevance, b.relevance))
    : scoredTasks
  const { named: listings, inMessages } = queriedSessions(input, type, search, matches, sort, now)
  const remaining = listsSessions(type) && !search.isEmpty ? input.conversationsRemaining ?? 0 : 0
  const recordsByType = type === 'all' ? rankRecords(input.records ?? [], search, sort, now, since) : new Map<PickerRecordResultType, RankedRecord[]>()
  const recordSections = RECORD_SECTION_ORDER.map((recordType) => ({ recordType, ranked: recordsByType.get(recordType) ?? [] }))

  const top = sort === 'relevance'
    ? topHits<TopRow>([rankedTasks, listings, ...recordSections.map((section) => section.ranked)], repeatsLiftedTask)
    : NO_TOP_HITS
  writeTopHits(writer, top, search)

  const restTasks = rankedTasks.filter((item) => !top.lifted.has(item))
  if (restTasks.length) {
    writer.header({
      kind: 'header',
      key: 'header:tasks',
      label: 'Issues',
      count: restTasks.length,
      hint: PICKER_SORT_HINTS[sort],
    })
    for (const item of restTasks) writer.task(item, search)
  }

  writeSessionsSection(writer, 'sessions', 'Sessions', listings.filter((listing) => !top.lifted.has(listing)), 0, sort)
  for (const { recordType, ranked } of recordSections) {
    writeRecordsSection(writer, recordType, ranked.filter((record) => !top.lifted.has(record)), search, sort)
  }
  if (type === 'all') writer.actions(matchActions(input.actions ?? [], search))
  writeSessionsSection(writer, 'messages', 'In messages', inMessages, remaining, sort)

  return {
    rows: writer.rows,
    entries: writer.entries,
    taskCount: rankedTasks.length,
    sessionCount: listings.length + inMessages.length + remaining,
    recordCount: recordSections.reduce((sum, section) => sum + section.ranked.length, 0),
  }
}

function writeSessionsSection(
  writer: ReturnType<typeof rowWriter>,
  key: string,
  label: string,
  listings: readonly SessionListing[],
  remaining: number,
  sort: PickerSort,
): void {
  if (!listings.length && !remaining) return
  writer.header({
    kind: 'header',
    key: `header:${key}`,
    label,
    count: listings.length + remaining,
    hint: PICKER_SORT_HINTS[sort],
  })
  listings.forEach(writer.listing)
  if (remaining) writer.end({ kind: 'more', key: `more:${key}`, remaining })
}

interface LifecycleSection {
  key: string
  label: string
  items: KeptTask[]
}

function lifecycleSections(kept: readonly KeptTask[]): LifecycleSection[] {
  const byTaskId = new Map(kept.map((item) => [item.task.id, item]))
  return taskPickerSections(kept.map((item) => item.task)).map((section) => ({
    key: section.key,
    label: section.label,
    items: section.tasks.map((task) => byTaskId.get(task.id)!),
  }))
}

export function previewHitTarget(entry: PickerEntry | null): PreviewHitTarget | null {
  if (!entry || entry.kind === 'task' || entry.kind === 'record') return null
  if (entry.kind === 'conversation') {
    const serverId = entry.meta.serverId
    return serverId && entry.hit
      ? { serverId, sessionId: entry.meta.sessionId, messageId: entry.hit.messageId, ...(entry.hit.target ? { target: entry.hit.target } : {}) }
      : null
  }
  const { sessionId } = entry.session
  const serverId = entry.hitServerId ?? entry.session.serverId
  return entry.hit && serverId && sessionId
    ? { serverId, sessionId, messageId: entry.hit.messageId, ...(entry.hit.target ? { target: entry.hit.target } : {}) }
    : null
}

export function selectedRowIndex(rows: readonly PickerRow[], selectedIndex: number): number {
  return rows.findIndex((row) => 'entryIndex' in row && row.entryIndex === selectedIndex)
}

const COUNT_NOUNS = {
  sessions: ['session', 'sessions'],
  tasks: ['task', 'tasks'],
  works: ['work', 'works'],
  pullRequests: ['pull request', 'pull requests'],
  automations: ['automation', 'automations'],
  projects: ['project', 'projects'],
} satisfies Record<Exclude<PickerResultType, 'all'>, [string, string]>

export function pickerCountLabel(list: PickerList, type: PickerResultType, isQueried: boolean): string {
  const total = list.taskCount + list.sessionCount + list.recordCount
  if (type === 'all') return isQueried ? `${total} ${total === 1 ? 'result' : 'results'}` : ''
  const [one, many] = COUNT_NOUNS[type]
  return `${total} ${total === 1 ? one : many}`
}

export function pickerSessionTitle(row: PickerSessionEntry): string {
  return row.kind === 'session' ? row.session.label : conversationTitle(row.meta)
}

export function pickerSessionTaskTitle(row: PickerSessionEntry): string | null {
  if (row.kind !== 'session') return null
  return flattenedLower(row.task.title) === flattenedLower(row.session.label) ? null : row.task.title
}

export function pickerSessionProject(row: PickerSessionEntry): string {
  const codebaseId = pickerSessionCodebaseId(row)
  const codebase = codebaseId ? codebaseOnClient(codebaseId) : undefined
  if (codebase) return codebase.name
  if (row.kind !== 'session') return conversationProjectLabel(row.meta)
  const projectKey = row.session.projectKey
  if (isChat(projectKey)) return CHAT_LABEL
  return (projectKey && hostPathBaseName(projectKey)) || '~'
}

export function pickerSessionCodebaseId(row: PickerSessionEntry): string | undefined {
  return row.kind === 'session' ? row.session.codebaseId : row.meta.codebaseId
}

export function pickerSessionFolder(row: PickerSessionEntry): string {
  if (row.kind === 'session') return row.session.projectKey || '~'
  return row.meta.projectRoot || row.meta.cwd || '~'
}

export function pickerSessionServerId(row: PickerSessionEntry): string | null | undefined {
  return row.kind === 'session' ? row.session.serverId : row.meta.serverId
}

export function pickerSessionActivity(row: PickerSessionEntry): number {
  return row.kind === 'session'
    ? row.session.lastActivityAt || row.task.updatedAt
    : Date.parse(row.meta.lastTimestamp) || row.hit?.ts || 0
}
