import { SessionSearch, SESSION_SEARCH_PAGE_SIZE, searchFailureSummary, type SessionSearchHome, type SessionSearchState } from '@solus/client-core/session-search'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import type { KnownHost } from '@solus/client-core/known-host'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { stampSessionMetas } from '@solus/client-core/session-meta'
import { connectedRunnerFor } from '@solus/client-core/session-runner'
import { answersForOwnSessions, readsSessionsFromSolusApi, type SessionHomeConnections } from '@solus/client-core/session-home'
import { sessionMetaFromRecord } from '@solus/contracts/session-record-meta'
import { isSolusApiId, organizationIdOfSolusApiId } from '@solus/contracts/uplink'
import { isRepositoryKey } from '@solus/contracts/repository-key'
import type { AgentId, SessionMeta, SessionRecord, SessionRecordListFilter, SessionSearchResult } from '@solus/contracts/types'
import { localProjectParts } from '@solus/client-core/project-identity'
import { CHATS_GROUP_KEY, foldersStore } from '../../../../contexts/projects/folders.store.svelte'
import { hosts } from '../../../../contexts/hosts/hosts.svelte'
import { serversStore } from '../../../../contexts/connections/servers.store.svelte'
import { sessionListStore } from '../../../../contexts/workspace/session-list.store.svelte'
import { savesSessionsToCloud } from '../../../../lib/organization-filter'
import { toasts } from '../../../../lib/toasts'
import { activeSince, type PickerFilters } from './picker-filters'
import { listsRecords, listsSessions, listsTasks, type PickerResultType } from './picker-result-types'
import { PullRequestSearch, type PullRequestSearchProject } from './pull-request-search.svelte'
import type { PickerSearchMode } from './picker-search'
import { isAbsoluteHostPath, sameHostPath } from '@solus/contracts/host-path'

export interface ConversationSearchHosts<Api = Pick<HostApi, 'sessionRecordSearch'>> {
  searchServerIds(): string[]
  apiFor(serverId: string): Api
  connectedRunnerFor(runnerHostId: string): string | null
}

export function searchServerIds(
  serverIds: readonly string[],
  localServerId: string | null,
  known: readonly Pick<KnownHost, 'id' | 'uplink'>[],
  savesSessionsToCloud: (organizationId: string) => boolean = () => true,
): string[] {
  const organizationOfCloudMachine = cloudMachineOrganizations(known)
  const connections: SessionHomeConnections = {
    serverIds: () => [...serverIds],
    isCloudHost: (serverId) => organizationOfCloudMachine.has(serverId),
    savesSessionsToCloud,
  }
  const machines = serverIds.filter((id) => !isSolusApiId(id)
    && answersForOwnSessions({ serverId: id, organizationId: organizationOfCloudMachine.get(id) ?? null }, connections))
  const ordered = localServerId && machines.includes(localServerId)
    ? [localServerId, ...machines.filter((id) => id !== localServerId)]
    : machines
  const services = serverIds.filter((id) => {
    const organizationId = organizationIdOfSolusApiId(id)
    return organizationId !== null && readsSessionsFromSolusApi(organizationId, connections)
  })
  return [...ordered, ...services]
}

const registryHosts: ConversationSearchHosts<Pick<HostApi, 'sessionRecordSearch' | 'sessionRecordList'>> = {
  searchServerIds: () => searchServerIds(serverConnections.serverIds(), serverConnections.localServerId(), hostCatalog.hosts(), savesSessionsToCloud),
  apiFor: (serverId) => serverConnections.apiFor(serverId),
  connectedRunnerFor: (runnerHostId) => connectedRunnerFor(runnerHostId),
}

export type HostScope = { projectRoot: string } | { repositoryKey: string }

export type ScopesOnHost = (serverId: string, projectKey: string) => readonly HostScope[]

function cloudMachineOrganizations(known: readonly Pick<KnownHost, 'id' | 'uplink'>[]): Map<string, string | null> {
  return new Map(known.filter((server) => server.uplink?.kind === 'cloud').map((server) => [server.id, server.uplink?.organizationIds?.[0] ?? null]))
}

