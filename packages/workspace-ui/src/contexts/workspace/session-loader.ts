import { COLD_HISTORY_TURNS, INITIAL_HISTORY_TURNS, sameHistoryPage, sessionHistoryReader } from '@solus/client-core/session-history-page'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import { prioritizeWarmRecords, SessionHistoryWarmer } from '@solus/client-core/session-history-warmer'
import { readSessionCloudPage } from '@solus/client-core/session-cloud-read'
import { sessionLoadPageRequest, type SessionLoadTarget } from '@solus/client-core/session-loader'
import { serverConnections } from '@solus/client-core/server-connections'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { Message, Session, SessionRecord } from '@solus/contracts/types'
import { isSolusApiId } from '@solus/contracts/uplink'
import { hosts } from '../hosts/hosts.svelte'
import { findOpenTabForSession } from '../../lib/sessionUtils'
import { canReusePaintedPage, reconcilePaintedMessages, seedCachedSessionTranscript, type SeededHistoryBox } from './session-open-cache'
import { loadSessionTranscript, loadTranscriptAutomations } from './session-transcript'
import { startupTranscript } from './startup-transcript'
import type { ListedSession } from './session-list.store.svelte'
import type { WorkspaceContext } from './workspace.context.svelte'

const LARGE_SESSION_BYTES = 16 * 1024 * 1024
const DEFAULT_HYDRATE_LIMIT = 36
const WARM_MAX_SESSIONS = 64
const WARM_CONCURRENCY = 4
const WARM_MAX_CHARACTERS = 24 * 1024 * 1024
const FULL_PAGE_DELAY_MS = 1500

export interface SessionPrefetchLife {
  readonly maxAgeMs: number
  readonly isCurrent?: () => boolean
}

export interface SessionLoadRequestOptions {
  readonly allowCold?: boolean
  readonly openSession?: boolean
  readonly turnLimit?: number
}

export interface SessionPageFetch {
  readonly request: SessionHistoryPageRequest
  readonly page: Promise<SessionHistoryPage>
}

export interface SessionPageFetchOptions extends SessionLoadRequestOptions {
  readonly onOpened?: (opened: Pick<SessionHistoryPage, 'openingDescription' | 'resumedWatch'>) => void
}

export interface SeedSessionHistoryOptions {
  readonly tabId: string
  readonly target: SessionLoadTarget
  readonly request: SessionHistoryPageRequest
  readonly displayCwd: string
  readonly targetSession: Session
  readonly requireLoadingHistory?: boolean
  readonly applyMessages?: (session: Session, messages: Message[]) => void
  readonly onApplied?: (session: Session, cached: SessionHistoryPage) => void
}

export interface ApplySessionHistoryOptions {
  readonly tabId: string
  readonly target: SessionLoadTarget
  readonly request: SessionHistoryPageRequest
  readonly displayCwd: string
  readonly loadedPage: SessionHistoryPage
  readonly seeded: SeededHistoryBox
  readonly isCurrent: () => boolean
  readonly applyMessages?: (session: Session, messages: Message[]) => void
  readonly onApplied?: (session: Session, page: SessionHistoryPage) => void
}

export interface SessionLoadHistoryOptions {
  readonly tabId: string
  readonly target: SessionLoadTarget
  readonly displayCwd: string
  readonly allowCold?: boolean
  readonly allowCachedSeed?: boolean
  readonly openSession?: boolean
  readonly requireLoadingHistory?: boolean
  readonly isCurrent: () => boolean
  readonly beforeApply?: (loadedPage: SessionHistoryPage) => Promise<void> | void
  readonly applyMessages?: (session: Session, messages: Message[]) => void
  readonly onOpened?: (opened: Pick<SessionHistoryPage, 'openingDescription' | 'resumedWatch'>) => void
  readonly onSeeded?: (session: Session, cached: SessionHistoryPage) => void
  readonly onPageLoaded?: (page: SessionHistoryPage) => void
  readonly onApplied?: (session: Session, page: SessionHistoryPage) => void
}

export interface SessionLoadHistoryResult {
  readonly request: SessionHistoryPageRequest
  readonly page: SessionHistoryPage
  readonly seededPage: SessionHistoryPage | null
  readonly reusedPaintedPage: boolean
  readonly planIds: string[]
  readonly endsInRefusedLogin: boolean
}

