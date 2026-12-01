import { SvelteMap } from 'svelte/reactivity'
import { z } from 'zod'
import { EMPTY_SESSION_VIEW, settleFor, type SessionState, type SessionView } from '@solus/contracts/session-state'
import type { SessionMeta, SessionRecord, SessionRecordList, SessionRecordStatus } from '@solus/contracts/types'
import type { ResourceRole } from '@solus/contracts/sharing'
import { serverConnections } from '@solus/client-core/server-connections'
import { connectedRunnerFor, knownRunnerFor } from '@solus/client-core/session-runner'
import { readsSessionsFromSolusApi, sessionHomeId } from '@solus/client-core/session-home'
import { onSessionMetaRead, readSessionMeta } from '@solus/client-core/session-meta'
import { SessionHostTurns, SessionHostTurnsBook } from '@solus/client-core/session-heads'
import { sessionCloudState, type SessionCloudState } from '@solus/client-core/session-cloud-state'
import { isSolusApiId, organizationIdOfSolusApiId } from '@solus/contracts/uplink'
import { keepEqual } from '@solus/client-core/keep-equal'
import { savesSessionsToCloud } from '../../lib/organization-filter'
import { sessionPullRequestsStore } from '../prs/session-pull-requests.store.svelte'
import { rememberRoles } from '../sharing/resource-roles'
import { usesWindowFilter, visibleInWindow } from '@solus/client-core/organization-filter'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { newGrants, sessionShareOf, type SessionShare } from './shared-sessions'
import { CloudSessions } from './cloud-sessions.svelte'

/** A session in a person's list, as a row without a conversation draws it. */
export interface ListedSession {
  /** Where the session opens: its machine, or the organization's Solus API
   *  while the machine that ran it is not connected. */
  serverId: string
  /** The session's home, which keeps its list state and its pull requests:
   *  the organization's Solus API for a published organization session, else
   *  the machine. */
  homeServerId: string
  /** The machine that ran this cloud session is not connected: it opens from
   *  the Solus API, as its copy in a tab or as its record
   *  (`SessionOpening.openCloudSession`). */
  runnerOffline: boolean
  /** That machine, when this client keeps it: the tab of the copy opens on it. */
  awayRunnerServerId?: string
  sessionId: string
  organizationId?: string
  automationId?: string
  title: string | null
  /** The project the session belongs to, as its host names it. */
  projectPath: string | null
  /** The codebase of the session (docs/plans/codebases.md); absent for a session with none. */
  codebaseId?: string
  createdAt: number
  lastActivityAt: number
  /** Whether the agent works, rests, or was cut off, as the home last reported. */
  status: SessionRecordStatus
  branch: string | null
  /** The person the session belongs to (docs/plans/access-model.md §2.2). */
  ownerKey: string
  /** The reader's role on the session; absent on a host that is theirs. */
  role?: ResourceRole
  /** What its first history page is read with, so a click can ask for the
   *  page before the session's metadata arrives. */
  opensWith: Pick<SessionMeta, 'provider' | 'projectPath' | 'cwd'>
  earlierProviders?: SessionRecord['earlierProviders']
  /** Set when another person owns the session: it is in Shared with you
   *  (docs/plans/shared-with-you.md). */
  share?: SessionShare
  /** Only the cloud lists it: no connected host has the session
   *  (docs/plans/portable-sessions-cloud.md §5.5). It opens with no
   *  conversation until a machine that has it is selected. */
  cloudOnly?: true
  /** The project's repository key, as the cloud card names it; set on a cloud-only row. */
  repositoryKey?: string | null
}

/** What this client last knew of a shared session that left the list, for
 *  the notice when it does not open (docs/plans/shared-with-you.md §4.5). */
export interface FormerShare {
  title: string | null
  share: SessionShare
}

/** The shared sessions this person opened, by session id, with the grant that
 *  was current when they opened it. Kept on this device. */
const OPENED_SHARES_KEY = 'solus:opened-shared-sessions'
const OPENED_SHARES_LIMIT = 500
const openedSharesSchema = z.array(z.tuple([z.string(), z.number()]))

