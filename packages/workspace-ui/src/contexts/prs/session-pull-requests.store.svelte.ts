import { SvelteMap } from 'svelte/reactivity'
import { isSessionPullRequestDismissed, type SessionPullRequestLink, type SessionPullRequestState, type SessionPullRequestWatchOutcome } from '@solus/contracts/session-pull-requests'
import type { IssueSidebarPrLink } from '@solus/contracts/task-types'
import type { SessionRecord } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { keepEqual } from '@solus/client-core/keep-equal'

/**
 * The pull requests sessions work on (docs/plans/session-pull-requests.md).
 *
 * A session's home keeps its links (docs/plans/session-archive.md): the
 * organization's Solus API for an organization session, else its machine. The
 * session list carries each session's links; a change is read again from the
 * home that announced it. A task's pull requests are not here: the home
 * answers those with the task, from the links of the task's sessions.
 */
type SessionPullRequestRecord = Pick<SessionRecord, 'sessionId' | 'pullRequests' | 'dismissedPullRequests'>

/** Limit the open-session history independently of the session list. */
const MAX_SHOWN_SESSIONS = 64

export class SessionPullRequestsStore {
  private stateBySession = new SvelteMap<string, SessionPullRequestState>()
  private reads = new Map<string, symbol>()
  /** The home each listed session's links came from. */
  private homeBySession = new Map<string, string>()
  private watchedServerIds = new Set<string>()
  /** Recent sessions a surface has read, including sessions outside the list. */
  private shownSessions = new Set<string>()

  /** Take the links a home's session list carries. A listed session of this
   *  home that has none now has none here. */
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

  /** Take one session a home read again on its own; null when that home no longer supplies it. */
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

  /** Each home announces its own changes, so each is subscribed once. A host
   *  announces the change of every session, so only a session this client
   *  shows is read again: one listed from that home, or one a surface asked
   *  for before a list named it — a tab of a new session. */
  private watchHost(serverId: string): void {
    if (this.watchedServerIds.has(serverId)) return
    this.watchedServerIds.add(serverId)
    serverConnections.eventsFor(serverId).subscribe('session.pullRequestsChanged', ({ sessionId }) => {
      const home = this.homeBySession.get(sessionId)
      if (home === serverId || (!home && this.shownSessions.has(sessionId))) void this.refresh(serverId, sessionId)
    })
  }

  /** Remember sessions read by a surface, in case they leave the list while open. */
  private rememberShown(sessionId: string): void {
    if (this.shownSessions.has(sessionId)) return
    this.shownSessions.add(sessionId)
    if (this.shownSessions.size <= MAX_SHOWN_SESSIONS) return
    const oldest = this.shownSessions.values().next().value
    if (oldest !== undefined) this.shownSessions.delete(oldest)
  }

  /** The home of a session's links: the one its list named, else the machine the caller acts through. */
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

  /** Equal links keep the held list, so a reload changes no linked pull request reader. */
  private write(sessionId: string, { items, dismissed }: SessionPullRequestState): void {
    if (!items.length && !dismissed?.length) {
      this.stateBySession.delete(sessionId)
      return
    }
    const held = this.stateBySession.get(sessionId)
    const next = { items: keepEqual(items, held?.items ?? items), dismissed }
    this.stateBySession.set(sessionId, keepEqual(next, held ?? next))
  }

  /** The links of one session. */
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

  /** Link a pull request to a session by its URL, at the session's home. */
  async link(serverId: string, sessionId: string, url: string): Promise<void> {
    const home = this.homeFor(serverId, sessionId)
    this.watchHost(home)
    await serverConnections.apiFor(home).sessionPullRequestPut(sessionId, url)
    await this.refresh(home, sessionId)
  }

  /** Remove a pull request from a session, at its home. PR sync does not link it again. */
  async unlink(serverId: string, link: Pick<SessionPullRequestLink, 'sessionId' | 'repository' | 'number'>): Promise<void> {
    const home = this.homeFor(serverId, link.sessionId)
    this.watchHost(home)
    await serverConnections.apiFor(home).sessionPullRequestDelete(link.sessionId, link)
    await this.refresh(home, link.sessionId)
  }

  /** Watch one of a session's pull requests, or stop (docs/plans/pr-watch.md).
   *  A watch is a record of the host that runs the session, so the request
   *  goes there; the links are then read again from their home. */
  async setWatch(serverId: string, link: Pick<SessionPullRequestLink, 'sessionId' | 'repository' | 'number'>, watching: boolean): Promise<SessionPullRequestWatchOutcome> {
    const home = this.homeFor(serverId, link.sessionId)
    this.watchHost(home)
    const outcome = await serverConnections.apiFor(serverId).sessionPullRequestWatch(link.sessionId, link.repository, link.number, watching)
    await this.refresh(home, link.sessionId)
    return outcome
  }
}

export const sessionPullRequestsStore = new SessionPullRequestsStore()

/** A session's link in the shape the linked pull request reads take. */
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
