import type { HostApi } from './host-api'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import { SESSION_HISTORY_CACHE_WAIT_MS, sessionHistoryCache, type CachedHistorySource, type HostHistoryCache } from './session-history-cache'

/** User turns a restored or opened conversation reads first. Few enough that
 *  first paint does not depend on how long the session has run. */
export const INITIAL_HISTORY_TURNS = 10
/** User turns each scroll back to older history reads. */
export const OLDER_HISTORY_TURNS = 20
/** Screens of loaded history still above the reader when the next older page
 *  starts to load. A page then arrives before the reader reaches the top, and
 *  their scroll does not stop there to wait for it. */
export const HISTORY_PREFETCH_SCREENS = 3

type HistoryApi = Pick<HostApi, 'loadSessionPage'>

type CachedHistory = CachedHistorySource

function sameHistoryManifest(left: SessionHistoryPage, right: SessionHistoryPage): boolean {
  const before = left.historyBlocks
  const after = right.historyBlocks
  if (!before || !after || before.length !== after.length || left.before !== right.before) return false
  if (left.turnDiffs !== right.turnDiffs && JSON.stringify(left.turnDiffs) !== JSON.stringify(right.turnDiffs)) return false
  return before.every((block, index) => block.hash === after[index]?.hash && block.count === after[index]?.count)
}

/** The host confirmed the same rows, older boundary and turn diffs. */
export function sameHistoryPage(left: SessionHistoryPage, right: SessionHistoryPage): boolean {
  return left === right || (left.messages.length === right.messages.length && sameHistoryManifest(left, right))
}

interface HistoryResumeOptions {
  cachedTurnLimit?(page: SessionHistoryPage): number
  /** The connection-scoped answer of an `openSession` request: the description, and the watch the host joined. */
  onOpened?(opened: Pick<SessionHistoryPage, 'openingDescription' | 'resumedWatch'>): void
}

async function readTimedCache(
  readCache: () => Promise<SessionHistoryPage | null>,
  cacheWaitMs: number,
): Promise<SessionHistoryPage | null> {
  let deadline: ReturnType<typeof setTimeout> | undefined
  const cached = await Promise.race([
    readCache().catch(() => null),
    new Promise<null>(resolve => { deadline = setTimeout(() => resolve(null), cacheWaitMs) }),
  ])
  clearTimeout(deadline)
  return cached
}

function blockOffsets(cached: SessionHistoryPage | null): Map<string, { start: number; count: number }> {
  const offsets = new Map<string, { start: number; count: number }>()
  if (!cached?.historyBlocks?.length) return offsets
  let savedRows = 0
  for (const block of cached.historyBlocks) {
    offsets.set(block.hash, { start: savedRows, count: block.count })
    savedRows += block.count
  }
  if (savedRows !== cached.messages.length) offsets.clear()
  return offsets
}

export async function loadSessionHistoryPage(
  api: HistoryApi, request: SessionHistoryPageRequest, readCache?: CachedHistory, cacheWaitMs = 0,
  options?: HistoryResumeOptions,
): Promise<SessionHistoryPage> {
  // The opening facts belong to this connection: they never stay on the page.
  const read = async (pageRequest: SessionHistoryPageRequest): Promise<SessionHistoryPage> => {
    const answer = await api.loadSessionPage(pageRequest)
    if (!pageRequest.openSession) return answer
    const { resumedWatch, openingDescription, ...page } = answer
    options?.onOpened?.({ resumedWatch, openingDescription })
    return page
  }
  if (!readCache) return read(request)
  // An in-memory page skips async cache lookup completely and sends the host
  // request on the same tick. An async disk read is bounded so it cannot stall the network.
  const cached = 'messages' in readCache ? readCache : await readTimedCache(readCache, cacheWaitMs)
  const offsets = blockOffsets(cached)
  const window = cached && options?.cachedTurnLimit ? { ...request, turnLimit: options.cachedTurnLimit(cached) } : request
  const page = await read({ ...window, knownHistoryBlocks: [...offsets.keys()].slice(0, 128) })
  if (cached && (offsets.size > 0 || cached.messages.length === 0) && !page.messages.length &&
      page.historyBlocks?.every(block => block.reused) && sameHistoryManifest(cached, page)) {
    return page.historyRevision && page.historyRevision !== cached.historyRevision ? { ...cached, historyRevision: page.historyRevision } : cached
  }
  return restoreHistoryBlocks(page, cached, offsets) ?? read(window)
}

/** A missing or invalid block means the host must send the complete page. */
function restoreHistoryBlocks(
  page: SessionHistoryPage,
  cached: SessionHistoryPage | null,
  offsets: ReadonlyMap<string, { start: number; count: number }>,
): SessionHistoryPage | null {
  if (!page.historyBlocks?.some(block => block.reused)) return page
  const messages: SessionHistoryPage['messages'] = []
  let offset = 0
  for (const block of page.historyBlocks) {
    const saved = block.reused ? offsets.get(block.hash) : undefined
    if (block.reused && (!cached || !saved || saved.count !== block.count)) return null
    const source = saved && cached ? cached.messages : page.messages
    const start = saved?.start ?? offset
    if (start + block.count > source.length) return null
    for (let index = start; index < start + block.count; index++) messages.push(source[index]!)
    if (!block.reused) offset += block.count
  }
  if (offset !== page.messages.length) return null
  return { ...page, messages, historyBlocks: page.historyBlocks.map(({ hash, count }) => ({ hash, count })) }
}