function loadOpenedShares(): [string, number][] {
  try {
    const raw = globalThis.localStorage?.getItem(OPENED_SHARES_KEY)
    return raw ? openedSharesSchema.catch([]).parse(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

function saveOpenedShares(opened: Map<string, number>): void {
  try {
    globalThis.localStorage?.setItem(OPENED_SHARES_KEY, JSON.stringify([...opened].slice(-OPENED_SHARES_LIMIT)))
  } catch {
    // A full or blocked store only costs the unread dot.
  }
}

/** Where a session is in this person's list: its shared settle, and their own
 *  archive and snooze (docs/plans/session-archive.md). */
export type SessionListState = SessionState & SessionView

/** One session to settle, snoozed, or archive: the host a row acts through,
 *  and the session's organization and publication when the row knows them. */
export interface SessionListTarget {
  serverId: string
  sessionId: string
  organizationId?: string | null
  publication?: SessionRecord['publication']
}

/** The connections a session's homes are on. */
export interface SessionListHosts {
  /** The connected known host a cloud record's runner host id names, or null. */
  connectedRunnerFor(runnerHostId: string): string | null
  /** The known host an account host id names, connected or not. Absent: `connectedRunnerFor`. */
  knownRunnerFor?(hostId: string): string | null
  serverIds(): string[]
  /** A cloud machine of an organization; any other is personal (plans/031). Absent: every machine is personal. */
  isCloudHost?(serverId: string): boolean
  /** Whether the organization saves its sessions in Solus Cloud (`SessionHomeConnections`). Absent: it does. */
  savesSessionsToCloud?(organizationId: string): boolean
}

const registryHosts: SessionListHosts = {
  connectedRunnerFor: (runnerHostId) => connectedRunnerFor(runnerHostId),
  knownRunnerFor: (hostId) => knownRunnerFor(hostId),
  serverIds: () => serverConnections.serverIds(),
  isCloudHost: (serverId) => hostCatalog.cloudHostIds().has(serverId),
  savesSessionsToCloud,
}

/** The answer of a home that is not asked for its sessions. */
const NO_RECORDS: Pick<SessionRecordList, 'records'> = { records: [] }

const NO_STATE: SessionListState = { settledAt: null, settledBy: null, archivedAt: null, snoozedUntil: null, snoozeNote: null }

/**
 * This person's session list (docs/plans/session-archive.md): every root
 * session in the list each home keeps for them, with whether its work is
 * finished, and their own settle, archive, and snooze.
 *
 * A change arrives with what it leaves: `session.stateChanged` for the settle
 * by a session's pull requests or task, `session.viewChanged` for this
 * person's view. It is written here,
 * and nothing is read back.
 *
 * Each session has one home. A published organization session's home is its
 * Solus API, which lists it and keeps its state while the machines that run
 * it rotate; it opens on the machine that ran it while that machine is
 * connected (docs/plans/cloud-service-model.md, R1/R8). A machine's own list
 * does not stand for a published organization session while its Solus API is
 * connected. An unpublished one never reaches the Solus API, so its machine
 * keeps it.
 *
 * An organization that does not save its sessions in Solus Cloud is the
 * exception: its Solus API is not a source of sessions, and each machine, a
 * cloud machine included, is the home of its own (`isSessionSource`).
 */
export class SessionListStore {
  /** The sessions in this person's list, by stable session id. */
  private listedBySession = new SvelteMap<string, ListedSession>()
  /** The sessions their pull requests or task settled, by stable session id. */
  private statesBySession = new SvelteMap<string, SessionState>()
  /** This person's view of each session they settled, archived, or snoozed. */
  private viewsBySession = new SvelteMap<string, SessionView>()
  private archivedHomes = new Map<string, string>()
  private watchedServerIds = new Set<string>()
  /** Whether each Solus API was a source of sessions when its list was last read (`isSessionSource`). */
  private sessionSources = new Map<string, boolean>()
  /** Per home, the latest grant this client told the reader about. */
  private grantsSeenUntil = new Map<string, number>()
  private shareListeners = new Set<(granted: ListedSession[]) => void>()
  private recordListeners = new Set<(serverId: string, records: readonly SessionRecord[]) => void>()
  /** Shared sessions this client knows that are not in the list: archived, or
   *  opened from a link or a notice. An open tab of one is still in Shared with
   *  you (docs/plans/shared-with-you.md §2, rule 1). */
  private formerShares = new SvelteMap<string, FormerShare>()
  private openedShares = new SvelteMap<string, number>(loadOpenedShares())
  /** Each home's record of a session it lists, by session id, then home. A
   *  session that ran on two hosts is in both lists; one of them is the row. */
  private listedRecords = new Map<string, Map<string, SessionRecord>>()
  /** What each host holds of a session's session repository, by session id
   *  (docs/plans/portable-sessions.md §9). Plain facts from session info reads
   *  that already happen, and from turns this client saw end. */
  private hostTurnsBySession = new SvelteMap<string, SessionHostTurns>()
  private readonly hostTurnsBook = new SessionHostTurnsBook(this.hostTurnsBySession)
  /** `<serverId> <sessionId>` pairs this store asked for their facts once. */
  private askedHostTurns = new Set<string>()
  /** What the cloud knows of this person's sessions, and the ones only it lists. */
  readonly cloud: CloudSessions

  constructor(
    private readonly hosts: SessionListHosts = registryHosts,
    /** Shares granted before this time do not toast (`newGrants`). */
    private readonly startedAt = Date.now(),
    /** Reads one session's info from one host; its answer comes back through `onSessionMetaRead`. */
    private readonly readMeta: (serverId: string, sessionId: string) => Promise<SessionMeta | null> = readSessionMeta,
  ) {
    this.cloud = new CloudSessions(hosts, (sessionId) => this.listedBySession.has(sessionId))
    onSessionMetaRead((serverId, meta) => this.noteSessionMeta(serverId, meta))
  }

  /** Read every connected home's list. */
  async load(): Promise<void> {
    await Promise.all(this.hosts.serverIds().map((serverId) => this.loadHost(serverId)))
  }

  /** Read one home's list. A home that fails the read keeps what it answered last time. */
  private async loadHost(serverId: string): Promise<void> {
    this.watchHost(serverId)
    const api = serverConnections.apiFor(serverId)
    const isSource = this.isSessionSource(serverId)
    if (isSolusApiId(serverId)) this.sessionSources.set(serverId, isSource)
    // A Solus API that is not a source is not asked: the rows that it gave before go.
    const answer = isSource ? await api.sessionRecordList().catch(() => null) : NO_RECORDS
    if (!answer || serverConnections.apiFor(serverId) !== api) return
    // The directory changed the answer during the read. The read that follows the change is the correct one (`readChangedSources`).
    if (this.isSessionSource(serverId) !== isSource) return
    if (isSolusApiId(serverId)) {
      for (const record of answer.records) this.cloud.writeRecord(serverId, record)
      void this.cloud.load(serverId)
    }
    // A published organization session a managed machine lists is its Solus API's to list;
    // one a connected personal machine runs is that machine's (plans/031 rule 1).
    const records = isSolusApiId(serverId)
      ? answer.records.filter((record) => !this.runsOnConnectedPersonalHost(record))
      : answer.records.filter((record) => this.homeOf(serverId, record) === serverId)
    const answered = new Set(records.map((record) => record.sessionId))
    for (const [sessionId, homes] of this.listedRecords) {
      if (!homes.has(serverId) || answered.has(sessionId)) continue
      this.dropListedRecord(serverId, sessionId)
    }
    for (const record of records) this.writeListed(serverId, record)
    this.announceRecords(serverId, records)
    sessionPullRequestsStore.adopt(serverId, records)
    this.announceNewGrants(serverId, records)
  }

  /** A host connected: read its list, and each Solus API's, whose sessions
   *  open on the machine that ran them while it is connected. A Solus API
   *  that connects takes the published sessions every machine listed, so
   *  every home is read. */
  async loadConnected(serverId: string): Promise<void> {
    if (isSolusApiId(serverId)) return this.load()
    const homes = this.hosts.serverIds().filter((id) => id === serverId || isSolusApiId(id))
    await Promise.all(homes.map((id) => this.loadHost(id)))
  }

  /**
   * Whether this home is asked for its sessions. The Solus API of an
   * organization that keeps its sessions on their hosts is not: Solus Cloud has
   * no conversation of them, so each machine lists its own
   * (`readsSessionsFromSolusApi`).
   */
  private isSessionSource(serverId: string): boolean {
    const organizationId = organizationIdOfSolusApiId(serverId)
    return organizationId === null || readsSessionsFromSolusApi(organizationId, this.hosts)
  }

  /**
   * The directory answered again. When an organization started or stopped
   * saving its sessions in Solus Cloud, every home is read again, so that each
   * row moves to its new source. An answer that changes nothing reads no list.
   */
  readChangedSources(): void {
    let hasChanged = false
    for (const [serverId, wasSource] of this.sessionSources) {
      const isSource = this.isSessionSource(serverId)
      if (isSource === wasSource) continue
      this.sessionSources.set(serverId, isSource)
      hasChanged = true
    }
    if (hasChanged) void this.load()
  }

  /** Read one session again: a share or a return changed its place in the
   *  list, and nothing else in this home's list. */
  private async loadSession(serverId: string, sessionId: string): Promise<void> {
    if (!this.isSessionSource(serverId)) return
    const api = serverConnections.apiFor(serverId)
    const previousView = this.viewsBySession.get(sessionId)
    const record = await api.sessionRecordGet(sessionId).catch(() => undefined)
    if (record === undefined || serverConnections.apiFor(serverId) !== api) return
    const current = this.listedRecords.get(sessionId)?.get(serverId)
    if (record && current && current.lastActivityAt > record.lastActivityAt) return
    if (record && isSolusApiId(serverId)) this.cloud.writeRecord(serverId, record)
    // The rows the list answers: root sessions in the reader's list that this home keeps.
    const isListed = !!record && record.listed !== false && !record.parentSessionId
      && (isSolusApiId(serverId) || this.homeOf(serverId, record) === serverId)
    if (record) this.announceRecords(serverId, [record])
    if (isListed) {
      this.writeListed(serverId, record)
      this.announceNewGrants(serverId, [record])
    } else {
      this.loadUnlistedRecord(serverId, sessionId, record, this.viewsBySession.get(sessionId) === previousView)
    }
    const isHome = record && (isSolusApiId(serverId) || this.homeOf(serverId, record) === serverId)
    sessionPullRequestsStore.adoptSession(serverId, sessionId, isHome ? record : null)
  }

  private loadUnlistedRecord(serverId: string, sessionId: string, record: SessionRecord | null, viewIsCurrent: boolean): void {
    this.dropListedRecord(serverId, sessionId)
    if (!record) return
    // An archived record is outside the list but its open conversation can restore it.
    if (record.view?.archivedAt != null && viewIsCurrent && !this.listedBySession.has(sessionId)
      && this.homeOf(serverId, record) === serverId) {
      this.writeView(sessionId, record.view, serverId)
    }
    const share = sessionShareOf(record)
    if (share) this.formerShares.set(sessionId, { title: record.customTitle ?? record.title ?? record.slug, share })
  }

  private removeListed(listed: ListedSession): void {
    this.rememberFormerShare(listed)
    this.listedBySession.delete(listed.sessionId)
    this.statesBySession.delete(listed.sessionId)
    this.writeView(listed.sessionId, null)
  }

  /** A home lists a session. When another home lists it too, the row shows the
   *  one with the newer turn (plan §9), and their facts are read once. */
  private writeListed(serverId: string, record: SessionRecord): void {
    let homes = this.listedRecords.get(record.sessionId)
    if (!homes) {
      homes = new Map()
      this.listedRecords.set(record.sessionId, homes)
    }
    homes.set(serverId, record)
    this.showListed(record.sessionId)
  }

  /** A home no longer lists a session. Another home that lists it takes the row. */
  private dropListedRecord(serverId: string, sessionId: string): void {
    const homes = this.listedRecords.get(sessionId)
    homes?.delete(serverId)
    if (homes && homes.size === 0) this.listedRecords.delete(sessionId)
    const listed = this.listedBySession.get(sessionId)
    if (listed?.homeServerId !== serverId) return
    if (homes?.size) this.showListed(sessionId)
    else this.removeListed(listed)
  }

  /** Draw a session's row from the home that has its newest turn. */
  private showListed(sessionId: string): void {
    const homes = this.listedRecords.get(sessionId)
    if (!homes?.size) return
    const homeIds = [...homes.keys()]
    if (homeIds.length > 1) this.readHostTurns(sessionId, homeIds)
    const chosen = this.hostTurnsFor(sessionId).listedHost(homeIds, this.listedBySession.get(sessionId)?.homeServerId ?? null)
    const record = chosen ? homes.get(chosen) : undefined
    if (chosen && record) this.writeRow(chosen, record)
  }

  /** Ask each home that has no facts for this session once. The answer
   *  arrives through the meta read hook and draws the row again. */
  private readHostTurns(sessionId: string, serverIds: readonly string[]): void {
    const known = this.hostTurnsFor(sessionId)
    for (const serverId of serverIds) {
      if (isSolusApiId(serverId) || known.of(serverId)) continue
      const key = `${serverId} ${sessionId}`
      if (this.askedHostTurns.has(key)) continue
      this.askedHostTurns.add(key)
      void this.readMeta(serverId, sessionId).catch(() => null)
    }
  }

  private writeRow(serverId: string, record: SessionRecord): void {
    const isCloud = isSolusApiId(serverId)
    const runner = isCloud && record.runnerHostId ? this.hosts.connectedRunnerFor(record.runnerHostId) : null
    // The composer and the cards ask "may I drive it" of the host it opens on (access-model.md §2.7).
    rememberRoles(runner ?? serverId, [{ kind: 'session', id: record.sessionId, role: record.role }])
    // Each reconnect reads the list again: an equal row keeps its object, so
    // its sidebar row does not draw again.
    const listed: ListedSession = {
      serverId: runner ?? serverId,
      homeServerId: serverId,
      runnerOffline: isCloud && !runner,
      sessionId: record.sessionId,
      organizationId: record.organizationId,
      automationId: record.startedBy?.kind === 'automation' ? record.startedBy.automationId : undefined,
      title: record.customTitle ?? record.title ?? record.slug,
      // `record.projectPath` is the provider's encoded folder key, not a path.
      projectPath: record.projectRoot ?? record.cwd ?? null,
      createdAt: record.createdAt,
      lastActivityAt: record.lastActivityAt,
      status: record.status,
      branch: record.branch,
      ownerKey: record.ownerKey,
      opensWith: { provider: record.provider, projectPath: record.projectPath, cwd: record.cwd ?? '' },
      earlierProviders: record.earlierProviders,
      share: sessionShareOf(record),
    }
    const awayRunner = listed.runnerOffline && record.runnerHostId ? this.hosts.knownRunnerFor?.(record.runnerHostId) : null
    if (awayRunner) listed.awayRunnerServerId = awayRunner
    if (record.role) listed.role = record.role
    if (record.codebaseId) listed.codebaseId = record.codebaseId
    this.listedBySession.set(record.sessionId, keepEqual(listed, this.listedBySession.get(record.sessionId) ?? listed))
    this.writeState(record.sessionId, record.state)
    this.writeView(record.sessionId, record.view, serverId)
  }

  /** Tell the listeners of each direct share this read shows for the first time. */
  private announceNewGrants(serverId: string, records: readonly SessionRecord[]): void {
    const { granted, seenUntil } = newGrants(
      records.flatMap((record) => this.listedBySession.get(record.sessionId) ?? []),
      this.grantsSeenUntil.get(serverId) ?? this.startedAt,
    )
    this.grantsSeenUntil.set(serverId, seenUntil)
    if (granted.length) for (const listener of this.shareListeners) listener(granted)
  }

  /** A shared session leaves the list: keep whose it was for the notice when it does not open. */
  private rememberFormerShare(listed: ListedSession): void {
    if (listed.share) this.formerShares.set(listed.sessionId, { title: listed.title, share: listed.share })
  }

  /** Hear records a host or workspace service answered. Consumers can use the
   *  record's execution revision to order it with live events. */
  onRecordsRead(listener: (serverId: string, records: readonly SessionRecord[]) => void): () => void {
    this.recordListeners.add(listener)
    return () => this.recordListeners.delete(listener)
  }

  private announceRecords(serverId: string, records: readonly SessionRecord[]): void {
    for (const listener of this.recordListeners) listener(serverId, records)
  }

  /** Hear of each direct share a list read shows for the first time. */
  onNewShares(listener: (granted: ListedSession[]) => void): () => void {
    this.shareListeners.add(listener)
    return () => this.shareListeners.delete(listener)
  }

  /** A forgotten host's sessions leave the list. One its Solus API keeps stays,
   *  and is read again so it opens from the Solus API. */
  forgetHost(serverId: string): void {
    // A Solus API that goes (sign-out) takes the cloud facts and cloud-only rows it gave.
    this.cloud.forget(serverId)
    this.sessionSources.delete(serverId)
    const homes = new Set<string>()
    for (const [sessionId, listed] of this.listedBySession) {
      if (listed.homeServerId === serverId) {
        const others = this.listedRecords.get(sessionId)
        others?.delete(serverId)
        if (others?.size) {
          this.showListed(sessionId)
          continue
        }
        this.listedRecords.delete(sessionId)
        this.listedBySession.delete(sessionId)
        this.statesBySession.delete(sessionId)
        this.writeView(sessionId, null)
      } else if (listed.serverId === serverId) {
        homes.add(listed.homeServerId)
      }
    }
    for (const [sessionId, others] of this.listedRecords) {
      if (others.delete(serverId) && others.size === 0) this.listedRecords.delete(sessionId)
    }
    for (const [sessionId, home] of this.archivedHomes) {
      if (home === serverId) this.writeView(sessionId, null)
    }
    this.hostTurnsBook.forgetHost(serverId)
    for (const home of homes) void this.loadHost(home)
  }

  private homeOf(serverId: string, record: Pick<SessionRecord, 'organizationId' | 'publication'>): string {
    return sessionHomeId(serverId, record, this.hosts)
  }

  /** A Solus API record whose personal runner is connected: the machine lists it and keeps its state. */
  private runsOnConnectedPersonalHost(record: Pick<SessionRecord, 'runnerHostId'>): boolean {
    const runner = record.runnerHostId ? this.hosts.connectedRunnerFor(record.runnerHostId) : null
    return !!runner && !this.hosts.isCloudHost?.(runner)
  }

  /** Each home announces its own changes, so each is subscribed once. */
  private watchHost(serverId: string): void {
    if (this.watchedServerIds.has(serverId)) return
    this.watchedServerIds.add(serverId)
    const events = serverConnections.eventsFor(serverId)
    events.subscribe('session.forkCreated', ({ sessionId }) => void this.loadSession(serverId, sessionId))
    events.subscribe('session.providerChanged', ({ sessionId }) => void this.loadSession(serverId, sessionId))
    events.subscribe('session.stateChanged', ({ sessionId, state }) => this.applyState(serverId, sessionId, state))
    events.subscribe('session.viewChanged', ({ sessionId, view }) => this.applyView(serverId, sessionId, view))
    events.subscribe('session.titleChanged', ({ sessionId, title }) => {
      const listed = this.listedBySession.get(sessionId)
      if (listed && listed.title !== title) this.listedBySession.set(sessionId, { ...listed, title })
    })
    // A share gives or takes a place in the reader's list (docs/plans/shared-with-you.md §2).
    events.subscribe('share.changed', ({ resource }) => {
      if (resource.kind === 'session') void this.loadSession(serverId, resource.id)
    })
  }

  /** Whether `serverId` keeps this session's state: a machine's own state of
   *  an organization session is not its place in the list. */
  private isHomeOf(serverId: string, sessionId: string): boolean {
    const listed = this.listedBySession.get(sessionId)
    const home = listed?.homeServerId ?? this.archivedHomes.get(sessionId)
    return !home || home === serverId
  }

  private applyState(serverId: string, sessionId: string, state: SessionState | null): void {
    if (!this.isHomeOf(serverId, sessionId)) return
    this.writeState(sessionId, state)
  }

  /** This person's view changed. A session that came back to their list and
   *  is not listed here is read again. */
  private applyView(serverId: string, sessionId: string, view: SessionView | null): void {
    if (!this.isHomeOf(serverId, sessionId)) return
    this.writeView(sessionId, view, serverId)
    const listed = this.listedBySession.get(sessionId)
    if (view?.archivedAt != null) {
      if (listed) this.rememberFormerShare(listed)
      this.listedRecords.delete(sessionId)
      this.listedBySession.delete(sessionId)
    } else if (!this.listedBySession.has(sessionId)) void this.loadSession(serverId, sessionId)
  }

  private writeState(sessionId: string, state: SessionState | null | undefined): void {
    if (state?.settledAt != null) this.statesBySession.set(sessionId, keepEqual(state, this.statesBySession.get(sessionId) ?? state))
    else this.statesBySession.delete(sessionId)
  }

  private writeView(sessionId: string, view: SessionView | null | undefined, serverId?: string): void {
    if (view?.archivedAt == null) this.archivedHomes.delete(sessionId)
    else if (serverId) this.archivedHomes.set(sessionId, serverId)
    if (view && (view.settledAt != null || view.archivedAt !== null || view.snoozedUntil !== null)) this.viewsBySession.set(sessionId, keepEqual(view, this.viewsBySession.get(sessionId) ?? view))
    else this.viewsBySession.delete(sessionId)
  }

  /** Every session in this person's list. */
  listed(sessionId: string): ListedSession | undefined {
    return this.listedBySession.get(sessionId) ?? this.cloud.listed(sessionId)
  }


  /** What this client knew of a shared session, listed or not any more. */
  shareFacts(sessionId: string): FormerShare | undefined {
    const listed = this.listedBySession.get(sessionId)
    return listed?.share ? { title: listed.title, share: listed.share } : this.formerShares.get(sessionId)
  }

  /** The grant that was current when this person last opened the session. */
  openedGrantAt(sessionId: string): number | undefined {
    return this.openedShares.get(sessionId)
  }

  /** The person opened a session: a shared one stops showing as new. One
   *  that is not in the list is read from its home, so its tab's row knows
   *  whose it is. */
  markOpened(target: SessionListTarget): void {
    const { sessionId } = target
    if (!this.listedBySession.has(sessionId) && !this.formerShares.has(sessionId)) void this.loadSession(this.homeFor(target), sessionId)
    const grantedAt = this.listedBySession.get(sessionId)?.share?.grantedAt
    if (grantedAt == null || this.openedShares.get(sessionId) === grantedAt) return
    this.openedShares.delete(sessionId)
    this.openedShares.set(sessionId, grantedAt)
    saveOpenedShares(this.openedShares)
  }

  /** What each host that answered holds of this session's repository. */
  hostTurnsFor(sessionId: string): SessionHostTurns {
    return this.hostTurnsBook.forSession(sessionId)
  }

  /** The host that has the newest turn of a session, the cloud included; a tie goes to `preferServerId`. */
  newestHostFor(sessionId: string, preferServerId?: string | null): string | null {
    return this.hostTurnsFor(sessionId).newestServer(preferServerId, this.cloud.headFor(sessionId))
  }


  /** The cloud state of a session whose tab runs on `runServerId` (plan §10). */
  cloudStateFor(sessionId: string, runServerId: string, wasPromptRefused = false): SessionCloudState | null {
    return sessionCloudState({
      wasPromptRefused,
      runServerId,
      turns: this.hostTurnsFor(sessionId),
      cloud: this.cloud.headFor(sessionId),
      runningServerId: this.cloud.runningServerFor(sessionId),
    })
  }

  /** A host refused a prompt because the cloud refused its push, or it uses the newer copy now. */
  notePushRefused(serverId: string, sessionId: string, isRefused: boolean): void {
    if (this.hostTurnsBook.notePushRefused(serverId, sessionId, isRefused)) this.refreshListed(sessionId)
  }

  /** A host answered a session's info: keep its head and turn count. */
  noteSessionMeta(serverId: string, meta: Pick<SessionMeta, 'sessionId' | 'head' | 'syncedTurn'>): void {
    if (this.hostTurnsBook.noteMeta(serverId, meta)) this.refreshListed(meta.sessionId)
  }

  /** A turn of this session ended on `serverId`: that host has its newest turn now. */
  noteTurnSettled(serverId: string, sessionId: string): void {
    if (this.hostTurnsBook.noteTurnSettled(serverId, sessionId, this.cloud.factsFor(sessionId)?.syncedTurn)) this.refreshListed(sessionId)
  }

  private refreshListed(sessionId: string): void {
    if ((this.listedRecords.get(sessionId)?.size ?? 0) > 1) this.showListed(sessionId)
  }

  /** Every row: the records of the connected homes, then the sessions only the cloud lists. */
  get sessions(): ListedSession[] {
    return [...this.listedBySession.values(), ...this.cloud.listedRows()]
  }

  /** Local sessions, the selected organization's, and every session of a personal
   *  host (plans/031 rule 1), including cached homes. */
  sessionsInOrganization(organizationId: string | null): ListedSession[] {
    const cloudHostIds = hostCatalog.cloudHostIds()
    return this.sessions.filter((session) => visibleInWindow(session.organizationId, organizationId, usesWindowFilter(session.homeServerId, cloudHostIds)))
  }

  /** This person's snoozes, for the clock that wakes their rows. */
  get views(): SessionView[] {
    return [...this.viewsBySession.values()]
  }

  /** A shared session leaves the sidebar only when this person completes it. */
  isCompletedShare(sessionId: string): boolean {
    return !!this.listedBySession.get(sessionId)?.share && this.viewsBySession.get(sessionId)?.settledAt != null
  }

  /** Where one session is in this person's list. Null for an active session. */
  stateFor(sessionId: string): SessionListState | null {
    const state = this.statesBySession.get(sessionId)
    const view = this.viewsBySession.get(sessionId)
    return state || view ? { ...NO_STATE, ...state, ...view, ...settleFor(state, view) } : null
  }

  /** The home that keeps one session's list state. */
  homeFor(target: SessionListTarget): string {
    return this.listedBySession.get(target.sessionId)?.homeServerId
      ?? this.archivedHomes.get(target.sessionId)
      ?? sessionHomeId(target.serverId, target, this.hosts)
  }

  /** Settle a session in this person's list, or make a settled one active
   *  again. The list changes at once; a refusal from the home puts the
   *  previous state back. */
  async setSettled(target: SessionListTarget, isSettled: boolean): Promise<void> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const previousState = this.statesBySession.get(target.sessionId)
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, { ...(previousView ?? EMPTY_SESSION_VIEW), settledAt: isSettled ? Date.now() : null })
    if (!isSettled) this.writeState(target.sessionId, null)
    try {
      const { state, view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, { settled: isSettled })
      // Only an editor's unsettle ends the shared settle; the answer says when it did.
      this.writeState(target.sessionId, state ?? this.statesBySession.get(target.sessionId) ?? previousState)
      if (view) this.applyView(serverId, target.sessionId, view)
    } catch (error) {
      this.writeState(target.sessionId, previousState)
      this.writeView(target.sessionId, previousView)
      throw error
    }
  }

  /** Snooze a session in this person's list until a wake time; null wakes it now. */
  async snooze(target: SessionListTarget, until: number | null, note = ''): Promise<void> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const { view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, { snoozedUntil: until, snoozeNote: note })
    if (view) this.applyView(serverId, target.sessionId, view)
  }

  /** Take a session out of this person's list, or return it. It leaves the
   *  list at once, and comes back when the home refuses. */
  async setArchived(target: SessionListTarget, isArchived: boolean): Promise<void> {
    const serverId = this.homeFor(target)
    this.watchHost(serverId)
    const previousView = this.viewsBySession.get(target.sessionId)
    this.writeView(target.sessionId, { ...(previousView ?? EMPTY_SESSION_VIEW), archivedAt: isArchived ? Date.now() : null }, serverId)
    const listed = isArchived ? this.listedBySession.get(target.sessionId) : undefined
    const homes = this.listedRecords.get(target.sessionId)
    if (listed) {
      this.rememberFormerShare(listed)
      this.listedRecords.delete(target.sessionId)
      this.listedBySession.delete(target.sessionId)
    }
    try {
      const { view } = await serverConnections.apiFor(serverId).sessionUpdate(target.sessionId, { archived: isArchived })
      this.writeView(target.sessionId, view, serverId)
      if (!isArchived && !this.listedBySession.has(target.sessionId)) void this.loadSession(serverId, target.sessionId)
    } catch (error) {
      this.writeView(target.sessionId, previousView, serverId)
      if (listed && !this.listedBySession.has(target.sessionId)) {
        this.listedBySession.set(target.sessionId, listed)
        if (homes) this.listedRecords.set(target.sessionId, homes)
      }
      throw error
    }
  }
}

export const sessionListStore = new SessionListStore()
