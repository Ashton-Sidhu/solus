import { INITIAL_HISTORY_TURNS, loadSessionHistoryPage } from '@solus/client-core/session-history-page'
import { sessionLoadPageRequest } from '@solus/client-core/session-loader'
import { SessionHistoryWarmer } from '@solus/client-core/session-history-warmer'
import { sessionFeedHistoryOptions } from '@solus/contracts/session-feed-item'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { SessionRecord } from '@solus/contracts/types'
import type { HostConnection } from '../hosts/host-connections'
import type { MobileSessionCache } from './session-cache'

const PREFETCH_BATCH = 8
const PREFETCH_MAX_ROWS = 128
const PREFETCH_MAX_CHARACTERS = 16 * 1024 * 1024
export const LARGE_SESSION_BYTES = 16 * 1024 * 1024
const SAVED_PAGE_WAIT_MS = 15

type RecordSource = Pick<SessionRecord, 'sessionId' | 'projectPath' | 'cwd' | 'provider'>
type WarmRow = RecordSource & Pick<SessionRecord, 'size' | 'lastActivityAt'>

export function openingHistoryRequest(record: RecordSource, turnLimit = INITIAL_HISTORY_TURNS): SessionHistoryPageRequest {
  return sessionLoadPageRequest(
    {
      sessionId: record.sessionId,
      serverId: '',
      source: 'host',
      provider: record.provider,
      projectPath: record.projectPath || record.cwd || undefined,
    },
    () => true,
    { turnLimit, ...sessionFeedHistoryOptions },
  )
}

export interface HistoryPrefetchDeps {
  cache: MobileSessionCache
  connection(hostId: string): HostConnection | null
  inForeground(): boolean
}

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
      characters: (page) => this.deps.cache.pageBytes(page),
    }, { maxSessions: PREFETCH_MAX_ROWS, concurrency: PREFETCH_BATCH, maxCharacters: PREFETCH_MAX_CHARACTERS })
  }

  prefetch(hostId: string, record: RecordSource & Pick<SessionRecord, 'size'>, turnLimit = INITIAL_HISTORY_TURNS): Promise<SessionHistoryPage | null> | null {
    const connection = this.deps.connection(hostId)
    if (!connection || !this.ready(connection) || (record.size ?? 0) >= LARGE_SESSION_BYTES) return null
    const generation = connection.state.sessionGeneration
    const request = openingHistoryRequest(record, turnLimit)
    return this.deps.cache.forHost(hostId).prefetchHistory(record.sessionId,
      saved => loadSessionHistoryPage(connection.api, request, saved, SAVED_PAGE_WAIT_MS),
      () => this.deps.connection(hostId) === connection && connection.state.sessionGeneration === generation,
      { provider: request.provider, projectPath: request.projectPath, turnLimit: request.turnLimit })
  }

  private ready(connection: HostConnection): boolean {
    return connection.state.readiness === 'ready' && this.deps.inForeground()
  }
}