export function sessionRecordTarget(serverId: string, record: SessionRecord): SessionLoadTarget {
  return {
    sessionId: record.sessionId,
    serverId,
    source: 'host',
    provider: record.provider,
    projectPath: record.projectPath || record.cwd || undefined,
    lastActivityAt: record.lastActivityAt,
    size: record.size,
    state: record.state,
    view: record.view,
  }
}

export function listedSessionTarget(listed: ListedSession): SessionLoadTarget | null {
  if (listed.cloudOnly || listed.runnerOffline) {
    const apiServerId = listed.homeServerId ?? (isSolusApiId(listed.serverId) ? listed.serverId : null)
    if (!apiServerId || !isSolusApiId(apiServerId)) return null
    return {
      sessionId: listed.sessionId,
      serverId: apiServerId,
      source: 'cloud',
      provider: listed.opensWith.provider ?? 'claude-code',
      lastActivityAt: listed.lastActivityAt,
    }
  }
  if (!listed.serverId || !hosts.hasExecution(listed.serverId)) return null
  return {
    sessionId: listed.sessionId,
    serverId: listed.serverId,
    source: 'host',
    provider: listed.opensWith.provider ?? 'claude-code',
    projectPath: listed.opensWith.projectPath || listed.opensWith.cwd || undefined,
    lastActivityAt: listed.lastActivityAt,
  }
}

interface WarmableTarget extends SessionLoadTarget {
  lastActivityAt: number
}

function asWarmableTargets(targets: readonly SessionLoadTarget[]): WarmableTarget[] {
  return targets.map((target) => ({ ...target, lastActivityAt: target.lastActivityAt ?? 0 }))
}

function groupByServer(targets: readonly SessionLoadTarget[]): Map<string, SessionLoadTarget[]> {
  const byServer = new Map<string, SessionLoadTarget[]>()
  for (const target of targets) {
    if (!target.serverId) continue
    const bucket = byServer.get(target.serverId)
    if (bucket) bucket.push(target)
    else byServer.set(target.serverId, [target])
  }
  return byServer
}

function planIdsOf(messages: readonly Message[]): string[] {
  const ids: string[] = []
  for (const message of messages) {
    if (message.planId) ids.push(message.planId)
  }
  return ids
}

export class SessionLoader {
  private readonly warmer: SessionHistoryWarmer<WarmableTarget>

  constructor(private readonly workspace: WorkspaceContext) {
    this.warmer = new SessionHistoryWarmer<WarmableTarget>({
      begin: (serverId) => this.isWarmable(serverId)
        ? () => this.isWarmable(serverId) && globalThis.document?.visibilityState !== 'hidden'
        : null,
      waitUntilReady: () => startupTranscript.afterPaint(),
      readKeys: (serverId) => sessionHistoryReader.cache.readKeys(serverId),
      savedAt: (serverId, target) => sessionHistoryReader.cache.savedAt(serverId, this.requestFor(target, { turnLimit: INITIAL_HISTORY_TURNS })),
      skips: (serverId, target) => (target.size ?? 0) >= LARGE_SESSION_BYTES
        || !!findOpenTabForSession(
          target.sessionId,
          this.workspace.tabs,
          this.workspace.sessions.byId,
          this.workspace.tabOrder,
          undefined,
          target.source === 'host' ? serverId : undefined,
        ),
      read: (_serverId, target) => this.fetchPage(target, { turnLimit: INITIAL_HISTORY_TURNS }).page,
    }, { maxSessions: WARM_MAX_SESSIONS, concurrency: WARM_CONCURRENCY, maxCharacters: WARM_MAX_CHARACTERS })
  }

  private isWarmable(serverId: string): boolean {
    if (!serverId) return false
    const ready = serverConnections.readinessFor(serverId).readiness === 'ready'
    return ready && (hosts.hasExecution(serverId) || isSolusApiId(serverId))
  }

  private hasFullPage(serverId: string, fullRequest: SessionHistoryPageRequest): boolean {
    if (!serverId) return false
    const api = serverConnections.apiFor(serverId)
    return sessionHistoryReader.hasPrefetched(api, fullRequest)
      || sessionHistoryCache.savedAt(serverId, fullRequest) !== undefined
  }