export function scopesFromCheckouts(
  serverId: string,
  projectKey: string,
  checkouts: readonly { serverId: string; projectRoot: string }[],
): HostScope[] {
  if (isSolusApiId(serverId)) return isRepositoryKey(projectKey) ? [{ repositoryKey: projectKey }] : []
  const roots = new Set(checkouts.filter(entry => entry.serverId === serverId).map(entry => entry.projectRoot))
  return [...roots].map(projectRoot => ({ projectRoot }))
}

function checkoutScopesOnHost(serverId: string, projectKey: string): HostScope[] {
  if (isAbsoluteHostPath(projectKey) || projectKey.startsWith('~')) {
    const matching = foldersStore.entries.filter(entry => sameHostPath(entry.projectRoot, projectKey))
    const checkout = matching[0]
    return checkout?.serverId === serverId && matching.every(entry => entry.serverId === serverId)
      ? [{ projectRoot: checkout.projectRoot }] : []
  }
  const local = localProjectParts(projectKey)
  const catalogued = foldersStore.checkoutsOf(projectKey)
  const checkouts = catalogued.length || !local ? catalogued : [{ serverId: local.serverId, projectRoot: local.path }]
  return scopesFromCheckouts(serverId, projectKey, checkouts)
}

function openOnRunner(session: SessionMeta, serviceId: string, hosts: Pick<ConversationSearchHosts, 'connectedRunnerFor'>): boolean {
  const runner = session.serverId ? hosts.connectedRunnerFor(session.serverId) : null
  session.serverId = runner ?? serviceId
  return !!runner
}

const RECENT_PAGE_SIZE = 200
const DEBOUNCE_MS = 180
const SEARCH_FAILURE_TOAST_ID = 'session-search-incomplete'
const CHATS = { chats: true } as const
export const MIN_CONTENT_QUERY_LENGTH = 2
export const PAGE_SIZE = SESSION_SEARCH_PAGE_SIZE

export interface ConversationSearchOptions {
  namesOnly: boolean
  activeSince?: number
  provider?: AgentId
  serverId?: string
}

export class ConversationSearch {
  results = $state<SessionSearchResult[]>([])
  loading = $state(false)
  loadingMore = $state(false)
  total = $state(0)
  remaining = $state(0)
  indexing = $state(false)
  errors = $state<SessionSearchState['errors']>([])
  private readonly pages: SessionSearch
  private readonly reportedFailures = new Set<string>()
  private readonly mapped = new WeakMap<import('@solus/contracts/types').SessionRecordSearchResult, SessionSearchResult>()

  constructor(
    private readonly hosts: ConversationSearchHosts = registryHosts,
    debounceMs = DEBOUNCE_MS,
    private readonly scopesOnHost: ScopesOnHost = checkoutScopesOnHost,
  ) {
    this.pages = new SessionSearch(serverId => hosts.apiFor(serverId), () => this.apply(), debounceMs)
  }

  search(query: string, projectRoot: string | null, options: ConversationSearchOptions = { namesOnly: false }): void {
    const homes = this.hosts.searchServerIds().flatMap((serverId): SessionSearchHome[] => {
      if (options.serverId && serverId !== options.serverId && !isSolusApiId(serverId)) return []
      if (!projectRoot) return [{ serverId }]
      if (projectRoot === CHATS_GROUP_KEY) return [{ serverId, scope: CHATS }]
      return this.scopesOnHost(serverId, projectRoot).map(scope => ({ serverId, scope }))
    })
    this.pages.search(query, homes, { namesOnly: options.namesOnly, activeSince: options.activeSince, provider: options.provider })
  }

  reset(): void {
    this.pages.reset()
    this.reportedFailures.clear()
  }
  lockOrder(): void { this.pages.lockOrder() }
  async loadMore(): Promise<void> { await this.pages.loadMore() }

  private apply(): void {
    const state = this.pages.state
    this.loading = state.loading
    this.loadingMore = state.loadingMore
    this.total = state.total
    this.remaining = state.remaining
    this.indexing = state.indexing
    if (this.errors.length !== state.errors.length) {
      this.errors = [...state.errors]
      this.reportFailures()
    }
    const next = state.hits.map(({ serverId, result }) => {
      const held = this.mapped.get(result)
      if (held) return held
      const { record, ...hit } = result
      const session = sessionMetaFromRecord(record)
      if (isSolusApiId(serverId)) {
        if (openOnRunner(session, serverId, this.hosts)) {
          hit.messageId = -1
          hit.additionalMatches = hit.additionalMatches.map(passage => ({ ...passage, messageId: -1 }))
        }
      }
      else stampSessionMetas([session], serverId)
      const mapped = { ...hit, session }
      this.mapped.set(result, mapped)
      return mapped
    })
    if (this.results.length <= next.length && this.results.every((result, index) => result === next[index])) this.results.push(...next.slice(this.results.length))
    else this.results = next
  }

