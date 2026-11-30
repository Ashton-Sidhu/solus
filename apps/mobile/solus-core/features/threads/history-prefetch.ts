import { INITIAL_HISTORY_TURNS, loadSessionHistoryPage } from '@solus/client-core/session-history-page'
import { SessionHistoryWarmer } from '@solus/client-core/session-history-warmer'
import { sessionFeedHistoryOptions } from '@solus/contracts/session-feed-item'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { SessionRecord } from '@solus/contracts/types'
import type { HostConnection } from '../hosts/host-connections'
import type { MobileSessionCache } from './session-cache'

/** The rows of a host's list whose first pages are read together. The next batch starts when every read of a batch has ended. */
const PREFETCH_BATCH = 8
/** The device cache keeps 256 records and 32 MB for each host, for every kind of copy, and
 *  removes the oldest writes first (`OFFLINE_CACHE_LIMITS`). A warm writes the top rows
 *  first, so it stops at half of each limit: its later pages never push out the top pages. */
const PREFETCH_MAX_ROWS = 128
const PREFETCH_MAX_CHARACTERS = 16 * 1024 * 1024
/** A session this large opens on a page of fewer turns (`ConversationController`), so it is not read ahead. */
export const LARGE_SESSION_BYTES = 16 * 1024 * 1024
/** How long a read ahead waits for the saved page, to send the blocks it holds. */
const SAVED_PAGE_WAIT_MS = 50

type RecordSource = Pick<SessionRecord, 'sessionId' | 'projectPath' | 'cwd' | 'provider'>
type WarmRow = RecordSource & Pick<SessionRecord, 'size' | 'lastActivityAt'>

/**
 * The first page that the open of a saved session reads, without its open
 * fields: the same source, window, and options. So the answer the host keeps
 * and the page this device saves are the ones the open asks for.
 */
export function openingHistoryRequest(record: RecordSource): SessionHistoryPageRequest {
  return {
    sessionId: record.sessionId,
    projectPath: record.projectPath || record.cwd || undefined,
    provider: record.provider,
    turnLimit: INITIAL_HISTORY_TURNS,
    ...sessionFeedHistoryOptions,
  }
}

export interface HistoryPrefetchDeps {
  cache: MobileSessionCache
  connection(hostId: string): HostConnection | null
  /** False while the app is in the background. */
  inForeground(): boolean
}

/**
 * Reads the first history page of a session before it opens and saves it, so
 * that the open paints from the device and confirms with a small answer. A
 * press on a row reads that session; a host's list read warms its top rows
 * through `warmer`, top down, in batches. Each read goes on a ready connection
 * while the app is in front. A read whose account scope or connection changed
 * is not kept, and a scope change, a new connection, or the background stops
 * the batches of a warm that did not start, and so does the cache budget.
 */
export class HistoryPrefetch {
  readonly warmer: SessionHistoryWarmer<WarmRow>

  constructor(private readonly deps: HistoryPrefetchDeps) {
    this.warmer = new SessionHistoryWarmer<WarmRow>({
      begin: (hostId) => {
        const connection = this.deps.connection(hostId)
        if (!connection || !this.ready(connection)) return null
        const scope = this.deps.cache.scope()
        const generation = connection.state.sessionGeneration
        return () => this.deps.cache.scope() === scope && this.deps.connection(hostId) === connection &&
          connection.state.sessionGeneration === generation && this.ready(connection)
      },
      readKeys: (hostId) => this.deps.cache.forHost(hostId).readKeys(),
      savedAt: (hostId, record) => this.deps.cache.forHost(hostId).historySavedAt(record.sessionId),
      read: (hostId, record) => this.prefetch(hostId, record) ?? Promise.resolve(null),
    }, { maxSessions: PREFETCH_MAX_ROWS, concurrency: PREFETCH_BATCH, maxCharacters: PREFETCH_MAX_CHARACTERS })
  }

  /** Starts the read of one session; an open of the session takes this read. Null when it does not start. */
  prefetch(hostId: string, record: RecordSource & Pick<SessionRecord, 'size'>): Promise<SessionHistoryPage | null> | null {
    const connection = this.deps.connection(hostId)
    if (!connection || !this.ready(connection) || (record.size ?? 0) >= LARGE_SESSION_BYTES) return null
    const generation = connection.state.sessionGeneration
    const request = openingHistoryRequest(record)
    return this.deps.cache.forHost(hostId).prefetchHistory(record.sessionId,
      saved => loadSessionHistoryPage(connection.api, request, saved, SAVED_PAGE_WAIT_MS),
      () => this.deps.connection(hostId) === connection && connection.state.sessionGeneration === generation)
  }

  private ready(connection: HostConnection): boolean {
    return connection.state.readiness === 'ready' && this.deps.inForeground()
  }
}