  requestFor(target: SessionLoadTarget, options?: SessionLoadRequestOptions): SessionHistoryPageRequest {
    return sessionLoadPageRequest(
      target,
      (fullRequest) => this.hasFullPage(target.serverId, fullRequest),
      {
        allowCold: options?.allowCold,
        turnLimit: options?.turnLimit,
        openSession: options?.openSession,
        replyLayout: target.source === 'host',
      },
    )
  }

  prefetch(target: SessionLoadTarget, life: SessionPrefetchLife = { maxAgeMs: 30_000 }): void {
    const { serverId } = target
    if (!serverId) return
    if (target.source === 'host' && !hosts.hasExecution(serverId)) return
    if (target.source === 'cloud' && !isSolusApiId(serverId)) return
    const request = this.requestFor(target, { allowCold: true })
    if (findOpenTabForSession(
      target.sessionId,
      this.workspace.tabs,
      this.workspace.sessions.byId,
      this.workspace.tabOrder,
      target.source === 'host' ? request.provider : undefined,
      target.source === 'host' ? serverId : undefined,
    )) return
    const api = serverConnections.apiFor(serverId)
    const prefetched = sessionHistoryReader.prefetch(api, serverId, request, {
      maxAgeMs: life.maxAgeMs,
      isCurrent: life.isCurrent,
    })
    if (target.source === 'host') {
      void prefetched
        .then((page) => loadTranscriptAutomations(this.workspace, page.messages, serverId))
        .catch(() => null)
    } else {
      void prefetched.catch(() => null)
    }
  }

  keepFullPage(target: SessionLoadTarget, isWanted: () => boolean): void {
    if (target.source !== 'host' || (target.size ?? 0) >= LARGE_SESSION_BYTES) return
    setTimeout(() => {
      if (!isWanted() || !this.isWarmable(target.serverId)) return
      if (this.hasFullPage(target.serverId, this.requestFor(target, { turnLimit: INITIAL_HISTORY_TURNS }))) return
      void this.fetchPage(target, { turnLimit: INITIAL_HISTORY_TURNS }).page.catch(() => null)
    }, FULL_PAGE_DELAY_MS)
  }

  fetchPage(target: SessionLoadTarget, options?: SessionPageFetchOptions): SessionPageFetch {
    const request = this.requestFor(target, options)
    const api = serverConnections.apiFor(target.serverId)
    if (target.source === 'cloud') {
      const page = readSessionCloudPage(
        api,
        { sessionId: target.sessionId, provider: target.provider, turnLimit: request.turnLimit },
        { reader: sessionHistoryReader, serverId: target.serverId },
      )
      return { request, page }
    }
    const page = request.openSession
      ? sessionHistoryReader.open(api, target.serverId, request, options?.onOpened ? { resume: { onOpened: options.onOpened } } : undefined)
      : sessionHistoryReader.consumeOrLoad(api, target.serverId, request)
    return { request, page }
  }

  seedCached(options: SeedSessionHistoryOptions): SeededHistoryBox {
    return seedCachedSessionTranscript({
      workspace: this.workspace,
      tabId: options.tabId,
      serverId: options.target.serverId,
      request: { ...options.request, projectPath: options.request.projectPath ?? options.displayCwd },
      displayCwd: options.displayCwd,
      targetSession: options.targetSession,
      prefetch: options.target.source === 'host'
        ? sessionHistoryReader.pendingPrefetch(serverConnections.apiFor(options.target.serverId), options.request)
        : undefined,
      requireLoadingHistory: options.requireLoadingHistory,
      applyMessages: options.applyMessages ?? ((session, messages) => { session.messages.splice(0, session.messages.length, ...messages) }),
      onApplied: options.onApplied,
    })
  }