  private reportFailures(): void {
    const failed = this.errors.map(failure => failure.serverId)
    if (failed.every(serverId => this.reportedFailures.has(serverId))) return
    for (const serverId of failed) this.reportedFailures.add(serverId)
    toasts.error('Search incomplete', {
      id: SEARCH_FAILURE_TOAST_ID,
      description: searchFailureSummary(failed.map(serverId => serversStore.hostFor(serverId)?.label ?? serverId)),
    })
  }
}

export class RecentSessions {
  sessions = $state.raw<SessionMeta[]>([])
  loading = $state(false)
  indexing = $state(false)
  error = $state<string | null>(null)
  asked = $state<number | null>(null)
  passedOver = $state(0)
  private requestId = 0
  private scope: string | null | undefined
  private exhaustive = false
  private byHost = new Map<string, SessionMeta[]>()

  constructor(
    private readonly hosts: ConversationSearchHosts<Pick<HostApi, 'sessionRecordList'>> = registryHosts,
    private readonly scopesOnHost: ScopesOnHost = checkoutScopesOnHost,
    private readonly cached = (serverId: string) => sessionListStore.recordsForHost(serverId),
  ) {}

  private metas(serverId: string, records: SessionRecord[]): SessionMeta[] {
    const sessions = records.filter(record => !record.parentSessionId && !record.delegation).map(sessionMetaFromRecord)
    if (isSolusApiId(serverId)) for (const session of sessions) openOnRunner(session, serverId, this.hosts)
    else stampSessionMetas(sessions, serverId)
    return sessions
  }

  private filtersFor(serverId: string, projectRoot: string | null): SessionRecordListFilter[] {
    if (!projectRoot) return [{ scope: 'all' }]
    if (projectRoot === CHATS_GROUP_KEY) return [{ ...CHATS, scope: 'all' }]
    return this.scopesOnHost(serverId, projectRoot).map(scope => 'repositoryKey' in scope
      ? { repositoryKey: scope.repositoryKey, scope: 'all' }
      : { projectPath: scope.projectRoot, includeWorktrees: true, scope: 'all' })
  }

