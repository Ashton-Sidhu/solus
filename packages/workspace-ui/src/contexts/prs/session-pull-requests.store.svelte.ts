import { LINKED_PR_SORTS, type LinkedPrSort } from '@solus/client-core/linked-pr-sort'
import { SvelteMap } from 'svelte/reactivity'
import { isSessionPullRequestDismissed, type SessionPullRequestLink, type SessionPullRequestState, type SessionPullRequestWatchOutcome } from '@solus/contracts/session-pull-requests'
import type { IssueSidebarPrLink } from '@solus/contracts/task-types'
import type { SessionRecord } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { keepEqual } from '@solus/client-core/keep-equal'

type SessionPullRequestRecord = Pick<SessionRecord, 'sessionId' | 'pullRequests' | 'dismissedPullRequests'>

const MAX_SHOWN_SESSIONS = 64

const SORT_KEY = 'solus.sessionPullRequests.sort'

function savedSort(): LinkedPrSort {
  try {
    const saved = globalThis.localStorage?.getItem(SORT_KEY)
    return LINKED_PR_SORTS.find((sort) => sort === saved) ?? 'updated'
  } catch {
    return 'updated'
  }
}

export class SessionPullRequestsStore {
  sort = $state<LinkedPrSort>(savedSort())

  setSort(sort: LinkedPrSort): void {
    this.sort = sort
    try {
      globalThis.localStorage?.setItem(SORT_KEY, sort)
    } catch {}
  }

  private stateBySession = new SvelteMap<string, SessionPullRequestState>()
  private reads = new Map<string, symbol>()
  private homeBySession = new Map<string, string>()
  private watchedServerIds = new Set<string>()
  private shownSessions = new Set<string>()

  adopt(homeServerId: string, records: readonly SessionPullRequestRecord[]): void {
    this.watchHost(homeServerId)
    const answered = new Set(records.map((record) => record.sessionId))
    for (const [sessionId, home] of this.homeBySession) {
      if (home !== homeServerId || answered.has(sessionId)) continue
      if (this.shownSessions.has(sessionId) && this.stateBySession.get(sessionId)?.dismissed?.length) {
        void this.refresh(homeServerId, sessionId)
        continue
      }
      this.homeBySession.delete(sessionId)
      this.stateBySession.delete(sessionId)
    }
    for (const record of records) this.take(homeServerId, record)
  }

  adoptSession(homeServerId: string, sessionId: string, record: SessionPullRequestRecord | null): void {
    this.watchHost(homeServerId)
    if (record) {
      this.take(homeServerId, record)
    } else if (this.homeBySession.get(sessionId) === homeServerId) {
      this.homeBySession.delete(sessionId)
      this.stateBySession.delete(sessionId)
    }
  }

  private take(homeServerId: string, record: SessionPullRequestRecord): void {
    this.homeBySession.set(record.sessionId, homeServerId)
    this.write(record.sessionId, { items: record.pullRequests ?? [], dismissed: record.dismissedPullRequests })
  }

  private watchHost(serverId: string): void {
    if (this.watchedServerIds.has(serverId)) return
    this.watchedServerIds.add(serverId)
    serverConnections.eventsFor(serverId).subscribe('session.pullRequestsChanged', ({ sessionId }) => {
      const home = this.homeBySession.get(sessionId)
      if (home === serverId || (!home && this.shownSessions.has(sessionId))) void this.refresh(serverId, sessionId)
    })
  }

  private rememberShown(sessionId: string): void {
    if (this.shownSessions.has(sessionId)) return
    this.shownSessions.add(sessionId)
    if (this.shownSessions.size <= MAX_SHOWN_SESSIONS) return
    const oldest = this.shownSessions.values().next().value
    if (oldest !== undefined) this.shownSessions.delete(oldest)
  }

  private homeFor(serverId: string, sessionId: string): string {
    return this.homeBySession.get(sessionId) ?? serverId
  }

  private async refresh(serverId: string, sessionId: string): Promise<void> {
    const home = this.homeFor(serverId, sessionId)
    const api = serverConnections.apiFor(home)
    const read = Symbol()
    this.reads.set(sessionId, read)
    const state = await api.sessionPullRequests(sessionId).catch(() => null)
    if (this.reads.get(sessionId) !== read) return
    this.reads.delete(sessionId)
    if (!state || this.homeFor(serverId, sessionId) !== home || serverConnections.apiFor(home) !== api) return
    this.write(sessionId, state)
  }

  private write(sessionId: string, { items, dismissed }: SessionPullRequestState): void {
    if (!items.length && !dismissed?.length) {
      this.stateBySession.delete(sessionId)
      return
    }
    const held = this.stateBySession.get(sessionId)
    const next = { items: keepEqual(items, held?.items ?? items), dismissed }
    this.stateBySession.set(sessionId, keepEqual(next, held ?? next))
  }

  hasLinks(sessionId: string): boolean {
    return !!this.stateBySession.get(sessionId)?.items.length
  }

  linksFor(sessionId: string | null | undefined): SessionPullRequestLink[] {
    if (!sessionId) return []
    this.rememberShown(sessionId)
    return this.stateBySession.get(sessionId)?.items ?? []
  }

  isDismissed(sessionId: string | null | undefined, url: string | null | undefined): boolean {
    if (!sessionId) return false
    this.rememberShown(sessionId)
    return isSessionPullRequestDismissed(this.stateBySession.get(sessionId)?.dismissed, url)
  }

  async link(serverId: string, sessionId: string, url: string): Promise<void> {
    const home = this.homeFor(serverId, sessionId)
    this.watchHost(home)
    await serverConnections.apiFor(home).sessionPullRequestPut(sessionId, url)
    await this.refresh(home, sessionId)
  }

  async unlink(serverId: string, link: Pick<SessionPullRequestLink, 'sessionId' | 'repository' | 'number'>): Promise<void> {
    const home = this.homeFor(serverId, link.sessionId)
    this.watchHost(home)
    await serverConnections.apiFor(home).sessionPullRequestDelete(link.sessionId, link)
    await this.refresh(home, link.sessionId)
  }

  async setWatch(serverId: string, link: Pick<SessionPullRequestLink, 'sessionId' | 'repository' | 'number'>, watching: boolean): Promise<SessionPullRequestWatchOutcome> {
    const home = this.homeFor(serverId, link.sessionId)
    this.watchHost(home)
    const outcome = await serverConnections.apiFor(serverId).sessionPullRequestWatch(link.sessionId, link.repository, link.number, watching)
    await this.refresh(home, link.sessionId)
    return outcome
  }
}

export const sessionPullRequestsStore = new SessionPullRequestsStore()

export function sessionPrLink(link: SessionPullRequestLink): IssueSidebarPrLink {
  const prLink: IssueSidebarPrLink = {
    number: link.number,
    url: link.url,
    title: link.title || `#${link.number}`,
    targetScope: link.repository,
    ownerSessionId: link.sessionId,
  }
  if (link.snapshot) prLink.snapshot = link.snapshot
  if (link.missing) prLink.missing = true
  if (link.createdBy) prLink.createdBy = link.createdBy
  return prLink
}