  async applyLoadedPage(options: ApplySessionHistoryOptions): Promise<SessionLoadHistoryResult | null> {
    const { tabId, target, request, displayCwd, loadedPage, seeded, isCurrent, applyMessages, onApplied } = options
    if (!isCurrent()) return null
    const pageTurn = loadedPage.runningTurnStartedAt
    const alreadyPaintedSame = canReusePaintedPage(seeded.page, loadedPage, pageTurn)
    const session = this.workspace.sessionFor(tabId)
    if (!session || !isCurrent()) return null
    if (alreadyPaintedSame) {
      session.loadingHistory = false
      onApplied?.(session, loadedPage)
      return {
        request,
        page: loadedPage,
        seededPage: seeded.page,
        reusedPaintedPage: true,
        planIds: planIdsOf(session.messages),
        endsInRefusedLogin: false,
      }
    }
    const transcript = await loadSessionTranscript(this.workspace, {
      sessionId: target.sessionId,
      loadPath: request.projectPath ?? displayCwd,
      displayCwd,
      provider: target.provider,
      ctx: this.workspace.ctxFor(tabId),
      turnLimit: request.turnLimit,
      history: Promise.resolve(loadedPage),
      serverId: target.serverId,
      shouldApply: isCurrent,
    })
    const active = this.workspace.sessionFor(tabId)
    if (!active || active !== session || !isCurrent()) return null
    const sameSourcePage = !!seeded.page && pageTurn === undefined && sameHistoryPage(seeded.page, loadedPage)
    const changed = seeded.page
      ? reconcilePaintedMessages(active.messages, transcript.messages, sameSourcePage)
      : (applyMessages
          ? (applyMessages(active, transcript.messages), true)
          : (active.messages.splice(0, active.messages.length, ...transcript.messages), true))
    if (changed) this.workspace.eventReducer.rebuildAgentConversations(active)
    active.progress = transcript.progress
    active.historyTruncated = transcript.truncated
    active.historyCursor = transcript.before
    active.historyPendingMessages = transcript.pendingMessages
    active.loadingHistory = false
    onApplied?.(active, loadedPage)
    return {
      request,
      page: loadedPage,
      seededPage: seeded.page,
      reusedPaintedPage: false,
      planIds: transcript.planIds,
      endsInRefusedLogin: !!transcript.endsInRefusedLogin,
    }
  }

  async load(options: SessionLoadHistoryOptions): Promise<SessionLoadHistoryResult | null> {
    const { tabId, target, displayCwd, allowCold, allowCachedSeed = true, openSession, requireLoadingHistory, isCurrent } = options
    const { request, page } = this.fetchPage(target, { allowCold, openSession, onOpened: options.onOpened })
    page.catch(() => {})
    const session = this.workspace.sessionFor(tabId)
    const seeded: SeededHistoryBox = allowCachedSeed && session
      ? this.seedCached({
          tabId,
          target,
          request,
          displayCwd,
          targetSession: session,
          requireLoadingHistory,
          applyMessages: options.applyMessages,
          onApplied: options.onSeeded,
        })
      : { page: null }
    const loadedPage = await page
    if (!isCurrent()) return null
    options.onPageLoaded?.(loadedPage)
    if (options.beforeApply) {
      await options.beforeApply(loadedPage)
      if (!isCurrent()) return null
    }
    return this.applyLoadedPage({
      tabId,
      target,
      request,
      displayCwd,
      loadedPage,
      seeded,
      isCurrent,
      applyMessages: options.applyMessages,
      onApplied: options.onApplied,
    })
  }

  async hydrateMemory(targets: readonly SessionLoadTarget[], limit = DEFAULT_HYDRATE_LIMIT): Promise<void> {
    if (!targets.length) return
    await startupTranscript.afterPaint()
    const byServer = groupByServer(targets)
    await Promise.all([...byServer.entries()].map(async ([serverId, entries]) => {
      const prioritized = prioritizeWarmRecords(asWarmableTargets(entries))
        .filter((target) => (target.size ?? 0) < LARGE_SESSION_BYTES)
        .slice(0, limit)
      const requests: SessionHistoryPageRequest[] = []
      for (const target of prioritized) {
        requests.push(this.requestFor(target, { turnLimit: INITIAL_HISTORY_TURNS }))
        requests.push(this.requestFor(target, { turnLimit: COLD_HISTORY_TURNS }))
      }
      await sessionHistoryCache.hydrateMemory(
        serverId,
        requests,
        limit,
        () => globalThis.document?.visibilityState !== 'hidden',
      )
    }))
  }

  async warm(targets: readonly SessionLoadTarget[]): Promise<void> {
    if (!targets.length) return
    const byServer = groupByServer(targets)
    await Promise.all([...byServer.entries()].map(([serverId, entries]) =>
      this.warmer.warm(serverId, prioritizeWarmRecords(asWarmableTargets(entries))),
    ))
  }

  cancel(serverId: string): void {
    this.warmer.cancel(serverId)
  }

  stop(): void {
    this.warmer.stop()
  }
}