  async load(projectRoot: string | null, exhaustive: boolean): Promise<void> {
    if (projectRoot === this.scope && (!exhaustive || this.exhaustive)) return
    const requestId = ++this.requestId
    const newScope = projectRoot !== this.scope
    this.scope = projectRoot
    this.exhaustive = exhaustive
    this.loading = true
    const serverIds = this.hosts.searchServerIds()
    if (newScope) this.byHost.clear()
    const publish = () => {
      this.sessions = serverIds.flatMap(id => this.byHost.get(id) ?? [])
    }
    const requests = serverIds.map(async (serverId): Promise<{ indexing: boolean; error?: string; passedOver?: boolean }> => {
      const filters = this.filtersFor(serverId, projectRoot)
      if (!filters.length) return { indexing: false, passedOver: true }
      if (newScope) {
        const recent = this.cached(serverId).slice(0, RECENT_PAGE_SIZE).filter(record =>
          filters.some(filter => filter.chats ? record.place === 'chat'
            : filter.repositoryKey ? record.projectRemote === filter.repositoryKey
            : !filter.projectPath || record.projectRoot === filter.projectPath || record.cwd === filter.projectPath))
        this.byHost.set(serverId, this.metas(serverId, recent))
      }
      try {
        const api = this.hosts.apiFor(serverId)
        const found = await Promise.all(filters.map(filter => api.sessionRecordList(
          exhaustive ? filter : { ...filter, limit: RECENT_PAGE_SIZE },
        )))
        if (requestId === this.requestId) {
          this.byHost.set(serverId, this.metas(serverId, found.flatMap(list => list.records)))
          publish()
        }
        return { indexing: found.some(list => list.indexing) }
      } catch (error) {
        if (requestId === this.requestId) {
          this.byHost.delete(serverId)
          publish()
        }
        return { indexing: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    if (newScope) publish()
    const perHost = await Promise.all(requests)
    if (requestId !== this.requestId) return
    this.indexing = perHost.some((host) => host.indexing)
    this.error = perHost.find((host) => host.error)?.error ?? null
    this.asked = serverIds.length
    this.passedOver = perHost.filter((host) => host.passedOver).length
    this.loading = false
  }
}

export interface TaskCommentHosts {
  serverIds(): string[]
  apiFor(serverId: string): Pick<HostApi, 'issuesSearchComments'>
}

const taskHosts: TaskCommentHosts = {
  serverIds: () => serverConnections.serverIds().filter(
    (serverId) => serverConnections.readinessFor(serverId).readiness === 'ready' && hosts.hasCollaboration(serverId),
  ),
  apiFor: (serverId) => serverConnections.apiFor(serverId),
}

export class TaskCommentSearch {
  passages = $state<ReadonlyMap<string, string>>(new Map())
  private timer: ReturnType<typeof setTimeout> | null = null
  private requestId = 0

  constructor(
    private readonly hosts: TaskCommentHosts = taskHosts,
    private readonly debounceMs = DEBOUNCE_MS,
    private readonly scopesOnHost: ScopesOnHost = checkoutScopesOnHost,
  ) {}

  search(query: string, projectKey: string | null): void {
    const trimmed = query.trim()
    const requestId = ++this.requestId
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.passages = new Map()
    if (trimmed.length < MIN_CONTENT_QUERY_LENGTH) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run(requestId, trimmed, projectKey)
    }, this.debounceMs)
  }

  reset(): void {
    this.search('', null)
  }

  private async run(requestId: number, query: string, projectKey: string | null): Promise<void> {
    const perHost = await Promise.all(this.hosts.serverIds().map((serverId) => {
      const scope = projectKey ? this.scopesOnHost(serverId, projectKey)[0] : undefined
      if (projectKey && !scope) return []
      const scopedKey = !scope ? undefined : 'repositoryKey' in scope ? scope.repositoryKey : scope.projectRoot
      return this.hosts.apiFor(serverId).issuesSearchComments({ query, projectKey: scopedKey }).catch(() => [])
    }))
    if (requestId !== this.requestId) return
    this.passages = new Map(perHost.flat().map((hit) => [hit.issueId, hit.snippet]))
  }
}

export interface PickerSearchInput {
  query: string
  scope: string | null
  resultType: PickerResultType
  mode: PickerSearchMode
  filters: PickerFilters
  now: number
  pullRequestProjects: () => readonly PullRequestSearchProject[]
}

export class PickerSearches {
  readonly sessions = new ConversationSearch(registryHosts, 80)
  readonly everySession = new RecentSessions()
  readonly comments = new TaskCommentSearch()
  readonly pullRequests = new PullRequestSearch()

  update(input: PickerSearchInput): void {
    if (!listsSessions(input.resultType)) this.sessions.reset()
    else {
      // The host index searches older sessions. Only browsing or filtering needs the full directory.
      const exhaustive = (input.resultType === 'sessions' && !input.query.trim())
        || input.filters.agent !== 'any' || input.filters.archive !== 'any'
      void this.everySession.load(input.scope, exhaustive)
      this.sessions.search(input.query, input.scope, {
        namesOnly: input.mode === 'keywords' || /^\p{L}$/u.test(input.query.trim()),
        activeSince: activeSince(input.filters, input.now),
        provider: input.filters.agent === 'any' ? undefined : input.filters.agent,
        serverId: input.filters.host === 'any' ? undefined : input.filters.host,
      })
    }
    if (!listsTasks(input.resultType) || input.mode === 'keywords') this.comments.reset()
    else this.comments.search(input.query, input.scope)
    if (!listsRecords(input.resultType, 'pullRequests') || (input.resultType === 'all' && input.query.trim().length < MIN_CONTENT_QUERY_LENGTH)) this.pullRequests.reset()
    else this.pullRequests.search(input.query, input.pullRequestProjects())
  }

  reset(): void {
    this.sessions.reset()
    this.comments.reset()
    this.pullRequests.reset()
  }
}