interface PrefetchedHistory {
  key: string
  expiresAt: number
  /** False once the session moved on from what the page shows: the read is then not used. */
  isCurrent?: () => boolean
  result: Promise<SessionHistoryPage>
  page?: SessionHistoryPage
}

// Bounded early reads per connection: the startup tab's, or recent rows the
// reader hovered/pressed. Consume once per key; never reuse across reconnects.
const MAX_PREFETCHED_PER_HOST = 8

function historyKey(request: SessionHistoryPageRequest, scope: string | undefined): string {
  return JSON.stringify([scope, request.sessionId, request.projectPath, request.provider,
    request.turnLimit, request.before, request.throughEntryId, request.find, !!request.deferArtifactHtml, !!request.replyLayout, !!request.promptFiles, !!request.turnItems])
}

function servesRequest(entry: PrefetchedHistory | undefined, key: string): entry is PrefetchedHistory {
  return entry?.key === key && entry.expiresAt > Date.now() && (entry.isCurrent?.() ?? true)
}

export interface SessionHistoryPrefetchOptions {
  /** How long the page may serve an open. A read the reader may never open
   *  lives shorter, so an open does not show an old page. */
  maxAgeMs?: number
  scope?: string
  /** Whether the page still shows the session as it is. A page read while a
   *  run works stays whole only while that run goes on, because the watch at
   *  the open replays that run; another run makes the page stale. */
  isCurrent?: () => boolean
}

export interface SessionHistoryOpenOptions {
  scope?: string
  resume?: HistoryResumeOptions
}

/**
 * Reads session history pages through one device cache, and keeps the early
 * reads of each host (the startup tab's, or rows the reader hovered or
 * pressed) until an open consumes them. A read with no `serverId` skips the
 * device cache.
 */
export class SessionHistoryReader {
  private readonly prefetched = new WeakMap<HistoryApi, Map<string, PrefetchedHistory>>()

  constructor(
    readonly cache: HostHistoryCache,
    private readonly cacheWaitMs = SESSION_HISTORY_CACHE_WAIT_MS,
  ) {}

  /** Read a page now, resuming from the cached copy's blocks, and cache the answer. */
  async open(
    api: HistoryApi,
    serverId: string | undefined,
    request: SessionHistoryPageRequest,
    options?: SessionHistoryOpenOptions,
  ): Promise<SessionHistoryPage> {
    const cached = serverId ? this.cache.cacheSource(serverId, request) : undefined
    const page = await loadSessionHistoryPage(api, request, cached, this.cacheWaitMs, options?.resume)
    if (serverId) this.cache.write(serverId, request, page)
    return page
  }

  /** Start a read that a later open of the same request consumes. */
  prefetch(
    api: HistoryApi,
    serverId: string | undefined,
    request: SessionHistoryPageRequest,
    options?: SessionHistoryPrefetchOptions,
  ): Promise<SessionHistoryPage> {
    const key = historyKey(request, options?.scope)
    const map = this.hostPrefetches(api)
    const existing = map.get(key)
    if (servesRequest(existing, key)) return existing.result
    const result = this.open(api, serverId, request)
    const entry: PrefetchedHistory = { key, expiresAt: Date.now() + (options?.maxAgeMs ?? 30_000), isCurrent: options?.isCurrent, result }
    map.delete(key)
    map.set(key, entry)
    while (map.size > MAX_PREFETCHED_PER_HOST) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
    void result.then((page) => { entry.page = page }).catch(() => {
      if (map.get(key) === entry) map.delete(key)
    })
    return result
  }

  /** Take the prefetched read of this request, once; else read it now. */
  consumeOrLoad(
    api: HistoryApi,
    serverId: string | undefined,
    request: SessionHistoryPageRequest,
    options?: SessionHistoryOpenOptions,
  ): Promise<SessionHistoryPage> {
    const key = historyKey(request, options?.scope)
    const map = this.prefetched.get(api)
    const prefetched = map?.get(key)
    map?.delete(key)
    return servesRequest(prefetched, key) ? prefetched.result : this.open(api, serverId, request, options)
  }

  /** The prefetched page if it already arrived, so the first render can use it. */
  peekPrefetched(api: HistoryApi, request: SessionHistoryPageRequest, scope?: string): SessionHistoryPage | undefined {
    const key = historyKey(request, scope)
    const entry = this.prefetched.get(api)?.get(key)
    return servesRequest(entry, key) ? entry.page : undefined
  }

  /** Whether a matching prefetched read is in flight or settled for this host. */
  hasPrefetched(api: HistoryApi, request: SessionHistoryPageRequest, scope?: string): boolean {
    const key = historyKey(request, scope)
    return servesRequest(this.prefetched.get(api)?.get(key), key)
  }

  private hostPrefetches(api: HistoryApi): Map<string, PrefetchedHistory> {
    let map = this.prefetched.get(api)
    if (!map) {
      map = new Map()
      this.prefetched.set(api, map)
    }
    return map
  }
}

export const sessionHistoryReader = new SessionHistoryReader(sessionHistoryCache, SESSION_HISTORY_CACHE_WAIT_MS)
